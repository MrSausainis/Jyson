// Paysera Checkout Modern callbacks (owner, 10 Dec 2026). verify_jwt is off: Paysera signs the raw body with
// HMAC-SHA256(body, client_secret) in X-Paysera-Signature (docs: guides/checkout-modern/api-integration/webhooks).
// The callback body is never trusted for money: only its order id is used, the order is re-read from Paysera's API and
// matched to OUR payment_orders row (settleOrder). So a bad signature is logged for the audit but does not stop the
// check - a 401 would end Paysera's retries and could leave a paying buyer without Lifetime.
// A 5xx makes Paysera retry (about 1 h, 5 h, 25 h); paysera-reconcile covers the rest.
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { logEvent, settleOrder } from "../_shared/paysera.ts";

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

const ok = (extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ ok: true, ...extra }), { status: 200, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let payseraOrderId = "";
  try {
    const raw = new Uint8Array(await req.arrayBuffer());
    const signed = await signatureOk(raw, req.headers.get("X-Paysera-Signature") ?? "", Deno.env.get("PAYSERA_CLIENT_SECRET") ?? "");
    let event: any = null;
    try { event = JSON.parse(new TextDecoder().decode(raw)); } catch { /* checked below */ }
    const snapshot = event?.order ?? {};
    payseraOrderId = String(snapshot?.paysera_order_id ?? "");
    if (!/^[A-Za-z0-9-]{8,64}$/.test(payseraOrderId)) return ok({ ignored: "no_order" });

    const { data: mine } = await admin.from("payment_orders").select("status").eq("paysera_order_id", payseraOrderId).maybeSingle();
    if (!mine) return ok({ ignored: "unknown_order" });           // not one of ours: nothing logged, nothing read
    if (!signed) await logEvent(admin, "bad_signature", payseraOrderId, { request_id: req.headers.get("X-Paysera-Request-Id") });
    await logEvent(admin, "callback", payseraOrderId, { event: event?.event?.name ?? null, type: event?.event?.type ?? null, signed,
      payment: signed ? event?.payment?.status ?? null : null, method: signed ? event?.payment?.method ?? null : null });
    if (mine.status === "paid") return ok({ already: true });

    // an unsigned body contributes nothing but the order id (not even its test flag)
    return ok(await settleOrder(admin, payseraOrderId, { event: signed ? event : null, snapshot: signed ? snapshot : null, source: "webhook" }));
  } catch (err) {
    console.error("paysera-webhook error", err);
    await logEvent(admin, "error", payseraOrderId || null, { source: "webhook", message: String((err as Error)?.message ?? err) });
    return new Response("Webhook error", { status: 500 });
  }
});
