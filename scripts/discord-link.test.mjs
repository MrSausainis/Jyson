// discord-link on Node with a fake Discord (fetch) and a fake database - no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const file = new URL("../supabase/functions/discord-link/index.ts", import.meta.url);

async function load({ plan = null, links = [], secrets = true, member = [], roles = [], joinFails = false, down = false,
                      pending = false, during = null } = {}) {
  const f = { db: { links: [...links] }, calls: [], given: new Set(member || []), down };
  let inGuild = member !== false;
  const table = (name) => {
    const where = {};
    let verb = "select", row = null;
    const run = () => {
      if (name === "entitlements") return { data: plan, error: null };
      const match = (l) => Object.entries(where).every(([k, v]) => l[k] === v);
      if (verb === "upsert") {
        if (f.db.links.some((l) => l.discord_id === row.discord_id && l.user_id !== row.user_id)) return { error: { code: "23505" } };
        f.db.links = f.db.links.filter((l) => l.user_id !== row.user_id).concat(row); return { error: null };
      }
      if (verb === "delete") { f.db.links = f.db.links.filter((l) => !match(l)); return { error: null }; }
      return { data: f.db.links.find(match) ?? null, error: null };
    };
    const q = { select: () => q, eq: (k, v) => { where[k] = v; return q; }, delete: () => { verb = "delete"; return q; },
                upsert: (r) => { verb = "upsert"; row = r; return q; }, maybeSingle: async () => run(), then: (ok) => ok(run()) };
    return q;
  };
  let handler = null;
  globalThis.Deno = { env: { get: (k) => k === "SUPABASE_URL" ? "https://db.example" : k.startsWith("DISCORD") && !secrets ? undefined : k },
                      serve: (h) => { handler = h; } };
  globalThis.__fake = { createClient: () => ({ from: table, auth: { getUser: async (t) => t === "good"
    ? { data: { user: { id: "user-1" } }, error: null } : { data: null, error: { message: "no" } } } }) };
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace("https://discord.com/api/v10", ""), method = init.method ?? "GET";
    f.calls.push([method, path, init.body ?? ""]);
    const reply = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
    if (path === "/oauth2/token") return String(init.body).includes("code=good") ? reply({ access_token: "user-token" }) : reply({}, 400);
    if (path === "/oauth2/token/revoke") return reply({});
    if (path === "/users/@me") return reply({ id: "4242424242", username: "nick", global_name: "Nick" });
    if (f.down) return reply({}, 503);
    if (path.endsWith("/roles") && method === "GET") return reply(roles);
    if (path.endsWith("/roles") && method === "POST") { const { name, permissions } = JSON.parse(init.body); const r = { id: "r-" + name, name, permissions }; roles.push(r); return reply(r); }
    const role = path.match(/\/members\/\d+\/roles\/(.+)$/);
    if (role) { method === "PUT" ? f.given.add(role[1]) : f.given.delete(role[1]); during?.(f); return reply(null, 204); }
    if (path.includes("/members/") && method === "PUT") { if (joinFails) return reply({}, 403); inGuild = true; return reply({}, 201); }
    if (path.includes("/members/")) return inGuild ? reply({ roles: [...f.given], pending }) : reply({}, 404);
    throw new Error("unexpected " + path);
  };
  const source = stripTypeScriptTypes(readFileSync(file, "utf8"), { mode: "strip" })
    .replace(/^import \{ createClient \} from "npm:[^"]+";$/m, "const { createClient } = globalThis.__fake;");
  await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${Math.random()}`);
  f.post = async (action, code, token = "good") => {
    const res = await handler(new Request("https://db.example/functions/v1/discord-link", { method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ action, code }) }));
    return [res.status, await res.json()];
  };
  return f;
}
const ROLES = [["L", "Jyson Linked"], ["P", "Jyson Pro"], ["T", "Jyson Lifetime"], ["M", "Moderator", "8"]]
  .map(([id, name, permissions = "0"]) => ({ id, name, permissions }));
const LINK = { user_id: "user-1", discord_id: "4242424242", discord_name: "Nick" };
const LIFETIME = { tier_id: "lifetime", tier_expires_at: null };

test("only the account itself, and only once the secrets are there", async () => {
  assert.equal((await (await load()).post("start", "", null))[0], 401);
  assert.equal((await (await load()).post("sync", "", "stolen"))[0], 401);
  const closed = await load({ secrets: false });
  assert.equal((await closed.post("start"))[0], 503);
  assert.deepEqual(await closed.post("unlink"), [200, { linked: false, name: "" }]);     // deleting an account asks this
});

test("linked, on the server, and with the plan's roles", async () => {
  const f = await load({ plan: LIFETIME, member: false });
  const ask = new URL((await f.post("start"))[1].url);
  assert.equal(ask.origin + ask.pathname, "https://discord.com/oauth2/authorize");
  assert.equal(ask.searchParams.get("scope"), "identify guilds.join");
  assert.equal(ask.searchParams.get("redirect_uri"), "http://127.0.0.1:8919/callback");
  assert.deepEqual(await f.post("link", "good"), [200, { linked: true, name: "Nick", given: "ok" }]);
  assert.deepEqual([...f.given].sort(), ["r-Jyson Lifetime", "r-Jyson Linked", "r-Jyson Pro"]);
  assert.ok(f.calls.some(([, p]) => p === "/oauth2/token/revoke"), "Discord's token is not kept");
  assert.ok(!JSON.stringify(f.db).includes("user-token"));
  assert.equal((await f.post("link", "wrong"))[0], 502);
  assert.equal((await f.post("link"))[0], 400);
});

test("one Discord belongs to one Jyson account", async () => {
  const f = await load({ links: [{ ...LINK, user_id: "user-2" }] });
  const [status, { error }] = await f.post("link", "good");
  assert.equal(status, 409);
  assert.match(error, /already linked/);
  assert.equal(f.given.size, 0);
  const moving = await load({ roles: [...ROLES], member: ["L"], links: [{ ...LINK, user_id: "user-2" }, { ...LINK, discord_id: "1111111111" }] });
  assert.equal((await moving.post("link", "good"))[0], 409);
  assert.deepEqual([...moving.given], ["L"], "a refused move keeps the old one's roles");
});

test("roles follow the plan, and others are never touched", async () => {
  const over = await load({ roles: [...ROLES], links: [LINK], member: ["L", "P", "M"], plan: { tier_id: "pro", tier_expires_at: "2026-01-01T00:00:00Z" } });
  assert.equal((await over.post("sync"))[1].given, "ok");
  assert.deepEqual([...over.given].sort(), ["L", "M"]);
  const trial = await load({ roles: [...ROLES], links: [LINK], member: ["M"], plan: { tier_id: "trial", tier_expires_at: "2999-01-01T00:00:00Z" } });
  await trial.post("sync");
  assert.deepEqual([...trial.given].sort(), ["L", "M"]);
  const twice = await load({ roles: [...ROLES, { id: "P2", name: "Jyson Pro", permissions: "0" }], links: [LINK], member: ["L", "P", "P2"] });
  await twice.post("sync");
  assert.deepEqual([...twice.given], ["L"], "a role made twice is taken twice");
});

test("a role with moderator powers is never given", async () => {
  const f = await load({ roles: [{ id: "L", name: "Jyson Linked", permissions: "8" }], links: [LINK] });
  assert.equal((await f.post("sync"))[0], 502);
  assert.equal(f.given.size, 0);
  f.given.add("L");
  assert.equal((await f.post("unlink"))[0], 200);
  assert.equal(f.given.size, 0, "but it is always taken away");
});

test("the server's rules come first", async () => {
  const f = await load({ roles: [...ROLES], links: [LINK], pending: true });
  assert.equal((await f.post("sync"))[1].given, "waiting");
  assert.equal(f.given.size, 0);
});

test("a link is not forgotten while its roles cannot be taken", async () => {
  const f = await load({ roles: [...ROLES], links: [LINK], member: ["L", "P", "M"], down: true });
  assert.equal((await f.post("unlink"))[0], 502);
  assert.equal(f.db.links.length, 1);
  f.down = false;
  assert.deepEqual((await f.post("unlink"))[1], { linked: false, name: "" });
  assert.deepEqual([[...f.given], f.db.links], [["M"], []]);
  const move = await load({ roles: [...ROLES], links: [{ ...LINK, discord_id: "1111111111" }], down: true });
  assert.equal((await move.post("link", "good"))[0], 502);
  assert.equal(move.db.links[0].discord_id, "1111111111");
});

test("a link ended while roles were being given leaves none behind", async () => {
  const f = await load({ roles: [...ROLES], links: [LINK], plan: LIFETIME, during: (x) => { x.db.links = []; } });
  await f.post("sync");
  assert.equal(f.given.size, 0);
});

test("still linked when Discord refuses to let the person in", async () => {
  const f = await load({ member: false, joinFails: true });
  assert.deepEqual((await f.post("link", "good"))[1], { linked: true, name: "Nick", given: "away" });
});
