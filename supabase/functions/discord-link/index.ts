// Links a Jyson account to a Discord account and gives it its roles on Jyson's Discord (owner, 23 Dec 2026).
//   POST { action: "start" | "sync" | "unlink" } or { action: "link", code }   from the app, with the account's own token
// Discord sends the browser back to the app itself (127.0.0.1 on the same PC, with the app's own state), never here:
// a sign-in link sent to somebody else ends on their PC and links nothing.
// Secrets: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN. The bot needs Manage Roles and Create Invite.
// Of Discord only the user's id and name are kept; the access token is used once and revoked.
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const API = "https://discord.com/api/v10";
const GUILD = "1569725304253972499";
const REDIRECT = "http://127.0.0.1:8919/callback";        // services/oauth.py REDIRECT_URI; registered at Discord
const AGENT = "DiscordBot (https://get-jyson.netlify.app, 1.0)";
const LINKED = "Jyson Linked", PRO = "Jyson Pro", LIFETIME = "Jyson Lifetime";
const COLOURS: Record<string, number> = { [LINKED]: 0x7c8cff, [PRO]: 0x4fd1c5, [LIFETIME]: 0xf2b84b };
// Administrator, kick, ban, manage server/channels/messages/roles/webhooks, moderate members: never on a role given here.
const POWERS = 0x8n | 0x2n | 0x4n | 0x20n | 0x10n | 0x2000n | 0x10000000n | 0x20000000n | 0x10000000000n;
const PRO_TIERS = ["pro", "monthly", "annual", "friend", "creator", "student"];

const env = (name: string) => Deno.env.get(name) ?? "";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
// Discord's API as the bot. Discord says how long to wait when it is asked too often; one short wait, then it fails.
async function bot(method: string, path: string, body?: unknown): Promise<Response> {
  for (let again = true; ; again = false) {
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: `Bot ${env("DISCORD_BOT_TOKEN")}`, "User-Agent": AGENT, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status !== 429 || !again) return res;
    const wait = Number((await res.json().catch(() => ({}))).retry_after ?? 1);
    if (!(wait <= 5)) return res;
    await new Promise((done) => setTimeout(done, wait * 1000 + 100));
  }
}

type Entitlement = { tier_id: string | null; tier_expires_at: string | null } | null;
function rolesFor(ent: Entitlement): string[] {
  const running = !!ent && (!ent.tier_expires_at || Date.parse(ent.tier_expires_at) > Date.now());
  if (ent?.tier_id === "suspended") return [];
  if (running && (ent!.tier_id === "lifetime" || ent!.tier_id === "founder")) return [LINKED, PRO, LIFETIME];
  return running && PRO_TIERS.includes(ent!.tier_id ?? "") ? [LINKED, PRO] : [LINKED];
}

// Our three roles by name. Only what is about to be given is checked or made; taking away always works. One that is missing is made by the bot (so it always stands under the bot's own role).
async function roleIds(want: string[]): Promise<Record<string, string[]>> {
  const res = await bot("GET", `/guilds/${GUILD}/roles`);
  if (!res.ok) throw new Error(`roles ${res.status}`);
  const ids: Record<string, string[]> = { [LINKED]: [], [PRO]: [], [LIFETIME]: [] };
  for (const role of await res.json()) {
    if (!(role.name in ids)) continue;
    if (want.includes(role.name) && BigInt(role.permissions ?? "0") & POWERS) throw new Error(`role ${role.name} has moderator powers`);
    ids[role.name].push(role.id);
  }
  for (const name of want) {
    if (ids[name].length) continue;
    const made = await bot("POST", `/guilds/${GUILD}/roles`, { name, color: COLOURS[name], permissions: "0", mentionable: false });
    if (!made.ok) throw new Error(`role ${name} ${made.status}`);
    ids[name] = [(await made.json()).id];
  }
  return ids;
}

// Gives what the plan has and takes the rest of our three; other roles are never touched. A role lets a member past the
// server's rules screen, so it waits until they accepted them.
type Given = "ok" | "away" | "waiting";
async function giveRoles(discordId: string, want: string[]): Promise<Given> {
  const member = await bot("GET", `/guilds/${GUILD}/members/${discordId}`);
  if (member.status === 404) return "away";
  if (!member.ok) throw new Error(`member ${member.status}`);
  const who = await member.json();
  if (who.pending && want.length) return "waiting";
  const has: string[] = who.roles ?? [];
  for (const [name, ids] of Object.entries(await roleIds(want))) {
    const held = ids.filter((id) => has.includes(id));
    const change = !want.includes(name) ? held.map((id) => ["DELETE", id]) : held.length ? [] : [["PUT", ids[0]]];
    for (const [method, id] of change) {
      const res = await bot(method, `/guilds/${GUILD}/members/${discordId}/roles/${id}`);
      if (!res.ok) throw new Error(`${name} ${res.status}`);
    }
  }
  return "ok";
}

// deno-lint-ignore no-explicit-any
async function planOf(admin: any, userId: string): Promise<Entitlement> {
  const { data, error } = await admin.from("entitlements").select("tier_id, tier_expires_at").eq("id", userId).maybeSingle();
  if (error) throw new Error("plan");
  return data;
}

