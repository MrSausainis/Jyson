// The two billing edge functions run here on Node with a fake Stripe and a fake database (no network): the
// TypeScript is stripped, the npm: imports and Deno are replaced, and Deno.serve's handler gets real Requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const root = new URL("../supabase/functions/", import.meta.url);

async function load(name, { stripe, db, salesOpen = false }) {
  let source = stripTypeScriptTypes(readFileSync(new URL(`${name}/index.ts`, root), "utf8"), { mode: "strip" });
  source = source
    .replace(/^import \{ createClient \} from "npm:@supabase\/supabase-js@[^"]+";$/m, "const { createClient } = globalThis.__fake;")
    .replace(/^import Stripe from "npm:stripe@[^"]+";$/m, "const Stripe = globalThis.__fake.Stripe;");
  if (salesOpen) source = source.replace("const SALES_OPEN = false;", "const SALES_OPEN = true;");
  let handler = null;
  globalThis.Deno = { env: { get: () => "x" }, serve: (h) => { handler = h; } };
  globalThis.__fake = { Stripe: function () { return stripe; }, createClient: () => db };
  await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${Math.random()}`);
  return handler;
}

function fakeDb({ row = {}, rpc = {}, tables = {} } = {}) {
  const calls = [];
  const query = (table) => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: table === "entitlements" ? row : tables[table] ?? null, error: null }) };
    return q;
  };
  return {
    calls,
    from: query,
    auth: { getUser: async () => ({ data: { user: { id: "user-1", email: "a@example.invalid" } }, error: null }) },
    rpc: async (name, args) => {
      calls.push([name, args]);
      const answer = rpc[name];
      return { data: typeof answer === "function" ? answer(args) : answer ?? null, error: null };
    },
  };
}

const LIFETIME_PRICE = { id: "price_life", type: "one_time", lookup_key: "jyson_lifetime", metadata: { tier_id: "lifetime" }, product: "prod_l" };
const MONTHLY_PRICE = { id: "price_m249", type: "recurring", lookup_key: "jyson_monthly", metadata: { tier_id: "monthly" }, product: "prod_m" };

function fakeStripe({ session = {}, subs = [], prices = {} } = {}) {
  return {
    webhooks: { constructEventAsync: async (body) => JSON.parse(body) },
    subscriptions: { list: async () => ({ data: subs, has_more: false }) },
    prices: { retrieve: async (id) => prices[id] },
    products: { retrieve: async (id) => ({ id, active: true, metadata: {} }) },
    checkout: { sessions: { retrieve: async () => session } },
  };
}

const post = (event) => new Request("https://x/", { method: "POST", headers: { "stripe-signature": "t", "content-type": "application/json" }, body: JSON.stringify(event) });
const claim = { claim_stripe_webhook: { state: "claimed", token: "tok" } };
const names = (db) => db.calls.map(([n]) => n);
const finish = (db) => db.calls.find(([n]) => n === "finish_stripe_webhook")?.[1];

test("webhook: a monthly checkout on the new price gives monthly and spends the discount code", async () => {
  const db = fakeDb({ row: { id: "user-1", stripe_customer_id: null }, rpc: claim });
  const sub = { id: "sub_1", status: "active", created: 1, items: { data: [{ price: MONTHLY_PRICE, current_period_end: 1800000000 }] } };
  const handler = await load("stripe-webhook", { db, stripe: fakeStripe({ subs: [sub], prices: { price_m249: MONTHLY_PRICE } }) });
  const res = await handler(post({ id: "evt_1", type: "checkout.session.completed", created: 1, data: { object: {
    id: "cs_1", mode: "subscription", customer: "cus_1", client_reference_id: "user-1", metadata: { jyson_code: "SPRING20" } } } }));
  assert.equal(res.status, 200);
  assert.deepEqual(names(db), ["claim_stripe_webhook", "spend_discount", "finish_stripe_webhook"]);
  assert.equal(finish(db).p_tier_id, "monthly");
  assert.deepEqual(db.calls[1][1], { p_user_id: "user-1", p_code: "SPRING20", p_session: "cs_1" });
});

test("webhook: a legacy-price subscription update still maps to its tier", async () => {
  const legacy = { id: "price_1UD87kJ78TGxjoZzyIHNEkQG", type: "recurring", lookup_key: null, metadata: { tier_id: "annual" }, product: "prod_a" };
  const db = fakeDb({ row: { id: "user-1", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" }, rpc: claim });
  const sub = { id: "sub_1", status: "active", created: 1, items: { data: [{ price: legacy, current_period_end: 1800000000 }] } };
  const handler = await load("stripe-webhook", { db, stripe: fakeStripe({ subs: [sub], prices: { [legacy.id]: legacy } }) });
  const res = await handler(post({ id: "evt_2", type: "customer.subscription.updated", created: 1, data: { object: { id: "sub_1", customer: "cus_1" } } }));
  assert.equal(res.status, 200);
  assert.equal(finish(db).p_tier_id, "annual");
  assert.equal(finish(db).p_user_id, null);
});

test("webhook: a paid lifetime checkout grants lifetime with no end", async () => {
  const db = fakeDb({ row: { id: "user-1", stripe_customer_id: null, stripe_subscription_id: null, stripe_subscription_status: null }, rpc: claim });
  const session = { id: "cs_l", mode: "payment", payment_status: "paid", metadata: { jyson_plan: "lifetime" },
    line_items: { data: [{ quantity: 1, price: LIFETIME_PRICE }], has_more: false } };
  const handler = await load("stripe-webhook", { db, stripe: fakeStripe({ session, prices: { price_life: LIFETIME_PRICE } }) });
  const res = await handler(post({ id: "evt_3", type: "checkout.session.completed", created: 1, data: { object: {
    id: "cs_l", mode: "payment", customer: "cus_1", client_reference_id: "user-1", metadata: { jyson_plan: "lifetime" } } } }));
  assert.equal(res.status, 200);
  assert.equal(finish(db).p_tier_id, "lifetime");
  assert.equal(finish(db).p_expires_at, null);
});

test("webhook: an unpaid lifetime waits (lease released, nothing granted); the later payment grants it", async () => {
  const unpaid = { id: "cs_l", mode: "payment", payment_status: "unpaid", metadata: { jyson_plan: "lifetime" },
    line_items: { data: [{ quantity: 1, price: LIFETIME_PRICE }], has_more: false } };
  const event = (type) => post({ id: `evt_${type}`, type, created: 1, data: { object: {
    id: "cs_l", mode: "payment", customer: "cus_1", client_reference_id: "user-1", metadata: { jyson_plan: "lifetime" } } } });
  let db = fakeDb({ row: { id: "user-1", stripe_customer_id: null }, rpc: claim });
  let handler = await load("stripe-webhook", { db, stripe: fakeStripe({ session: unpaid, prices: { price_life: LIFETIME_PRICE } }) });
  let res = await handler(event("checkout.session.completed"));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "Waiting for the payment");
  assert.deepEqual(names(db), ["claim_stripe_webhook", "release_stripe_webhook"]);
  db = fakeDb({ row: { id: "user-1", stripe_customer_id: null }, rpc: claim });
  handler = await load("stripe-webhook", { db, stripe: fakeStripe({ session: { ...unpaid, payment_status: "paid" }, prices: { price_life: LIFETIME_PRICE } }) });
  res = await handler(event("checkout.session.async_payment_succeeded"));
  assert.equal(res.status, 200);
  assert.equal(finish(db).p_tier_id, "lifetime");
});

test("webhook: other one-time payments (the Support page) and a wrong lifetime price change nothing", async () => {
  let db = fakeDb({ rpc: claim });
  let handler = await load("stripe-webhook", { db, stripe: fakeStripe() });
  let res = await handler(post({ id: "evt_d", type: "checkout.session.completed", created: 1, data: { object: { id: "cs_d", mode: "payment", customer: "cus_9", metadata: {} } } }));
  assert.equal(res.status, 200);
  assert.deepEqual(db.calls, []);
  const wrong = { ...LIFETIME_PRICE, lookup_key: "something_else" };
  db = fakeDb({ row: { id: "user-1", stripe_customer_id: null }, rpc: claim });
  handler = await load("stripe-webhook", { db, stripe: fakeStripe({ session: { id: "cs_l", mode: "payment", payment_status: "paid",
    metadata: { jyson_plan: "lifetime" }, line_items: { data: [{ quantity: 1, price: wrong }], has_more: false } }, prices: { price_life: wrong } }) });
  res = await handler(post({ id: "evt_w", type: "checkout.session.completed", created: 1, data: { object: {
    id: "cs_l", mode: "payment", customer: "cus_1", client_reference_id: "user-1", metadata: { jyson_plan: "lifetime" } } } }));
  assert.equal(res.status, 500);
  assert.ok(!names(db).includes("finish_stripe_webhook"));
  assert.ok(names(db).includes("release_stripe_webhook"));
});

// create-checkout is Paysera now (10 Dec 2026): scripts/paysera-functions.test.mjs

// ---- manage-subscription: lifetime gets the same 14-day withdrawal (the whole payment back), subscriptions on the new
// lookup-key prices are recognised
function manageStripe({ sessions = [], subscription = null, refunds = [] } = {}) {
  const made = { refunds: [], intents: [] };
  return {
    made,
    checkout: { sessions: { list: async () => ({ data: sessions, has_more: false }) } },
    refunds: {
      list: async () => ({ data: refunds }),
      create: async (params, opts) => { made.refunds.push([params, opts]); return { id: "re_1", amount: params.amount }; },
    },
    paymentIntents: { update: async (id, params) => { made.intents.push([id, params]); return { id }; } },
    subscriptions: { retrieve: async () => subscription, list: async () => ({ data: [], has_more: false }) },
    invoices: { list: async () => ({ data: [{ id: "in_1", billing_reason: "subscription_create", amount_paid: 249, currency: "eur" }] }) },
    invoicePayments: { list: async () => ({ data: [{ payment: { type: "payment_intent", payment_intent: "pi_s" } }] }) },
  };
}
const ask = (action) => new Request("https://x/", { method: "POST", headers: { Authorization: "Bearer u", "content-type": "application/json" }, body: JSON.stringify({ action }) });
const lifetimeSession = (daysAgo, extra = {}) => ({ id: `cs_${daysAgo}`, mode: "payment", status: "complete", payment_status: "paid",
  metadata: { jyson_plan: "lifetime" }, client_reference_id: "user-1", created: Math.floor(Date.now() / 1000) - daysAgo * 86400,
  amount_total: 1699, currency: "eur", payment_intent: { id: `pi_${daysAgo}`, metadata: {} }, ...extra });
const lifetimeRow = { id: "user-1", stripe_customer_id: "cus_1", stripe_subscription_id: null, tier_id: "lifetime", tier_source: "stripe" };

test("manage: lifetime bought 3 days ago can be withdrawn for the whole payment; it refunds, then ends lifetime", async () => {
  const stripe = manageStripe({ sessions: [lifetimeSession(3)] });
  const db = fakeDb({ row: lifetimeRow, rpc: { revoke_stripe_lifetime: true } });
  let handler = await load("manage-subscription", { db, stripe });
  const status = await (await handler(ask("status"))).json();
  assert.equal(status.lifetime, true);
  assert.equal(status.can_withdraw, true);
  assert.equal(status.refund_cents, 1699);
  handler = await load("manage-subscription", { db, stripe });
  const done = await (await handler(ask("withdraw"))).json();
  assert.deepEqual(done, { withdrawn: true, refund_cents: 1699, currency: "eur" });
  assert.deepEqual(stripe.made.refunds[0][0], { payment_intent: "pi_3", amount: 1699, reason: "requested_by_customer",
    metadata: { jyson_withdraw: "cs_3", supabase_uid: "user-1" } });
  assert.equal(stripe.made.refunds[0][1].idempotencyKey, "jyson-withdraw-cs_3");
  assert.equal(stripe.made.intents[0][0], "pi_3");
  assert.deepEqual(db.calls.map(([n]) => n), ["revoke_stripe_lifetime"]);
});

test("manage: after 14 days lifetime is for good; a second lifetime withdrawal in a year goes to support", async () => {
  let handler = await load("manage-subscription", { db: fakeDb({ row: lifetimeRow }), stripe: manageStripe({ sessions: [lifetimeSession(20)] }) });
  assert.equal((await (await handler(ask("status"))).json()).can_withdraw, false);
  handler = await load("manage-subscription", { db: fakeDb({ row: lifetimeRow }), stripe: manageStripe({ sessions: [lifetimeSession(20)] }) });
  let res = await handler(ask("withdraw"));
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /yours for good/);
  const before = lifetimeSession(60, { payment_intent: { id: "pi_60", metadata: { jyson_withdrawn_at: String(Date.now() - 50 * 86400000) } } });
  const stripe = manageStripe({ sessions: [lifetimeSession(2), before] });
  handler = await load("manage-subscription", { db: fakeDb({ row: lifetimeRow }), stripe });
  res = await handler(ask("withdraw"));
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /Jysonsupport@gmail\.com/);
  assert.equal(stripe.made.refunds.length, 0);
  handler = await load("manage-subscription", { db: fakeDb({ row: lifetimeRow }), stripe: manageStripe({ sessions: [lifetimeSession(2)] }) });
  assert.equal((await handler(ask("stop_renewal"))).status, 409);
});

test("manage: a subscription on the new lookup-key price shows its plan and pro-rata withdrawal", async () => {
  const now = Math.floor(Date.now() / 1000);
  const subscription = { id: "sub_1", status: "active", customer: "cus_1", start_date: now - 86400, metadata: { immediate_start_requested: "true" },
    cancel_at_period_end: false, items: { data: [{ price: MONTHLY_PRICE, current_period_start: now - 86400, current_period_end: now + 29 * 86400 }] } };
  const handler = await load("manage-subscription", { stripe: manageStripe({ subscription }),
    db: fakeDb({ row: { id: "user-1", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1", tier_id: "monthly", tier_source: "stripe" } }) });
  const status = await (await handler(ask("status"))).json();
  assert.equal(status.plan, "monthly");
  assert.equal(status.can_withdraw, true);
  assert.ok(status.refund_cents > 230 && status.refund_cents < 249, String(status.refund_cents));
});
