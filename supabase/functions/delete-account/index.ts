import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const CONFIRM = "DELETE MY ACCOUNT";
const ALLOWED_ORIGINS = new Set(["https://get-jyson.netlify.app"]);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") || "";
  return ALLOWED_ORIGINS.has(origin)
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin",
      }
    : {};
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(req) },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json(req, { error: "Sign in first." }, 401);

  let body: { confirm?: unknown } = {};
  try { body = await req.json(); } catch { /* checked below */ }
  if (body.confirm !== CONFIRM) return json(req, { error: `Confirm with "${CONFIRM}".` }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false },
  });
  const { data: who, error: whoError } = await asUser.auth.getUser(jwt);
  if (whoError || !who?.user?.id) return json(req, { error: "Your sign-in has expired - sign in again." }, 401);
  const userId = who.user.id;

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: isAdmin, error: adminError } = await admin.rpc("account_is_admin", { target: userId });
  if (adminError) return json(req, { error: "Could not check the account - nothing was deleted. Try again later." }, 503);
  if (isAdmin) return json(req, { error: "This account is an admin account and is removed by hand." }, 409);

  // A linked Discord loses its Jyson roles first: the link itself goes with the account. Discord being away is no
  // reason to keep someone's account, so it is only logged.
  const { data: discord } = await admin.from("discord_links").select("discord_id").eq("user_id", userId).maybeSingle();
  const unlinked = !discord || await fetch(`${url}/functions/v1/discord-link`, {
    method: "POST", signal: AbortSignal.timeout(15_000), body: JSON.stringify({ action: "unlink" }),
    headers: { "Content-Type": "application/json", apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization: `Bearer ${jwt}` },
  }).catch(() => null);
  if (unlinked !== true && !unlinked?.ok) console.error("take the Jyson roles by hand from Discord user", discord.discord_id);

  const { error: forgetError } = await admin.rpc("forget_account", { target: userId });
  if (forgetError) return json(req, { error: "Could not delete your data - nothing more was changed. Try again later." }, 503);

  const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
  if (deleteError) return json(req, { error: "Your data was removed, but the sign-in could not be deleted - try again." }, 503);

  return json(req, { deleted: true });
});
