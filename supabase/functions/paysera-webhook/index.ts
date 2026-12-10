// Paysera Checkout Modern callbacks (owner, 10 Dec 2026). verify_jwt is off: Paysera signs the raw body with
// HMAC-SHA256(body, client_secret) in X-Paysera-Signature (docs: guides/checkout-modern/api-integration/webhooks).
// A valid signature is still not trusted for money: the order is re-read from Paysera's API, matched to OUR
// payment_orders row, and fulfilled once by public.fulfil_paysera_order (Lifetime tier, #1-#50 number, VMI row).
// A 401 stops Paysera's retries; a 5xx makes it retry (about 1 h, 5 h, 25 h).
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const PAYSERA_TOKEN_URL = "https://api.paysera.com/auth/realms/Paysera/protocol/openid-connect/token";
const PAYSERA_ORDERS_URL = "https://api.paysera.com/merchant-order/integration/v1/orders";

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function signatureOk(raw: Uint8Array, signature: string, secret: string): Promise<boolean> {
  if (!signature || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return constantTimeEqual(hex(await crypto.subtle.sign("HMAC", key, raw)), signature.trim().toLowerCase());
}

async function payseraToken(): Promise<string> {
  const res = await fetch(PAYSERA_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: Deno.env.get("PAYSERA_CLIENT_ID") ?? "",
      client_secret: Deno.env.get("PAYSERA_CLIENT_SECRET") ?? "",
    }).toString(),
  });
  if (!res.ok) throw new Error(`Paysera token failed: ${res.status}`);
  return String((await res.json()).access_token);
}

const ok = (extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ ok: true, ...extra }), { status: 200, headers: { "Content-Type": "application/json" } });

// The payment id of the settled payment in an order snapshot (order.payment_links[].payments[]).
function paymentIdFrom(snapshot: any, event: any): string | null {
  if (event?.payment?.id) return String(event.payment.id);
  for (const link of Array.isArray(snapshot?.payment_links) ? snapshot.payment_links : []) {
    for (const p of Array.isArray(link?.payments) ? link.payments : []) {
      if (p?.id && ["settled", "paid", "pending_settlement", "authorized"].includes(String(p.status))) return String(p.id);
    }
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    const raw = new Uint8Array(await req.arrayBuffer());
    const valid = await signatureOk(raw, req.headers.get("X-Paysera-Signature") ?? "", Deno.env.get("PAYSERA_CLIENT_SECRET") ?? "");
    if (!valid) {
      console.error("paysera-webhook: bad signature", req.headers.get("X-Paysera-Request-Id"));
      return new Response("Invalid signature", { status: 401 });
    }
    const event = JSON.parse(new TextDecoder().decode(raw));
    const snapshot = event?.order ?? {};
    const payseraOrderId = String(snapshot?.paysera_order_id ?? "");
    if (!payseraOrderId) return ok({ ignored: "no_order" });

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: mine } = await admin.from("payment_orders").select("status").eq("paysera_order_id", payseraOrderId).maybeSingle();
    if (!mine) return ok({ ignored: "unknown_order" });           // not one of ours (or another project's)
    if (mine.status === "paid") return ok({ already: true });

    // Authoritative state from Paysera's API (status, amount_paid in cents, currency).
    const res = await fetch(`${PAYSERA_ORDERS_URL}/${encodeURIComponent(payseraOrderId)}`, {
      headers: { "Authorization": `Bearer ${await payseraToken()}` },
    });
    if (!res.ok) {
      console.error("paysera-webhook: order read failed", res.status, await res.text());
      return new Response("Could not verify order", { status: 502 });
    }
    const order = await res.json();
    const status = String(order?.status ?? "");
    const isTest = Boolean(event?.is_test ?? snapshot?.is_test ?? event?.payment?.is_test ?? order?.is_test ?? false);

    if (status === "canceled" || status === "cancelled") {
      await admin.from("payment_orders").update({ status: "canceled" }).eq("paysera_order_id", payseraOrderId).eq("status", "pending");
      return ok({ status });
    }
    if (status !== "paid") return ok({ status });

    const { data: result, error } = await admin.rpc("fulfil_paysera_order", {
      p_paysera_order_id: payseraOrderId,
      p_amount_paid_cents: Number(order?.amount_paid ?? 0),
      p_currency: String(order?.currency ?? snapshot?.currency ?? ""),
      p_payment_id: paymentIdFrom(snapshot, event),
      p_is_test: isTest,
    });
    if (error) {
      console.error("paysera-webhook: fulfil failed", error);
      return new Response("Fulfilment failed", { status: 500 });
    }
    if (!result?.ok) console.error("paysera-webhook: not fulfilled", payseraOrderId, result);
    return ok({ result });
  } catch (err) {
    console.error("paysera-webhook error", err);
    return new Response("Webhook error", { status: 500 });
  }
});
