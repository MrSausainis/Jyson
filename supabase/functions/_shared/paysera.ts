// Paysera Checkout Modern helpers shared by paysera-webhook and paysera-reconcile (10 Dec 2026).
// The order is always re-read from Paysera's API (OAuth2 client credentials) before anything is granted; our own
// payment_orders row decides the price. Every step leaves a row in payment_events for the owner's audit.
const TOKEN_URL = "https://api.paysera.com/auth/realms/Paysera/protocol/openid-connect/token";
export const ORDERS_URL = "https://api.paysera.com/merchant-order/integration/v1/orders";

let cached: { value: string; until: number } | null = null;
export async function payseraToken(): Promise<string> {
  if (cached && Date.now() < cached.until) return cached.value;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: Deno.env.get("PAYSERA_CLIENT_ID") ?? "",
      client_secret: Deno.env.get("PAYSERA_CLIENT_SECRET") ?? "",
    }).toString(),
  });
  if (!res.ok) throw new Error(`Paysera token failed: ${res.status}`);
  const data = await res.json();
  cached = { value: String(data.access_token), until: Date.now() + Math.max(60, Number(data.expires_in || 3600) - 300) * 1000 };
  return cached.value;
}

export async function logEvent(admin: any, kind: string, payseraOrderId: string | null, detail: Record<string, unknown> = {}) {
  try { await admin.from("payment_events").insert({ kind, paysera_order_id: payseraOrderId, detail }); } catch { /* audit only */ }
}

// The payment id of the settled payment in an order snapshot (order.payment_links[].payments[]).
export function paymentIdFrom(snapshot: any, event: any = null): string | null {
  if (event?.payment?.id) return String(event.payment.id);
  for (const link of Array.isArray(snapshot?.payment_links) ? snapshot.payment_links : []) {
    for (const p of Array.isArray(link?.payments) ? link.payments : []) {
      if (p?.id && ["settled", "paid", "pending_settlement", "authorized"].includes(String(p.status))) return String(p.id);
    }
  }
  return null;
}

// What the buyer tried on an unpaid order ("Payment: rejected"), newest first. For the owner's audit only.
async function paymentTrail(payseraOrderId: string): Promise<string[]> {
  try {
    const res = await fetch(`https://api.paysera.com/checkout-event-collection/integration/v1/order/${encodeURIComponent(payseraOrderId)}/activity`,
                            { headers: { Authorization: `Bearer ${await payseraToken()}`, "Accept-Language": "en" } });
    if (!res.ok) return [`activity not read: ${res.status}`];
    const items = (await res.json())?.items;
    return (Array.isArray(items) ? items : []).filter((i: any) => i?.entity_type === "payment").slice(0, 6).map((i: any) => String(i.label).slice(0, 80));
  } catch { return ["activity not read"]; }
}

// Read the order from Paysera and act on it: paid -> fulfil once, canceled -> mark ours canceled, else nothing.
// Throws when Paysera can't be read (the caller decides whether that is a retry).
export async function settleOrder(admin: any, payseraOrderId: string, hint: { event?: any; snapshot?: any; source: string }) {
  const res = await fetch(`${ORDERS_URL}/${encodeURIComponent(payseraOrderId)}`, { headers: { Authorization: `Bearer ${await payseraToken()}` } });
  if (!res.ok) throw new Error(`Paysera order read failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const order = await res.json();
  const status = String(order?.status ?? "");
  if (status === "canceled" || status === "cancelled") {
    await admin.from("payment_orders").update({ status: "canceled" }).eq("paysera_order_id", payseraOrderId).eq("status", "pending");
    await logEvent(admin, "canceled", payseraOrderId, { source: hint.source });
    return { status };
  }
  if (status !== "paid") {
    if (hint.source === "reconcile_admin") {
      const payments = await paymentTrail(payseraOrderId);
      if (payments.length) await logEvent(admin, "unpaid", payseraOrderId, { order: status, payments });
    }
    return { status };
  }
  const e = hint.event, s = hint.snapshot;
  const isTest = Boolean(e?.is_test ?? s?.is_test ?? e?.payment?.is_test ?? order?.is_test ?? false);
  const { data: result, error } = await admin.rpc("fulfil_paysera_order", {
    p_paysera_order_id: payseraOrderId,
    p_amount_paid_cents: Number(order?.amount_paid ?? 0),
    p_currency: String(order?.currency ?? s?.currency ?? ""),
    p_payment_id: paymentIdFrom(s ?? order, e),
    p_is_test: isTest,
  });
  if (error) {
    await logEvent(admin, "error", payseraOrderId, { source: hint.source, step: "fulfil", message: error.message });
    throw new Error(`fulfil failed: ${error.message}`);
  }
  await logEvent(admin, result?.ok ? (result.already ? "already_paid" : "fulfilled") : "not_fulfilled", payseraOrderId,
                 { source: hint.source, result, amount_paid: order?.amount_paid, currency: order?.currency, test: isTest });
  return { status, result };
}
