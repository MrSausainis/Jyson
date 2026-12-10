// Re-check open Paysera orders against Paysera's API (owner, 10 Dec 2026) - the safety net behind the webhook.
// A signed-in buyer returning with ?checkout=success re-checks only their own open orders; an admin (the owner's audit
// on the account page) re-checks every open order of the last 3 days and also learns whether Paysera's login works.
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { logEvent, payseraToken, settleOrder } from "../_shared/paysera.ts";

const ORIGIN = "https://get-jyson.netlify.app";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
  });
  const { data: who } = await asUser.auth.getUser();
  if (!who?.user) return json({ error: "Sign in first." }, 401);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: isAdmin } = await admin.rpc("account_is_admin", { target: who.user.id });

  const since = new Date(Date.now() - 3 * 86400_000).toISOString();
  let q = admin.from("payment_orders").select("paysera_order_id").eq("status", "pending").not("paysera_order_id", "is", null).gte("created_at", since);
  if (!isAdmin) q = q.eq("user_id", who.user.id);
  const { data: open, error } = await q.order("created_at", { ascending: false }).limit(isAdmin ? 50 : 5);
  if (error) return json({ error: "Could not read orders." }, 500);

  const summary: Record<string, unknown> = { checked: 0, paid: 0, canceled: 0, still_open: 0, errors: 0 };
  if (isAdmin) {
    // orders whose Paysera call never succeeded (no Paysera id) are dead after 15 minutes
    const { data: dead } = await admin.from("payment_orders").update({ status: "failed" }).eq("status", "pending")
      .is("paysera_order_id", null).lt("created_at", new Date(Date.now() - 15 * 60_000).toISOString()).select("order_reference");
    summary.marked_failed = dead?.length ?? 0;
    try { await payseraToken(); summary.paysera_login = "ok"; } catch (e) { summary.paysera_login = String((e as Error).message); }
  }
  for (const row of open ?? []) {
    summary.checked = Number(summary.checked) + 1;
    try {
      const r: any = await settleOrder(admin, String(row.paysera_order_id), { source: isAdmin ? "reconcile_admin" : "reconcile_buyer" });
      if (r.status === "paid") summary.paid = Number(summary.paid) + 1;
      else if (r.status === "canceled" || r.status === "cancelled") summary.canceled = Number(summary.canceled) + 1;
      else summary.still_open = Number(summary.still_open) + 1;
    } catch (e) {
      summary.errors = Number(summary.errors) + 1;
      await logEvent(admin, "error", String(row.paysera_order_id), { source: "reconcile", message: String((e as Error).message) });
    }
  }
  if (isAdmin) await logEvent(admin, "reconcile", null, summary);
  const { data: ent } = await admin.from("entitlements").select("tier_id, lifetime_number").eq("id", who.user.id).maybeSingle();
  return json({ ...summary, admin: Boolean(isAdmin), tier_id: ent?.tier_id ?? null, lifetime_number: ent?.lifetime_number ?? null });
});
