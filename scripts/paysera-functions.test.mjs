// create-checkout, paysera-webhook and paysera-reconcile on Node with a fake Paysera (fetch) and a fake database - no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { createHmac } from "node:crypto";

const root = new URL("../supabase/functions/", import.meta.url);
const SECRET = "test-secret";
const strip = (path) => stripTypeScriptTypes(readFileSync(new URL(path, root), "utf8"), { mode: "strip" });

async function load(name, db, paysera) {
  const shared = strip("_shared/paysera.ts").replace(/^export /gm, "");
  const source = strip(`${name}/index.ts`)
    .replace(/^import \{ createClient \} from "npm:@supabase\/supabase-js@[^"]+";$/m, "const { createClient } = globalThis.__fake;")
    .replace(/^import \{[^}]+\} from "\.\.\/_shared\/paysera\.ts";$/m, shared);
  let handler = null;
  globalThis.Deno = { env: { get: (k) => (k === "PAYSERA_CLIENT_SECRET" ? SECRET : k === "SUPABASE_URL" ? "https://db.example" : "x") }, serve: (h) => { handler = h; } };
  globalThis.__fake = { createClient: () => db };
  globalThis.fetch = paysera;
  await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${Math.random()}`);
  return handler;
}

// A chainable fake: every filter returns the query; awaiting it gives { data: rows }.
function fakeDb({ price = { cents: 1700, numbered: true, open: true }, order = null, open = [], isAdmin = false,
                  fulfil = { ok: true, lifetime_number: 1 } } = {}) {
  const log = { inserts: [], updates: [], rpc: [] };
  const from = (table) => {
    let rows = table === "payment_orders" ? open : [];
    const q = {
      select: () => q, eq: () => q, not: () => q, gte: () => q, lt: () => q, is: () => q, order: () => q, limit: () => q,
      maybeSingle: async () => ({ data: table === "app_config" ? { value: { checkout_open: true } } : table === "payment_orders" ? order : null, error: null }),
      insert: async (row) => { log.inserts.push([table, row]); return { error: null }; },
      update: (row) => { log.updates.push([table, row]); rows = []; return q; },
      then: (resolve) => resolve({ data: rows, error: null }),
    };
    return q;
  };
  return {
    log, from,
    auth: { getUser: async () => ({ data: { user: { id: "user-1", email: "a@example.invalid" } }, error: null }) },
    rpc: async (name, args) => {
      log.rpc.push([name, args]);
      if (name === "get_legal_acceptance_status") return { data: { accepted: true, version: "2026-12-10.1" }, error: null };
      if (name === "lifetime_checkout_price") return { data: price, error: null };
      if (name === "fulfil_paysera_order") return { data: fulfil, error: null };
      if (name === "account_is_admin") return { data: isAdmin, error: null };
      return { data: null, error: null };
    },
  };
}

function fakePaysera(orderState = { status: "paid", amount_paid: 1700, currency: "EUR" }) {
  const sent = [];
  const fn = async (url, init = {}) => {
    sent.push([String(url), init.body ? (String(url).includes("/token") ? init.body : JSON.parse(init.body)) : null]);
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (String(url).includes("/token")) return reply({ access_token: "tok", expires_in: 3600 });
    if (String(url).endsWith("/orders")) return reply({ order_id: "po-1" }, 201);
    if (String(url).includes("/payment-links")) return reply({ payment_URL: "https://pay.example/l/1" }, 201);
    if (String(url).includes("/orders/")) return reply(orderState);
    if (String(url).endsWith("/activity")) return reply({ items: [{ entity_type: "payment", label: "Payment: rejected" }, { entity_type: "order", label: "Order: active" }] });
    return reply({}, 404);
  };
  fn.sent = sent;
  return fn;
}

const buy = (body) => new Request("https://x/", { method: "POST", headers: { Authorization: "Bearer u", "content-type": "application/json" }, body: JSON.stringify(body) });
const kinds = (db) => db.log.inserts.filter(([t]) => t === "payment_events").map(([, r]) => r.kind);

test("checkout: no waiver tick, no order and no Paysera call", async () => {
  const db = fakeDb(); const paysera = fakePaysera();
  const res = await (await load("create-checkout", db, paysera))(buy({ plan: "lifetime" }));
  assert.equal(res.status, 400);
  assert.equal(db.log.inserts.length, 0);
  assert.equal(paysera.sent.length, 0);
});

test("checkout: the server's price is charged (EUR 25 after the 50) and our order row records the waiver first", async () => {
  const db = fakeDb({ price: { cents: 2500, numbered: false, open: true } }); const paysera = fakePaysera();
  const res = await (await load("create-checkout", db, paysera))(buy({ plan: "lifetime", withdrawal_waiver_accepted: true, amount: 1 }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).url, "https://pay.example/l/1");
  const [table, row] = db.log.inserts[0];
  assert.equal(table, "payment_orders");
  assert.equal(row.amount_cents, 2500);
  assert.equal(row.numbered, false);
  assert.equal(row.legal_version, "2026-12-10.1");
  assert.ok(row.withdrawal_waiver_accepted_at);
  const order = paysera.sent.find(([u]) => u.endsWith("/orders"))[1];
  assert.equal(order.purchase.amount, 2500);
  assert.equal(order.purchase.currency, "EUR");
  assert.equal(order.purchase.reference, row.order_reference);
  assert.equal(order.redirect_urls.callback_url, "https://db.example/functions/v1/paysera-webhook");
  assert.equal(paysera.sent.find(([u]) => u.includes("/payment-links"))[1].purchase.amount, 2500);
});

const callback = (event, secret = SECRET) => {
  const body = JSON.stringify(event);
  return new Request("https://x/", { method: "POST", headers: { "X-Paysera-Signature": createHmac("sha256", secret).update(body).digest("hex") }, body });
};
const paidEvent = { is_test: true, event: { type: "order", name: "amount_paid_updated" }, order: { paysera_order_id: "po-12345678", status: "paid", amount_paid: 1, currency: "EUR" } };

test("webhook: a paid order is fulfilled with the amount Paysera's API reports, not the callback's", async () => {
  const db = fakeDb({ order: { status: "pending" } }); const paysera = fakePaysera({ status: "paid", amount_paid: 1700, currency: "EUR" });
  const res = await (await load("paysera-webhook", db, paysera))(callback(paidEvent));
  assert.equal(res.status, 200);
  const args = db.log.rpc.find(([n]) => n === "fulfil_paysera_order")[1];
  assert.equal(args.p_paysera_order_id, "po-12345678");
  assert.equal(args.p_amount_paid_cents, 1700);
  assert.equal(args.p_is_test, true);                                  // a signed callback's test flag counts
  assert.deepEqual(kinds(db), ["callback", "fulfilled"]);
});

test("webhook: a wrong signature is logged, the order is still checked at Paysera, and the body's test flag is ignored", async () => {
  const db = fakeDb({ order: { status: "pending" } }); const paysera = fakePaysera();
  const res = await (await load("paysera-webhook", db, paysera))(callback(paidEvent, "wrong"));
  assert.equal(res.status, 200);
  assert.equal(db.log.rpc.find(([n]) => n === "fulfil_paysera_order")[1].p_is_test, false);
  assert.deepEqual(kinds(db), ["bad_signature", "callback", "fulfilled"]);
});

test("webhook: unknown orders, unpaid orders and repeats grant nothing", async () => {
  for (const [order, state] of [[null, { status: "paid", amount_paid: 1700, currency: "EUR" }], [{ status: "pending" }, { status: "pending_payment", amount_paid: 0, currency: "EUR" }], [{ status: "paid" }, { status: "paid", amount_paid: 1700, currency: "EUR" }]]) {
    const db = fakeDb({ order });
    const res = await (await load("paysera-webhook", db, fakePaysera(state)))(callback(paidEvent));
    assert.equal(res.status, 200);
    assert.ok(!db.log.rpc.some(([n]) => n === "fulfil_paysera_order"));
  }
});

test("webhook: a failed payment grants nothing and its status is kept for the audit", async () => {
  const db = fakeDb({ order: { status: "pending" } });
  const failed = { event: { type: "payment", name: "status_updated" }, order: { paysera_order_id: "po-12345678" }, payment: { id: "p-1", status: "rejected", method: "card" } };
  const res = await (await load("paysera-webhook", db, fakePaysera({ status: "pending_payment", amount_paid: 0 })))(callback(failed));
  assert.equal(res.status, 200);
  assert.ok(!db.log.rpc.some(([n]) => n === "fulfil_paysera_order"));
  assert.equal(db.log.inserts.find(([, r]) => r.kind === "callback")[1].detail.payment, "rejected");
});

test("reconcile: an admin sees what was tried on an unpaid order", async () => {
  const db = fakeDb({ isAdmin: true, open: [{ paysera_order_id: "po-1" }] });
  const body = await (await (await load("paysera-reconcile", db, fakePaysera({ status: "pending_payment" })))(buy({}))).json();
  assert.equal(body.still_open, 1);
  assert.deepEqual(db.log.inserts.find(([, r]) => r.kind === "unpaid")[1].detail, { order: "pending_payment", payments: ["Payment: rejected"] });
});

test("webhook: Paysera unreachable is a 500 (Paysera retries) and an error event", async () => {
  const db = fakeDb({ order: { status: "pending" } });
  const down = async (url) => String(url).includes("/token") ? new Response("{}", { status: 503 }) : new Response("{}", { status: 404 });
  const res = await (await load("paysera-webhook", db, down))(callback(paidEvent));
  assert.equal(res.status, 500);
  assert.ok(kinds(db).includes("error"));
});

test("reconcile: an admin re-check settles open orders and reports that Paysera's login works", async () => {
  const db = fakeDb({ isAdmin: true, open: [{ paysera_order_id: "po-1" }, { paysera_order_id: "po-2" }] });
  const res = await (await load("paysera-reconcile", db, fakePaysera()))(buy({}));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.paysera_login, "ok");
  assert.equal(body.checked, 2);
  assert.equal(body.paid, 2);
  assert.ok(kinds(db).includes("reconcile"));
});

test("reconcile: a buyer's re-check never reports on Paysera's login", async () => {
  const db = fakeDb({ isAdmin: false, open: [{ paysera_order_id: "po-1" }] });
  const body = await (await (await load("paysera-reconcile", db, fakePaysera({ status: "pending_payment" })))(buy({}))).json();
  assert.equal(body.paysera_login, undefined);
  assert.equal(body.still_open, 1);
  assert.ok(!kinds(db).includes("reconcile"));
});
