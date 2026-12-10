// Paysera Checkout Modern (owner, 10 Dec 2026): one Lifetime purchase - EUR 17 with a #1-#50 number for the first 50,
// then EUR 25. The price is decided here on the server (public.lifetime_checkout_price), never by the page.
// Our order row (user, price, EU withdrawal waiver + the Terms version) is written BEFORE Paysera is called, so the
// webhook never depends on data echoed back by Paysera.
// Docs: https://developers.paysera.com/guides/checkout-modern (orders, payment links, OAuth2 client credentials).
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const ACCOUNT_PAGE_URL = "https://get-jyson.netlify.app/account";
const WEBSITE_ORIGIN = "https://get-jyson.netlify.app";
const PAYSERA_TOKEN_URL = "https://api.paysera.com/auth/realms/Paysera/protocol/openid-connect/token";
const PAYSERA_ORDERS_URL = "https://api.paysera.com/merchant-order/integration/v1/orders";
const PAYSERA_LINKS_URL = "https://api.paysera.com/checkout-payment-link/integration/v1/payment-links";

const corsHeaders = {
  "Access-Control-Allow-Origin": WEBSITE_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

let cachedToken: { value: string; until: number } | null = null;
async function payseraToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.until) return cachedToken.value;
  const clientId = Deno.env.get("PAYSERA_CLIENT_ID");
  const clientSecret = Deno.env.get("PAYSERA_CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("Missing PAYSERA_CLIENT_ID or PAYSERA_CLIENT_SECRET");
  const res = await fetch(PAYSERA_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }).toString(),
  });
  if (!res.ok) {
    console.error("Paysera token error", res.status, await res.text());
    throw new Error("Payment provider authentication failed");
  }
  const data = await res.json();
  if (!data?.access_token) throw new Error("No access_token from Paysera");
  cachedToken = { value: String(data.access_token), until: Date.now() + Math.max(60, Number(data.expires_in || 3600) - 300) * 1000 };
  return cachedToken.value;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
  // EU Consumer Rights Directive 2011/83/EU art. 16(m): the unticked-by-default box, checked here again.
  if (body.withdrawal_waiver_accepted !== true) {
    return json({ error: "Tick the box to agree that Pro starts right away and that the 14-day withdrawal right then ends." }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: who, error: whoError } = await asUser.auth.getUser();
  if (whoError || !who?.user) return json({ error: "Sign in first." }, 401);
  const user = who.user;

  const { data: legal, error: legalError } = await asUser.rpc("get_legal_acceptance_status");
  if (legalError || !legal || legal.accepted !== true || !legal.version) {
    return json({ error: "Please agree to the current Terms in your account first." }, 403);
  }

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: prices } = await admin.from("app_config").select("value").eq("key", "prices").maybeSingle();
  if (prices?.value?.checkout_open !== true) return json({ error: "Lifetime isn't on sale right now." }, 403);

  const { data: ent } = await admin.from("entitlements").select("tier_id").eq("id", user.id).maybeSingle();
  if (ent && (ent.tier_id === "lifetime" || ent.tier_id === "founder")) {
    return json({ error: "This account already has Lifetime access." }, 409);
  }

  const { data: price, error: priceError } = await admin.rpc("lifetime_checkout_price");
  if (priceError || !price?.open || !(Number(price.cents) > 0)) return json({ error: "Lifetime isn't on sale right now." }, 403);
  const amount = Number(price.cents);

  const reference = `JYSON-${crypto.randomUUID()}`;
  const { error: insertError } = await admin.from("payment_orders").insert({
    order_reference: reference,
    user_id: user.id,
    customer_email: user.email ?? null,
    amount_cents: amount,
    currency: "EUR",
    numbered: price.numbered === true,
    withdrawal_waiver_accepted_at: new Date().toISOString(),
    legal_version: String(legal.version),
  });
  if (insertError) {
    console.error("payment_orders insert failed", insertError);
    return json({ error: "Could not start checkout. Try again in a moment." }, 500);
  }

  const fail = async (status: number, message: string, detail: unknown) => {
    console.error(message, detail);
    await admin.from("payment_orders").update({ status: "failed" }).eq("order_reference", reference);
    return json({ error: message }, status);
  };

  try {
    const token = await payseraToken();
    const headers = { "Authorization": `Bearer ${token}`, "Content-Type": "application/json", "Accept-Language": "en" };
    const orderRes = await fetch(PAYSERA_ORDERS_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        purchase: { reference, amount, currency: "EUR" },
        redirect_urls: {
          success_url: `${ACCOUNT_PAGE_URL}?checkout=success`,
          failure_url: `${ACCOUNT_PAGE_URL}?checkout=cancelled`,
          cancel_url: `${ACCOUNT_PAGE_URL}?checkout=cancelled`,
          callback_url: `${url}/functions/v1/paysera-webhook`,
        },
        metadata: { referrer: WEBSITE_ORIGIN, order_reference: reference },
      }),
    });
    if (!orderRes.ok) return await fail(502, "Could not create the Paysera order.", [orderRes.status, await orderRes.text()]);
    const order = await orderRes.json();
    const payseraOrderId = order?.order_id;
    if (!payseraOrderId) return await fail(502, "Paysera returned no order.", order);
    await admin.from("payment_orders").update({ paysera_order_id: String(payseraOrderId) }).eq("order_reference", reference);

    const linkRes = await fetch(PAYSERA_LINKS_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        order_id: payseraOrderId,
        name: price.numbered ? "Jyson Lifetime (#1-#50)" : "Jyson Lifetime",
        lifetime: 3600,
        experience: { language: "en" },
        purchase: { amount },
        ...(user.email ? { payer_information: { email: user.email } } : {}),
      }),
    });
    if (!linkRes.ok) return await fail(502, "Could not create the Paysera payment link.", [linkRes.status, await linkRes.text()]);
    const link = await linkRes.json();
    const paymentUrl = link?.payment_URL;
    if (!paymentUrl) return await fail(502, "Paysera returned no payment page.", link);
    return json({ url: paymentUrl, amount_cents: amount, numbered: price.numbered === true });
  } catch (err) {
    return await fail(500, "Could not start Paysera checkout. Try again in a moment.", err);
  }
});