// The plan's roles for the linked Discord. Read again afterwards: a link that was ended or moved meanwhile gets none.
// deno-lint-ignore no-explicit-any
async function sync(admin: any, userId: string, discordId: string): Promise<Given> {
  const given = await giveRoles(discordId, rolesFor(await planOf(admin, userId)));
  const { data: now, error } = await admin.from("discord_links").select("discord_id").eq("user_id", userId).maybeSingle();
  if (!error && now?.discord_id !== discordId) await giveRoles(discordId, []);
  return given;
}

// deno-lint-ignore no-explicit-any
async function link(admin: any, userId: string, code: string): Promise<Response> {
  const failed = () => json({ error: "That didn't work. Try again later." }, 502);
  const post = (path: string, more: Record<string, string>) => fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": AGENT },
    body: new URLSearchParams({ client_id: env("DISCORD_CLIENT_ID"), client_secret: env("DISCORD_CLIENT_SECRET"), ...more }).toString(),
  });
  const token = await post("/oauth2/token", { grant_type: "authorization_code", code, redirect_uri: REDIRECT });
  if (!token.ok) { console.error("discord token", token.status); return failed(); }
  const access = String((await token.json()).access_token ?? "");
  try {
    const me = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${access}`, "User-Agent": AGENT } });
    if (!me.ok) return failed();
    const who = await me.json();
    const id = String(who.id ?? ""), name = String(who.global_name || who.username || "").slice(0, 64);
    if (!/^\d{5,25}$/.test(id)) return failed();
    const taken = () => json({ error: "This Discord is already linked to another Jyson account. Unlink it there first." }, 409);
    const { data: owner, error: ownerError } = await admin.from("discord_links").select("user_id").eq("discord_id", id).maybeSingle();
    const { data: row, error: rowError } = await admin.from("discord_links").select("discord_id").eq("user_id", userId).maybeSingle();
    if (ownerError || rowError) return failed();
    if (owner && owner.user_id !== userId) return taken();             // one Discord, one Jyson account
    const before = row?.discord_id;
    if (before && before !== id) await giveRoles(before, []);          // the old one's roles go first, or nothing changes
    const { error } = await admin.from("discord_links").upsert({
      user_id: userId, discord_id: id, discord_name: name, linked_at: new Date().toISOString(),
    });
    if (error?.code === "23505") return taken();
    if (error) return failed();
    // onto the server first (201: added, 204: was there), then the roles. Linked stays linked when either fails:
    // the app's next sync tries the roles again.
    let given: Given = "away";
    try {
      const joined = await bot("PUT", `/guilds/${GUILD}/members/${id}`, { access_token: access });
      if (!joined.ok) throw new Error(`join ${joined.status}`);
      given = await sync(admin, userId, id);
    } catch (e) { console.error("discord roles", String(e)); }
    return json({ linked: true, name, given });
  } finally {
    await post("/oauth2/token/revoke", { token: access, token_type_hint: "access_token" }).catch(() => null);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who, error: whoError } = jwt ? await admin.auth.getUser(jwt) : { data: null, error: true };
  if (whoError || !who?.user?.id) return json({ error: "Sign in first." }, 401);
  const userId = who.user.id;
  let body: { action?: unknown; code?: unknown } = {};
  try { body = await req.json(); } catch { /* unknown action below */ }
  const action = body.action, code = typeof body.code === "string" ? body.code : "";

  const { data: now, error: linkError } = await admin.from("discord_links").select("discord_id, discord_name")
    .eq("user_id", userId).maybeSingle();
  if (linkError) return json({ error: "Couldn't read the link - try again later." }, 503);
  if ((action === "sync" || action === "unlink") && !now) return json({ linked: false, name: "" });
  if (!env("DISCORD_CLIENT_ID") || !env("DISCORD_CLIENT_SECRET") || !env("DISCORD_BOT_TOKEN")) {
    return json({ error: "Linking Discord isn't open yet." }, 503);
  }
  if (action === "start") {                                            // the app adds its own state
    const ask = new URLSearchParams({ response_type: "code", client_id: env("DISCORD_CLIENT_ID"), redirect_uri: REDIRECT,
                                      scope: "identify guilds.join" });
    return json({ url: `https://discord.com/oauth2/authorize?${ask}` });
  }
  try {
    if (action === "link" && code) return await link(admin, userId, code);
    if (action === "sync") {
      return json({ linked: true, name: now!.discord_name, given: await sync(admin, userId, now!.discord_id) });
    }
    if (action === "unlink") {
      await giveRoles(now!.discord_id, []);                            // the link stays when this fails, to try again
      const { error } = await admin.from("discord_links").delete().eq("user_id", userId);
      if (error) return json({ error: "Couldn't unlink - try again later." }, 503);
      // once more: a sync that ran at the same moment may have given them back
      await giveRoles(now!.discord_id, []).catch((e) => console.error("discord unlink", String(e)));
      return json({ linked: false, name: "" });
    }
  } catch (e) {
    console.error("discord", String(action), String(e));
    return json({ error: "Discord didn't answer. Try again later." }, 502);
  }
  return json({ error: "Unknown action." }, 400);
});
