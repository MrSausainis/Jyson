try {

if (typeof supabase === "undefined") {
  throw new Error("The Supabase library itself never loaded - reload the page; " +
    "a browser extension may be blocking this site's scripts.");
}

const SUPABASE_URL = "https://upiadmvxzphegivqszvp.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_iS9do7OPQuY-zEeAFfSrWQ_zA_IAObI";
const DOWNLOAD_URL = "https://github.com/MrSausainis/Jyson/releases/latest/download/Jyson-AI-Setup.exe";
const RESEND_COOLDOWN_SECONDS = 30;
// Owner, 7 Nov 2026: no paid sales until the seller can register. Since 14 Nov a new account starts on Free and can take
// a free trial (public.start_trial; one per account every 60 days). Flip with create-checkout's SALES_OPEN at launch.
const SALES_OPEN = true;
const LEGAL_RELEASE = {
  version: "2026-12-10.1",
  terms_sha256: "0ee05b6047764569921761493d7e67c609fd117a150e91fb71309f5fe89d9783",
  privacy_sha256: "e8798e400d84b200c23a7169657e5f0e6f1d908dadf585d03e77307efd343174",
};

// The app's themes (jyson_theme.THEMES): background, surface and accent.
const THEME_COLORS = {
  "Mature / Graphite":  { bg: "#0f1012", surface: "#17191c", accent: "#7f95ad" },
  "Mature / Slate":     { bg: "#0d1114", surface: "#151b20", accent: "#7399a2" },
  "Mature / Sandstone": { bg: "#12100e", surface: "#1c1916", accent: "#b09a79" },
  "Spectrum / Violet":  { bg: "#0c0a10", surface: "#17131d", accent: "#9a79c8" },
  "Spectrum / Cyan":    { bg: "#091013", surface: "#111b20", accent: "#5b9faf" },
  "Spectrum / Crimson": { bg: "#11090b", surface: "#1d1215", accent: "#c25f6c" },
  "Spectrum / Emerald": { bg: "#09100c", surface: "#121b16", accent: "#5b9a76" },
  "Minimal / OLED":     { bg: "#000000", surface: "#000000", accent: "#7f93a8" },
  "Minimal / Mono":     { bg: "#090909", surface: "#121212", accent: "#d8d8d8" },
};
const ALL_THEME_NAMES = Object.keys(THEME_COLORS);
const DEFAULT_THEME = "Mature / Graphite";
// Old names still stored on accounts and in tier lists (same map as the app's LEGACY_THEME_ALIASES).
const LEGACY_THEME_ALIASES = {
  "Holographic E.V.A.": "Spectrum / Cyan",
  "Frost": "Spectrum / Cyan",
  "Phantom Silver": "Mature / Slate",
  "Obsidian": "Mature / Graphite",
  "Crimson Core": "Spectrum / Crimson",
  "Crimson": "Spectrum / Crimson",
  "Midnight Purple": "Spectrum / Violet",
  "Emerald": "Spectrum / Emerald",
  "Monochrome": "Minimal / Mono",
  "OLED": "Minimal / OLED",
};
const themeName = (name) => LEGACY_THEME_ALIASES[name] || name;

const PAGE_PARAMS = new URLSearchParams(window.location.search);
const DESKTOP_LOGIN_MODE = PAGE_PARAMS.has("desktop_callback");

const supa = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: DESKTOP_LOGIN_MODE
    ? { persistSession: false, autoRefreshToken: false }
    : { persistSession: true, autoRefreshToken: true },
});
const el = (id) => document.getElementById(id);

function canonicalPublicName(value) {
  const name = value.normalize("NFC").replace(/^ +| +$/g, "").replace(/ +/g, " ");
  return [...name].length >= 1 && [...name].length <= 32 && /^[\p{L}0-9 _.-]+$/u.test(name) ? name : null;
}
const ACCOUNT_NAME_HINT = "Use up to 32 characters: letters, numbers, spaces and . _ -";

if (DESKTOP_LOGIN_MODE) {
  el("authTitle").textContent = "Connect desktop";
  el("authSubtitle").textContent = "Log in here to create a separate secure desktop session.";
}

function validatedDesktopCallback(rawCallback, expectedState, requireState) {
  if (!rawCallback) return null;
  try {
    const target = new URL(rawCallback);
    const host = target.hostname.toLowerCase();
    const loopback = host === "127.0.0.1" || host === "localhost";
    const port = Number(target.port || 0);
    if (target.protocol !== "http:" || !loopback || target.pathname !== "/callback" ||
        !Number.isInteger(port) || port < 1 || port > 65535 ||
        target.username || target.password) {
      return null;
    }
    if (requireState && (!expectedState || target.searchParams.get("state") !== expectedState)) {
      return null;
    }
    return target;
  } catch (_) {
    return null;
  }
}

function postDesktopSession(target, state, session, accountName) {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = target.origin + target.pathname;
  form.style.display = "none";
  const fields = {
    state,
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    account_name: accountName,
  };
  Object.entries(fields).forEach(([name, value]) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value || "";
    form.appendChild(input);
  });
  document.body.appendChild(form);
  form.submit();
}

function showMsg(id, text, kind){
  const box = el(id);
  box.textContent = text;
  box.className = "msg " + kind;
  box.style.display = "block";
}
function hideMsg(id){ el(id).style.display = "none"; }
function setBusy(btn, busy, label){
  btn.disabled = busy;
  if (label !== undefined) btn.textContent = label;
}

function fadeIn(elOrId){
  const target = typeof elOrId === "string" ? el(elOrId) : elOrId;
  if (!target) return;
  target.classList.remove("fade-in");
  void target.offsetWidth;
  target.classList.add("fade-in");
}

function showWrap(which){
  el("loadingWrap").classList.add("hidden");
  el("authWrap").classList.toggle("hidden", which !== "auth");
  el("brokenWrap").classList.toggle("hidden", which !== "broken");
  el("dashShell").classList.toggle("hidden", which !== "dash");
  el("headerUser").classList.toggle("hidden", which !== "dash");
  const shown = which === "auth" ? el("authView") : which === "broken" ? el("brokenView") : el("dashShell");
  fadeIn(shown);
}

document.querySelectorAll(".dash-nav-item").forEach((item) => {
  item.onclick = () => {
    document.querySelectorAll(".dash-nav-item").forEach((i) => i.classList.remove("active"));
    document.querySelectorAll(".dash-section").forEach((s) => s.classList.remove("active"));
    item.classList.add("active");
    document.querySelectorAll(".dash-nav-item").forEach((i) => i.setAttribute("aria-current", String(i === item)));
    const section = el("section-" + item.dataset.section);
    section.classList.add("active");
    fadeIn(section);
  };
});

function openDashboardSection(name){
  const item = document.querySelector(`.dash-nav-item[data-section="${name}"]`);
  if (item) item.click();
}
document.querySelectorAll("[data-open-section]").forEach((btn) => {
  btn.onclick = () => openDashboardSection(btn.dataset.openSection);
});

const authTabs = [
  { name: "signup", tab: el("tabSignup"), panel: el("signupForm") },
  { name: "login", tab: el("tabLogin"), panel: el("loginForm") },
];

// The card's own heading; the forgot and recovery forms bring theirs.
function authHeading(title, starred) {
  if (!DESKTOP_LOGIN_MODE && title) el("authTitle").textContent = title;
  el("authTitle").classList.toggle("hidden", !title);
  el("authSubtitle").classList.toggle("hidden", !title || !(starred || DESKTOP_LOGIN_MODE));
}

let recovering = false;          // came from a password-reset letter: the new password first, the account after it
function selectAuthTab(name, focusTab = false) {
  recovering = false;
  el("recoveryForm").classList.add("hidden");
  authHeading(name === "login" ? "Log in" : "Create your account", name !== "login");
  authTabs.forEach(({ name: tabName, tab, panel }) => {
    const selected = tabName === name;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panel.classList.toggle("hidden", !selected);
    panel.setAttribute("aria-hidden", String(!selected));
    if (selected) fadeIn(panel);
  });
  el("forgotForm").classList.add("hidden");
  hideMsg("authMsg");
  if (focusTab) authTabs.find(({ name: tabName }) => tabName === name)?.tab.focus();
}

authTabs.forEach(({ name, tab }, index) => {
  tab.onclick = () => selectAuthTab(name);
  tab.onkeydown = (event) => {
    let nextIndex = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % authTabs.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + authTabs.length) % authTabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = authTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    selectAuthTab(authTabs[nextIndex].name, true);
  };
});

el("forgotLink").onclick = (e) => {
  e.preventDefault();
  hideMsg("authMsg");
  el("loginForm").classList.add("hidden");
  el("loginForm").setAttribute("aria-hidden", "true");
  el("forgotForm").classList.remove("hidden");
  authHeading("");
  el("forgot_email").value = el("li_email").value;
};
el("backToLoginLink").onclick = (e) => {
  e.preventDefault();
  selectAuthTab("login");
};
el("forgot_submit").onclick = async () => {
  hideMsg("authMsg");
  const email = el("forgot_email").value.trim();
  if (!email) {
    showMsg("authMsg", "Enter your email first.", "error");
    return;
  }
  setBusy(el("forgot_submit"), true, "Sending...");
  const { error } = await supa.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname,
  });
  setBusy(el("forgot_submit"), false, "Send reset link");
  if (error) {
    showMsg("authMsg", error.message, "error");
    return;
  }
  showMsg("authMsg", "If that email has an account, a reset link is on its way. Check spam too.", "ok");
};
el("recovery_submit").onclick = async () => {
  hideMsg("authMsg");
  const pass = el("recovery_pass").value;
  if (!pass || pass.length < 12) {
    showMsg("authMsg", "Password needs to be at least 12 characters.", "error");
    return;
  }
  setBusy(el("recovery_submit"), true, "...");
  const { error } = await supa.auth.updateUser({ password: pass });
  setBusy(el("recovery_submit"), false, "Set new password");
  if (error) {
    showMsg("authMsg", error.message, "error");
    return;
  }
  showWrap("auth");
  el("recoveryForm").classList.add("hidden");
  selectAuthTab("login");
  showMsg("authMsg", "Password updated - you're logged in.", "ok");
  await refreshSession();
};

supa.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") {
    recovering = true;
    showWrap("auth");
    el("loginForm").classList.add("hidden");
    el("signupForm").classList.add("hidden");
    el("forgotForm").classList.add("hidden");
    el("recoveryForm").classList.remove("hidden");
    authHeading("");
  }
});

let lastSignupEmail = null;
let resendTimer = null;

function startResendCooldown(){
  const btn = el("su_resend");
  btn.classList.remove("hidden");
  let remaining = RESEND_COOLDOWN_SECONDS;
  setBusy(btn, true, `Resend in ${remaining}s`);
  clearInterval(resendTimer);
  resendTimer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(resendTimer);
      setBusy(btn, false, "Resend confirmation email");
    } else {
      setBusy(btn, true, `Resend in ${remaining}s`);
    }
  }, 1000);
}

el("su_resend").onclick = async () => {
  if (!lastSignupEmail) return;
  setBusy(el("su_resend"), true, "Sending...");
  const { error } = await supa.auth.resend({ type: "signup", email: lastSignupEmail });
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("rate") || msg.includes("limit")) {
      showMsg("authMsg", "Too many emails in a short time. Wait an hour, then try again.", "error");
    } else {
      showMsg("authMsg", error.message, "error");
    }
  } else {
    showMsg("authMsg", "Confirmation email resent to " + lastSignupEmail + ".", "ok");
  }
  startResendCooldown();
};

// Each sign-up field's problem, or "" when it is fine.
function signupProblems() {
  const name = el("su_name").value, email = el("su_email").value.trim(), pass = el("su_pass").value;
  return {
    su_name: !name.trim() ? "Choose an account name." : canonicalPublicName(name) ? ""
      : [...name.trim()].length > 32 ? `Too long: 32 characters at most (now ${[...name.trim()].length}).`
      : "Only letters, numbers, spaces and . _ - are allowed.",
    su_email: !email ? "Enter your email." : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? "" : "This doesn't look like an email address.",
    su_pass: !pass ? "Choose a password." : pass.length >= 12 ? "" : `At least 12 characters (now ${pass.length}).`,
    su_legal: el("su_legal").checked ? "" : "Tick this to create an account.",
  };
}
const signupTouched = new Set();
// Fields turn red only once touched (or after a click on the button); the button stays dimmed until all is fine.
function paintSignup(showAll = false) {
  const problems = signupProblems();
  for (const [id, problem] of Object.entries(problems)) {
    const show = Boolean(problem) && (showAll || signupTouched.has(id));
    if (showAll) signupTouched.add(id);
    el(id).setAttribute("aria-invalid", String(show));
    el(id + "_err").textContent = show ? problem : "";
    if (id === "su_legal") el("su_legal_row").classList.toggle("invalid", show);
  }
  const ok = Object.values(problems).every((p) => !p);
  el("su_submit").setAttribute("aria-disabled", String(!ok));
  return ok;
}
for (const id of ["su_name", "su_email", "su_pass", "su_legal"]) {
  const field = el(id);
  field.addEventListener("input", () => paintSignup());
  field.addEventListener("change", () => { signupTouched.add(id); paintSignup(); });
  field.addEventListener("blur", () => { if (id !== "su_legal" && field.value) signupTouched.add(id); paintSignup(); });
}

el("su_submit").onclick = async () => {
  hideMsg("authMsg");
  if (el("su_submit").disabled) return;
  if (!paintSignup(true)) {
    const first = Object.entries(signupProblems()).find(([, p]) => p);
    if (first) el(first[0]).focus?.();
    return;
  }
  const account_name = canonicalPublicName(el("su_name").value);
  const email = el("su_email").value.trim();
  const password = el("su_pass").value;
  el("su_name").value = account_name;

  setBusy(el("su_submit"), true);
  const { data, error } = await supa.auth.signUp({
    email, password,
    // The ticked box above; recorded on the server at the first sign-in (refreshLegalState).
    options: { data: { account_name, legal_agreed_version: LEGAL_RELEASE.version } },
  });

  if (error) {
    setBusy(el("su_submit"), false, "Create account");
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("duplicate") || msg.includes("unique")) {
      showMsg("authMsg", "That account name is already taken - try another.", "error");
    } else if (msg.includes("rate") || msg.includes("limit")) {
      showMsg("authMsg", "Too many sign-ups in a short time. Wait an hour, then try again.", "error");
    } else {
      showMsg("authMsg", error.message, "error");
    }
    return;
  }

  if (data.session) {
    await refreshSession();
  } else {
    lastSignupEmail = email;
    setBusy(el("su_submit"), true, "Check your email");
    showMsg("authMsg",
      "Account created. Check " + email + " for a confirmation link, " +
      "then log in here. Didn't get it? Check spam, or send it again with the button above.", "ok");
    startResendCooldown();
  }
};

el("li_submit").onclick = async () => {
  hideMsg("authMsg");
  const email = el("li_email").value.trim();
  const password = el("li_pass").value;
  if (!email || !password) {
    showMsg("authMsg", "Enter your email and password.", "error");
    return;
  }
  setBusy(el("li_submit"), true);
  const { error } = await supa.auth.signInWithPassword({ email, password });
  if (error) {
    setBusy(el("li_submit"), false, "Log in");
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("confirm")) {
      showMsg("authMsg", "Confirm your email first - check your inbox for the link.", "error");
    } else {
      showMsg("authMsg", "Couldn't log in - check your email and password.", "error");
    }
    return;
  }
  try { await refreshSession(); } finally { setBusy(el("li_submit"), false, "Log in"); }
};

// Enter in a field presses that form's button.
for (const [form, button] of [["signupForm", "su_submit"], ["loginForm", "li_submit"], ["forgotForm", "forgot_submit"], ["recoveryForm", "recovery_submit"]]) {
  el(form).addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input:not([type=checkbox])") && !el(button).disabled) el(button).click(); });
}

async function doLogout(){
  await supa.auth.signOut({ scope: "local" });
  location.replace(location.pathname + location.search);          // a fresh page: nothing of this person stays for the next
}
el("logoutBtn").onclick = doLogout;
el("brokenLogoutBtn").onclick = doLogout;

const dlBtn = el("downloadBtn");
if (dlBtn && dlBtn.tagName !== "A") {
  dlBtn.onclick = () => { window.location.href = DOWNLOAD_URL; };
}

async function startCheckout(tierKey) {
  hideMsg("upgradeMsg");
  if (tierKey !== "lifetime") {
    showMsg("upgradeMsg", "Only the Lifetime plan is available right now.", "error");
    return;
  }
  if (!el("startNow").checked) {
    el("startNow").closest?.(".check-row")?.classList.add("invalid");
    showMsg("upgradeMsg", "Tick the box above first to confirm immediate activation and the EU withdrawal terms.", "error");
    return;
  }
  if (!await refreshLegalState()) {
    showMsg("upgradeMsg", "Agree to the current Terms at the top of this page first.", "error");
    el("legalPanel").scrollIntoView({ block: "start", behavior: "auto" });
    return;
  }
  const buy = el("upgradeLifetimeBtn");
  if (buy.disabled) return;                      // every click made one more Paysera order
  setBusy(buy, true);
  showMsg("upgradeMsg", "Opening Paysera checkout...", "ok");
  const { data, error } = await supa.functions.invoke("create-checkout", {
    body: {
      plan: "lifetime",
      withdrawal_waiver_accepted: true,
      legal_version: LEGAL_RELEASE.version,
    },
  });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch {}
    setBusy(buy, false);
    showMsg("upgradeMsg", "Couldn't start checkout: " + msg, "error");
    return;
  }
  if (data && data.url) {
    window.location.href = data.url;
  } else {
    setBusy(buy, false);
    showMsg("upgradeMsg", "Paysera didn't return a checkout URL - try again in a moment.", "error");
  }
}

el("upgradeMonthlyBtn").onclick = () => startCheckout("monthly");
el("upgradeAnnualBtn").onclick = () => startCheckout("annual");
el("upgradeLifetimeBtn").onclick = () => startCheckout("lifetime");
window.addEventListener("pageshow", (e) => { if (e.persisted) { setBusy(el("upgradeLifetimeBtn"), false); hideMsg("upgradeMsg"); } });   // Back from Paysera

// The plans' prices from the admin panel, and the lifetime card only while its launch offer is open (places left).
async function loadOffer() {
  const [{ data: config }, { data: offer }] = await Promise.all([
    supa.from("app_config").select("value").eq("key", "prices").maybeSingle(),
    supa.rpc("offer_status"),
  ]);
  const prices = config?.value || {};
  document.querySelectorAll("[data-plan-price]").forEach((node) => {
    const value = Number(prices[node.dataset.planPrice]);
    if (Number.isFinite(value) && value > 0) node.textContent = value.toFixed(2);
  });
  const life = offer?.lifetime || {};
  el("lifetimeCard").classList.remove("hidden");
  // EUR 17 with a #1-#50 number for the first 50, then EUR 25 (the server charges what offer_status says).
  const now = Number(life.current_price);
  if (now > 0) document.querySelectorAll('[data-plan-price="lifetime"]').forEach((n) => { n.textContent = Number.isInteger(now) ? String(now) : now.toFixed(2); });
  const after = Number(life.after_price);
  if (typeof life.left === "number" && life.left > 0) {
    el("lifetimeOffer").textContent = `First ${life.limit} users (#1–#${life.limit} badge)${after > 0 ? ` · €${after} after` : ""}. All Pro features + future updates. Pay once. ${life.left} / ${life.limit} spots left.`;
  } else if (life.open === true) {
    el("lifetimeOffer").textContent = `One-time payment · Early #1–#${life.limit || 50} spots claimed. All Pro features + future updates.`;
  }
}

el("startNow").addEventListener("change", () => el("startNow").closest?.(".check-row")?.classList.remove("invalid"));

// The free trial on request (owner, 14 Nov): the database says whether this account may start one now.
function longDay(t, timeZone) { return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric", timeZone }); }
async function loadTrial() {
  const { data, error } = await supa.rpc("my_trial");
  const box = el("planTrial");
  if (error || !data) { box.classList.add("hidden"); return; }
  const note = data.can_start ? `Every feature for ${data.days} days. No card, and it ends by itself - then you're back on Free.`
    : !data.on_plan && data.open && data.next_trial ? `You had a free trial recently. The next one is possible from ${longDay(data.next_trial)}.`
    : "";
  el("planTrialNote").textContent = note;
  el("startTrialBtn").classList.toggle("hidden", !data.can_start);
  box.classList.toggle("hidden", !note);
}
el("startTrialBtn").addEventListener("click", async () => {
  const btn = el("startTrialBtn");
  setBusy(btn, true, "Starting...");
  const { data, error } = await supa.rpc("start_trial");
  setBusy(btn, false, "Start free trial");
  if (error) { showMsg("upgradeMsg", error.message || "The trial could not be started.", "error"); return; }
  showMsg("upgradeMsg", `Done - every feature until ${longDay(data.ends)}. In Jyson: Settings > Account > Refresh plan.`, "ok");
  await refreshSession();
});

el("settingsSave").onclick = async () => {
  hideMsg("settingsMsg");
  const newName = canonicalPublicName(el("settingsName").value);
  if (!newName) {
    showMsg("settingsMsg", ACCOUNT_NAME_HINT, "error");
    return;
  }
  setBusy(el("settingsSave"), true, "...");
  const { data: { session } } = await supa.auth.getSession();
  const { error } = await supa.from("profiles").update({ account_name: newName }).eq("id", session.user.id);
  setBusy(el("settingsSave"), false, "Save");

  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("duplicate") || msg.includes("unique")) {
      showMsg("settingsMsg", "That name is already taken - try another.", "error");
    } else {
      showMsg("settingsMsg", error.message, "error");
    }
    return;
  }
  showMsg("settingsMsg", "Saved.", "ok");
  el("settingsName").value = newName;
  el("dashName").textContent = newName;
  el("dashAvatar").textContent = newName.charAt(0).toUpperCase();
  if (el("headerName")) { el("headerName").textContent = newName; el("headerAvatar").textContent = newName.charAt(0).toUpperCase(); }
};

el("settingsPassSave").onclick = async () => {
  hideMsg("settingsPassMsg");
  const pass1 = el("settingsNewPass").value;
  const pass2 = el("settingsNewPass2").value;

  if (!pass1 || !pass2) {
    showMsg("settingsPassMsg", "Fill in both fields.", "error");
    return;
  }
  if (pass1.length < 12) {
    showMsg("settingsPassMsg", "Password needs to be at least 12 characters.", "error");
    return;
  }
  if (pass1 !== pass2) {
    showMsg("settingsPassMsg", "Passwords don't match.", "error");
    return;
  }

  setBusy(el("settingsPassSave"), true, "...");
  const { error } = await supa.auth.updateUser({ password: pass1 });
  setBusy(el("settingsPassSave"), false, "Change password");

  if (error) {
    showMsg("settingsPassMsg", error.message, "error");
    return;
  }
  el("settingsNewPass").value = "";
  el("settingsNewPass2").value = "";
  try { await supa.auth.signOut({ scope: "others" }); } catch (_) {}
  showMsg("settingsPassMsg", "Password changed. Other sessions were asked to sign out.", "ok");
};

let selectedRating = 0;
function paintStars(rating){
  document.querySelectorAll("#starPicker [data-star]").forEach((s) => {
    s.classList.toggle("filled", parseInt(s.dataset.star) <= rating);
    s.setAttribute("aria-pressed", String(parseInt(s.dataset.star) === rating));
  });
}
document.querySelectorAll("#starPicker [data-star]").forEach((s) => {
  s.onclick = () => {
    selectedRating = parseInt(s.dataset.star);
    paintStars(selectedRating);
  };
});

async function loadOwnReview(uid){
  const { data } = await supa.from("reviews").select("rating, body").eq("id", uid).maybeSingle();
  if (data) {
    selectedRating = data.rating;
    paintStars(selectedRating);
    el("reviewBody").value = data.body;
  }
}

el("reviewSave").onclick = async () => {
  hideMsg("reviewMsg");
  const body = el("reviewBody").value.trim();
  if (!selectedRating) {
    showMsg("reviewMsg", "Pick a star rating first.", "error");
    return;
  }
  if (!body) {
    showMsg("reviewMsg", "Write a few words first.", "error");
    return;
  }
  const { data: { session } } = await supa.auth.getSession();
  const { data: profile } = await supa.from("profiles").select("account_name").eq("id", session.user.id).maybeSingle();
  setBusy(el("reviewSave"), true, "...");
  const { error } = await supa.from("reviews").upsert({
    id: session.user.id,
    account_name: profile.account_name,
    rating: selectedRating,
    body: body,
  });
  setBusy(el("reviewSave"), false, "Save review");
  if (error) {
    showMsg("reviewMsg", error.message, "error");
    return;
  }
  showMsg("reviewMsg", "Saved - thank you!", "ok");
};

async function refreshSession(){
  let session;
  try {
    const result = await supa.auth.getSession();
    if (result.error) throw result.error;
    session = result.data.session;
  } catch (e) {
    console.error("Session check failed:", e);
    showWrap("auth");
    showMsg("authMsg", "Could not verify your session - please log in.", "error");
    return;
  }
  if (!session) { showWrap("auth"); return; }

  const uid = session.user.id;
  const { data: profile } = await supa.from("profiles").select("account_name").eq("id", uid).maybeSingle();
  const { data: entitlement } = await supa.from("entitlements")
    .select("tier_id, tier_source, tier_expires_at, preferred_theme, lifetime_number, tiers(display_name, cloud_enabled, " +
            "widgets_enabled, music_player_enabled, office_tools_enabled, " +
            "streamer_tools_enabled, allowed_themes, future_updates)")
    .eq("id", uid).maybeSingle();

  if (!profile || !entitlement) {
    showWrap("broken");
    return;
  }

  let effectiveEntitlement = entitlement;
  const expiresAt = entitlement.tier_expires_at ? Date.parse(entitlement.tier_expires_at) : NaN;
  if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
    const { data: freeTier } = await supa.from("tiers")
      .select("display_name, cloud_enabled, widgets_enabled, music_player_enabled, " +
              "office_tools_enabled, streamer_tools_enabled, " +
              "allowed_themes, future_updates")
      .eq("tier_id", "free").maybeSingle();
    effectiveEntitlement = {
      ...entitlement,
      tier_id: "free",
      tier_source: "expired",
      tiers: freeTier || { display_name: "Free", allowed_themes: [DEFAULT_THEME] },
    };
  }

  const hasLegalAcceptance = await refreshLegalState(uid);
  if (recovering) return;
  const params = PAGE_PARAMS;
  const desktopCallback = params.get("desktop_callback");
  if (desktopCallback && hasLegalAcceptance) {
    const desktopState = params.get("desktop_state");
    const handoffMode = params.get("desktop_handoff");
    const v2 = handoffMode === "post-v2";
    const target = validatedDesktopCallback(desktopCallback, desktopState, v2);
    if (!target) {
      showWrap("dash");
      showMsg("dashMsg", "Jyson desktop sign-in request was invalid. Start sign-in again from Jyson.", "error");
      return;
    }

    if (v2) {
      postDesktopSession(target, desktopState, session, profile.account_name);
    } else {
      target.searchParams.set("access_token", session.access_token);
      target.searchParams.set("refresh_token", session.refresh_token);
      target.searchParams.set("account_name", profile.account_name);
      window.location.replace(target.toString());
    }
    return;
  }

  showWrap("dash");
  const displayTier = effectiveEntitlement.tiers?.display_name || effectiveEntitlement.tier_id;
  const source = effectiveEntitlement.tier_source;
  const givenPlan = source === "manual" && effectiveEntitlement.tier_id !== "free";   // a hand-set Free is just Free
  const sourceLabel = givenPlan ? "Given by the Jyson team" :
                      source === "paysera" ? `Paid once - Lifetime${effectiveEntitlement.lifetime_number ? ` #${effectiveEntitlement.lifetime_number}` : ""}` :
                      source === "trial" ? (effectiveEntitlement.tier_id === "release" ? "Free release membership" : "Free trial") :
                      source === "code" && effectiveEntitlement.tier_id !== "free" ? "From a code" :
                      source === "expired" ? "Plan ended" : "Free";
  const allowedThemes = [...new Set((effectiveEntitlement.tiers?.allowed_themes || [DEFAULT_THEME]).map(themeName))]
    .filter((name) => THEME_COLORS[name]);
  const normalizedTheme = [themeName(effectiveEntitlement.preferred_theme), DEFAULT_THEME, allowedThemes[0]]
    .find((name) => name && THEME_COLORS[name] && allowedThemes.includes(name)) || DEFAULT_THEME;

  el("dashName").textContent = profile.account_name;
  el("dashAvatar").textContent = profile.account_name.charAt(0).toUpperCase();
  el("dashTier").textContent = displayTier;
  el("dashSource").textContent = sourceLabel;
  el("sidebarTier").textContent = displayTier;
  el("headerName").textContent = profile.account_name;
  el("headerAvatar").textContent = profile.account_name.charAt(0).toUpperCase();
  el("overviewEmail").textContent = session.user.email || "Signed in";
  el("overviewPlan").textContent = displayTier;
  el("overviewTheme").textContent = normalizedTheme.split(" / ")[1];
  wearTheme(normalizedTheme, Boolean(effectiveEntitlement.preferred_theme));
  el("settingsName").value = profile.account_name;
  // The free time ends at midnight in Lithuania, so that day is the same everywhere.
  const endDay = Number.isFinite(expiresAt) ? longDay(expiresAt, effectiveEntitlement.tier_id === "release" ? "Europe/Vilnius" : undefined) : "";
  el("dashExpires").textContent = Number.isFinite(expiresAt)
    ? (expiresAt <= Date.now() ? "Ended " : "Until ") + endDay
    : "";
  // Show only what fits this plan: choices when there is none, controls for a paid one, a note for a given one.
  const isPayseraOneTime = source === "paysera";
  const paid = isPayseraOneTime && effectiveEntitlement.tier_id !== "free";
  el("planChoose").classList.toggle("hidden", !SALES_OPEN || paid || givenPlan);
  const planNote = effectiveEntitlement.tier_id === "suspended" ? "This account is suspended. Write to Jysonsupport@gmail.com."
    : paid ? `Paid once via Paysera — your Lifetime Pro access${effectiveEntitlement.lifetime_number ? ` (#${effectiveEntitlement.lifetime_number})` : ""} is active for good. There is nothing to renew or cancel.`
    : givenPlan ? "This plan was given to you by the Jyson team. There is nothing to pay or cancel."
    : source === "trial" && Number.isFinite(expiresAt) && expiresAt > Date.now()
      ? (effectiveEntitlement.tier_id === "release" ? "Everything is free for everyone until " : "Your free trial runs until ")
        + `${endDay}. No card, nothing to pay, and it ends by itself.`
    : !SALES_OPEN && !paid ? "Paid plans aren't on sale yet while we finish the paperwork." : "";
  el("overviewPlanNote").textContent = planNote
    || (source === "expired" ? "Your plan ended. You are back on Free."
    : effectiveEntitlement.tier_id !== "free" ? (endDay ? `Active until ${endDay}.` : "This plan has no end date.")
    : Date.now() < FREE_UNTIL ? "Every feature is free until 31 December 2026. After that the basics stay free."
    : "The basics, free for good.");
  el("planManual").textContent = planNote;
  el("planManual").classList.toggle("hidden", !planNote);
  loadTrial();
  if (SALES_OPEN && !paid) loadOffer().catch(() => {});
  if (window.location.hash === "#plan") openDashboardSection("plan");

  const checkoutState = params.get("checkout");
  if (checkoutState) {
    params.delete("checkout");                        // once: refreshSession runs this again after the re-check
    history.replaceState(null, "", window.location.pathname + (params.toString() ? "?" + params : "") + window.location.hash);
  }
  if (checkoutState === "success") confirmPayment(effectiveEntitlement.tier_id);
  else if (checkoutState === "cancelled") showMsg("dashMsg", "Checkout was cancelled. Your current plan was not changed.", "warn");
  if (await isAdmin()) {
    el("auditTab").classList.remove("hidden");
    supa.rpc("admin_live").then(({ error }) => { if (!error) el("liveTab").classList.remove("hidden"); });      // only once the database has it (20261223a)
  }

  renderFeatures(effectiveEntitlement.tiers || {});
  renderThemeSwatches(allowedThemes.length ? allowedThemes : [DEFAULT_THEME], normalizedTheme);
  loadOwnReview(uid);
  if (desktopCallback && !hasLegalAcceptance) {
    showMsg("dashMsg", "Agree to the Terms above to finish signing in to the app.", "warn");
  }
}

// Server RPCs bind identity, document version and timestamp. Agreeing happens
// once: the sign-up box (its version kept in the account's metadata) is
// recorded through the same RPC at the first signed-in visit; only a new
// version of the documents asks again, with one box. The metadata alone is
// never treated as acceptance: only the server's ledger answer is.
async function acceptCurrentLegal() {
  const { data, error } = await supa.rpc("accept_current_legal", {
    p_version: LEGAL_RELEASE.version,
    p_terms_sha256: LEGAL_RELEASE.terms_sha256,
    p_privacy_sha256: LEGAL_RELEASE.privacy_sha256,
    p_accept_terms: true, p_ack_privacy: true,
  });
  return !error && data?.accepted === true && data.version === LEGAL_RELEASE.version &&
    data.terms_sha256 === LEGAL_RELEASE.terms_sha256 && data.privacy_sha256 === LEGAL_RELEASE.privacy_sha256 &&
    Number.isFinite(Date.parse(data.accepted_at));
}

async function refreshLegalState(expectedUserId) {
  el("legalTerms").checked = false;
  el("legalConfirmBtn").disabled = true;
  el("legalControls").classList.remove("hidden");
  el("legalPanel").classList.remove("hidden");
  hideMsg("legalMsg");
  try {
    const { data: { user }, error: authError } = await supa.auth.getUser();
    if (authError || !user) throw new Error("Sign in again to continue.");
    if (expectedUserId && user.id !== expectedUserId) throw new Error("Your signed-in account changed. Reload this page.");
    const { data, error } = await supa.rpc("get_legal_acceptance_status");
    if (error || !data) throw new Error("Could not check the Terms right now. Try again in a moment.");
    if (data.version !== LEGAL_RELEASE.version || data.terms_sha256 !== LEGAL_RELEASE.terms_sha256 ||
        data.privacy_sha256 !== LEGAL_RELEASE.privacy_sha256) {
      throw new Error("This page is out of date. Reload it.");
    }
    if (data.accepted === true && Number.isFinite(Date.parse(data.accepted_at))) {
      el("legalPanel").classList.add("hidden");
      return true;
    }
    if (data.accepted !== false) throw new Error("Could not check the Terms right now.");
    if (user.user_metadata?.legal_agreed_version === LEGAL_RELEASE.version && await acceptCurrentLegal()) {
      el("legalPanel").classList.add("hidden");
      return true;
    }
    el("legalConfirmBtn").disabled = false;
    el("legalLede").textContent = data.version === user.user_metadata?.legal_agreed_version || !user.user_metadata?.legal_agreed_version
      ? "Please agree to the current Terms. You only do this once, or again if they change."
      : "The Terms or the Privacy Notice changed. Please have a look and agree to the new version.";
  } catch (error) {
    showMsg("legalMsg", error.message || "Could not check the Terms right now.", "error");
  }
  return false;
}

async function confirmCurrentLegal() {
  if (el("legalConfirmBtn").disabled) return;
  if (!el("legalTerms").checked) {
    showMsg("legalMsg", "Tick the box first.", "error");
    return;
  }
  setBusy(el("legalConfirmBtn"), true);
  let refreshed = false;
  try {
    const { data: { user }, error: authError } = await supa.auth.getUser();
    if (authError || !user) throw new Error("Sign in again to continue.");
    if (!await acceptCurrentLegal()) throw new Error("That didn't save. Try again; reload the page if it keeps failing.");
    await refreshSession();
    refreshed = true;
  } catch (error) {
    showMsg("legalMsg", error.message || "That didn't save.", "error");
  } finally {
    // Preserve the status refresh's fail-closed button state.
    if (!refreshed) el("legalConfirmBtn").disabled = false;
  }
}
el("legalConfirmBtn").onclick = confirmCurrentLegal;
el("legalRetryBtn").onclick = refreshSession;

const FREE_UNTIL = Date.parse("2027-01-01T00:00:00+02:00");
function renderFeatures(tier){
  const rows = [
    ["Cloud AI requests", tier.cloud_enabled],
    ["Overlay widgets", tier.widgets_enabled],
    ["Music bars, Spotify search and queue on Mochi", tier.music_player_enabled],
    ["Office Automation (Excel/CSV, folder tidy, screenshots)", tier.office_tools_enabled],
    ["Streamer tools extension (OBS control)", tier.streamer_tools_enabled],
  ];
  el("featuresList").innerHTML = rows.map(([name, on]) => `
    <div class="feature-row ${on ? "on" : "off"}">
      <span class="feature-mark">${on ? "&check;" : "&times;"}</span>
      <span class="feature-name">${name}</span>
    </div>`).join("");

  const noteText = rows.some(([, on]) => !on) && Date.now() < FREE_UNTIL ? "Until 31 December 2026 every feature is on for everyone, whatever the plan." : {
    all: "Every paid feature added later is included too, for good.",
    subscription: "Every paid feature added later is included too, while this plan is active.",
    none: "Paid features added later are not part of this plan.",
  }[tier.future_updates] || "";
  const note = el("futureUpdatesNote");
  if (noteText) { note.textContent = noteText; note.style.display = "block"; }
  else { note.style.display = "none"; }
}

// The page wears the theme picked for the app; before anything is picked it keeps the site's own violet.
function wearTheme(name, picked){
  const c = THEME_COLORS[name];
  for (const [key, value] of [["bg", c.bg], ["surface", c.surface], ["accent", c.accent]]) el("overviewThemeArt").style.setProperty("--dot-" + key, value);
  document.body.style.setProperty("--tint", picked ? c.accent : "");
}

function renderThemeSwatches(allowedThemes, preferred){
  el("themeSwatches").innerHTML = ALL_THEME_NAMES.map((name) => {
    const c = THEME_COLORS[name];
    const locked = !allowedThemes.includes(name);
    const active = !locked && name === preferred;
    return `
      <button type="button" class="theme-swatch ${active ? "active" : ""} ${locked ? "locked" : ""}"
              data-theme="${name}" aria-pressed="${active}" ${locked ? "disabled" : ""}
              style="--dot-bg:${c.bg}; --dot-surface:${c.surface}; --dot-accent:${c.accent};">
        <span class="theme-swatch-dot"></span>
        <span class="theme-swatch-label">${name.split(" / ")[1]}<small>${name.split(" / ")[0]}</small></span>
        ${locked ? '<span class="theme-swatch-lock">Locked</span>' : ""}
      </button>`;
  }).join("");

  document.querySelectorAll(".theme-swatch:not(.locked)").forEach((btn) => {
    btn.onclick = async () => {
      hideMsg("themeMsg");
      const theme = btn.dataset.theme;
      const { data: { session } } = await supa.auth.getSession();
      if (!session?.user) { showMsg("themeMsg", "Your session expired. Log in again.", "error"); return; }
      const { error } = await supa.from("profiles").update({ preferred_theme: theme }).eq("id", session.user.id);
      if (error) {
        showMsg("themeMsg", error.message, "error");
        return;
      }
      document.querySelectorAll(".theme-swatch").forEach((b) => { b.classList.toggle("active", b === btn); b.setAttribute("aria-pressed", String(b === btn)); });
      el("overviewTheme").textContent = theme.split(" / ")[1];
      wearTheme(theme, true);
      showMsg("themeMsg", "Saved.", "ok");
    };
  });
}

async function exportAccountData(){
  hideMsg("dataMsg");
  setBusy(el("exportDataBtn"), true, "Preparing...");
  try {
    const { data: { user }, error: userError } = await supa.auth.getUser();
    if (userError || !user) {
      showMsg("dataMsg", "Could not verify your account. Log in again or retry.", "error");
      return;
    }
    const uid = user.id;
    const [profileResult, entitlementResult, reviewResult, legalResult] = await Promise.all([
      supa.from("profiles").select("id,account_name,created_at,preferred_theme").eq("id", uid).maybeSingle(),
      supa.from("entitlements").select("id,account_name,tier_id,tier_source,tier_expires_at,stripe_customer_id,stripe_subscription_id,stripe_subscription_status,preferred_theme,lifetime_number,updated_at").eq("id", uid).maybeSingle(),
      supa.from("reviews").select("id,account_name,rating,body,created_at,updated_at").eq("id", uid).maybeSingle(),
      supa.from("legal_acceptances").select("user_id,version,terms_sha256,privacy_sha256,accepted_at,source").eq("user_id", uid),
    ]);
    if ([profileResult, entitlementResult, reviewResult, legalResult].some(result => result.error)
        || !profileResult.data || !entitlementResult.data
        || [profileResult.data, entitlementResult.data, reviewResult.data].some(row => row && row.id !== uid)
        || !Array.isArray(legalResult.data) || legalResult.data.some(row => row.user_id !== uid)) {
      throw new Error("Account data could not be fully loaded");
    }
    // Select account fields explicitly; never serialize the SDK session/user
    // object wholesale, which can carry authentication/provider tokens.
    const payload = {
      schema_version: 2, scope: "basic_account", exported_at: new Date().toISOString(),
      account: {
        id: uid, email: user.email || null, phone: user.phone || null,
        created_at: user.created_at || null, updated_at: user.updated_at || null,
        last_sign_in_at: user.last_sign_in_at || null,
        email_confirmed_at: user.email_confirmed_at || null,
        phone_confirmed_at: user.phone_confirmed_at || null,
        is_anonymous: user.is_anonymous === true, user_metadata: user.user_metadata || {},
      },
      profile: profileResult.data, entitlement: entitlementResult.data, review: reviewResult.data || null,
      legal_acceptances: legalResult.data,
      note: "Basic export of your profile, entitlement, review and selected authentication fields, including user-provided metadata. It does not include payment-provider records, server logs, authentication/session tokens or desktop data. Payment-card data is handled by Paysera LT, UAB and is not stored by this website.",
    };
    const blob = new Blob([JSON.stringify(payload,null,2)],{type:"application/json"});
    const url = URL.createObjectURL(blob); const a=document.createElement("a"); a.href=url; a.download="jyson-account-data.json"; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    showMsg("dataMsg","Export created locally in your browser.","ok");
  } catch (_) { showMsg("dataMsg","Could not create the export. Try again.","error"); }
  finally { setBusy(el("exportDataBtn"),false,"Download my data"); }
}
async function deleteOwnReview(){
  hideMsg("dataMsg");
  if (!window.confirm("Delete your public review? This does not delete your account.")) return;
  const { data: { session } } = await supa.auth.getSession();
  if (!session?.user) { showMsg("dataMsg","Your session expired. Log in again.","error"); return; }
  setBusy(el("deleteReviewBtn"),true,"Deleting...");
  const { error } = await supa.from("reviews").delete().eq("id",session.user.id);
  setBusy(el("deleteReviewBtn"),false,"Delete my review");
  if (error) { showMsg("dataMsg","Could not delete the review: "+error.message,"error"); return; }
  selectedRating=0; paintStars(0); el("reviewBody").value=""; showMsg("dataMsg","Your public review was deleted.","ok");
}
el("exportDataBtn").onclick=exportAccountData;
el("deleteReviewBtn").onclick=deleteOwnReview;
// The whole account, for good (supabase function delete-account, 14 Nov 2026): asked twice; payment records the law
// requires stay in the tax journal without the account.
async function deleteOwnAccount(){
  hideMsg("dataMsg");
  if (!window.confirm("Delete your Jyson account for good? Your profile, plan, review and sign-in go. A Lifetime purchase is not refunded by deleting. This can't be undone.")) return;
  const typed = window.prompt('Type DELETE MY ACCOUNT to delete it for good:') || "";
  if (typed.trim().toUpperCase() !== "DELETE MY ACCOUNT") { showMsg("dataMsg","Account not deleted.","ok"); return; }
  setBusy(el("deleteAccountBtn"),true,"Deleting...");
  const { error } = await supa.functions.invoke("delete-account", { body: { confirm: "DELETE MY ACCOUNT" } });
  setBusy(el("deleteAccountBtn"),false,"Delete my account");
  if (error) {
    let message = "Could not delete the account right now - nothing was deleted. Try again later.";
    try { message = (await error.context.json()).error || message; } catch {}
    showMsg("dataMsg", message, "error");
    return;
  }
  await doLogout();
}
el("deleteAccountBtn").onclick=deleteOwnAccount;

refreshSession();

// ---- Back from Paysera: re-check this account's open order at Paysera (paysera-reconcile) until Lifetime shows, so a
// slow or lost callback never leaves a buyer waiting (10 Dec 2026).
async function confirmPayment(tierBefore) {
  if (tierBefore === "lifetime") { showMsg("dashMsg", "Payment received - Lifetime is active. Thank you!", "ok"); return; }
  showMsg("dashMsg", "Payment received by Paysera - turning on Lifetime...", "ok");
  for (const wait of [0, 4000, 10000, 20000]) {
    await new Promise((r) => setTimeout(r, wait));
    const { data } = await supa.functions.invoke("paysera-reconcile", { body: {} });
    if (data?.tier_id === "lifetime") {
      showMsg("dashMsg", `Lifetime is active${data.lifetime_number ? ` - you are #${data.lifetime_number}` : ""}. Thank you! In Jyson: Settings > Account > Refresh plan.`, "ok");
      await refreshSession();
      return;
    }
  }
  showMsg("dashMsg", "Paysera has not confirmed the payment yet. Lifetime turns on by itself once it does - or write to Jysonsupport@gmail.com with your payment date.", "warn");
}

// ---- The owner's sales audit (admins only; public.admin_sales_audit refuses everyone else) ----
let adminChecked = null;
async function isAdmin() {
  if (adminChecked === null) {
    const { data, error } = await supa.rpc("admin_is");
    adminChecked = !error && data === true;
  }
  return adminChecked;
}

function h(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v; else if (k === "style") node.style.cssText = v; else node.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined) node.append(kid instanceof Node ? kid : String(kid));
  return node;
}
const eur = (v) => `€${Number(v || 0).toFixed(2)}`;
const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

function bars(rows, label, value, fmt = String, sum = true) {
  const max = Math.max(1, ...rows.map((r) => Number(r[value]) || 0));
  const total = rows.reduce((t, r) => t + (Number(r[value]) || 0), 0);
  if (!rows.length) return h("p", { class: "panel-lede" }, "Nothing yet.");
  return h("div", { class: "audit-bars" },
    rows.map((r) => h("div", { class: "audit-bar" },
      h("span", { class: "audit-bar-label" }, r[label]),
      h("span", { class: "audit-bar-track" }, h("span", { class: "audit-bar-fill", style: `width:${(100 * (Number(r[value]) || 0) / max).toFixed(1)}%` })),
      h("span", { class: "audit-bar-value" }, fmt(r[value])))),
    sum ? h("div", { class: "audit-bar audit-bar-total" }, h("span", { class: "audit-bar-label" }, "Total"), h("span"), h("span", { class: "audit-bar-value" }, fmt(total))) : null);
}

function table(cols, rows) {
  if (!rows.length) return h("p", { class: "panel-lede" }, "Nothing yet.");
  return h("div", { class: "audit-table-wrap" }, h("table", { class: "audit-table" },
    h("thead", {}, h("tr", {}, cols.map(([title]) => h("th", {}, title)))),
    h("tbody", {}, rows.map((r) => h("tr", {}, cols.map(([, get]) => h("td", {}, get(r))))))));
}

const CHECKS = [
  ["stuck_pending", "Orders open at Paysera for over 20 minutes", "Press Re-check payments; if it stays, look at the order in Paysera."],
  ["paysera_not_reached", "Checkouts where Paysera could not be reached (7 days)", "Paysera was down or rejected the request; the buyer saw an error and paid nothing."],
  ["paid_without_journal", "Paid orders missing from the income journal", "Should always be 0 - tell Claude."],
  ["lifetime_without_order", "Lifetime accounts with no paid order", "Should always be 0 - tell Claude."],
  ["bad_signatures_7d", "Paysera messages with a wrong signature (7 days)", "Harmless (orders are checked at Paysera anyway), but tell Claude if it grows."],
  ["errors_7d", "Payment errors (7 days)", "See the payment events below."],
];

let auditYear = null, auditData = null;
async function loadAudit() {
  const box = el("auditBody");
  box.replaceChildren(h("p", { class: "panel-lede" }, "Loading..."));
  const { data, error } = await supa.rpc("admin_sales_audit", { p_year: auditYear });
  if (error || !data) { box.replaceChildren(h("p", { class: "panel-lede" }, "Could not load the audit: " + (error?.message || "no answer"))); return; }
  auditData = data;
  const c = data.checks || {}, slots = data.slots || {}, inc = data.income || {}, ord = data.orders || {}, dl = data.downloads || {};
  const problems = CHECKS.filter(([k]) => Number(c[k]) > 0).length;
  const price = data.price || {};
  box.replaceChildren(
    h("div", { class: "summary-grid" },
      h("div", { class: "summary-card" }, h("div", { class: "summary-label" }, "Lifetime sold"), h("div", { class: "summary-value" }, `${slots.claimed ?? 0} / ${slots.cap ?? 50}`), h("div", { class: "summary-note" }, `${slots.remaining ?? 0} numbered spots left`)),
      h("div", { class: "summary-card" }, h("div", { class: "summary-label" }, `Income ${inc.year}`), h("div", { class: "summary-value" }, eur(inc.year_eur)), h("div", { class: "summary-note" }, `${inc.year_count} payments · all time ${eur(inc.all_eur)}`)),
      h("div", { class: "summary-card" }, h("div", { class: "summary-label" }, "Price now"), h("div", { class: "summary-value" }, eur((price.cents || 0) / 100)), h("div", { class: "summary-note" }, data.checkout_open === true && price.open ? (price.numbered ? "on sale, with a #number" : "on sale, no number") : "not on sale")),
      h("div", { class: "summary-card" }, h("div", { class: "summary-label" }, "Health"), h("div", { class: "summary-value " + (problems ? "audit-bad" : "audit-good") }, problems ? `${problems} to look at` : "All good"), h("div", { class: "summary-note" }, `checked ${when(data.generated_at)}`))),
    h("div", { class: "panel" }, h("h2", {}, "Health checks"),
      h("ul", { class: "audit-checks" }, CHECKS.map(([k, title, help]) => h("li", { class: Number(c[k]) > 0 ? "audit-bad" : "audit-good" },
        h("span", { class: "audit-dot", "aria-hidden": "true" }), h("strong", {}, `${title}: ${c[k] ?? 0}`), Number(c[k]) > 0 ? h("span", { class: "audit-help" }, help) : null))),
      h("div", { class: "plan-actions" }, h("button", { class: "btn btn-secondary", id: "auditRecheck", type: "button" }, "Re-check payments at Paysera"),
        h("button", { class: "btn btn-quiet", id: "auditRefresh", type: "button" }, "Refresh")),
      h("div", { class: "msg", id: "auditMsg", role: "status", "aria-live": "polite" })),
    h("div", { class: "panel" }, h("h2", {}, `Income ${inc.year} by month (the income journal for VMI)`),
      bars(inc.months || [], "month", "eur", eur),
      h("div", { class: "plan-actions" },
        h("button", { class: "btn btn-secondary", id: "auditCsv", type: "button" }, `Download ${inc.year} income journal (CSV)`),
        h("button", { class: "btn btn-quiet", id: "auditPrevYear", type: "button" }, `Show ${inc.year - 1}`),
        auditYear ? h("button", { class: "btn btn-quiet", id: "auditThisYear", type: "button" }, "Back to this year") : null)),
    h("div", { class: "panel" }, h("h2", {}, "Orders (latest 30)"),
      h("p", { class: "panel-lede" }, Object.entries(ord.counts || {}).map(([k, n]) => `${k}: ${n}`).join(" · ") + (ord.test_paid ? ` · test payments: ${ord.test_paid}` : "") || "No orders yet."),
      table([["Started", (o) => when(o.created_at)], ["Status", (o) => o.status + (o.is_test ? " (test)" : "")], ["Price", (o) => eur(o.amount_cents / 100)],
             ["#", (o) => o.lifetime_number ? `#${o.lifetime_number}` : (o.numbered && o.status === "paid" ? "none left" : "")], ["Buyer", (o) => o.customer_email || ""],
             ["Paid", (o) => when(o.paid_at)], ["Terms", (o) => o.legal_version]], ord.recent || [])),
    h("div", { class: "panel" }, h("h2", {}, "Payment events (latest 30)"),
      table([["When", (e) => when(e.created_at)], ["What", (e) => e.kind], ["Paysera order", (e) => (e.paysera_order_id || "").slice(0, 8)],
             ["Details", (e) => JSON.stringify(e.detail || {}).slice(0, 140)]], data.events || [])),
    h("div", { class: "panel" }, h("h2", {}, `Downloads - last 30 days: ${dl.last_30d ?? 0} (all time ${dl.total ?? 0})`),
      h("p", { class: "panel-lede" }, "Where they came from (the ?src= word of the link, e.g. get-jyson.netlify.app/?src=tiktok):"),
      bars(dl.sources_30d || [], "source", "count"),
      h("p", { class: "panel-lede", style: "margin-top:14px" }, "Platform:"),
      bars(dl.platforms_30d || [], "platform", "count")));
  el("auditRefresh").onclick = loadAudit;
  el("auditPrevYear").onclick = () => { auditYear = (inc.year || new Date().getFullYear()) - 1; loadAudit(); };
  if (el("auditThisYear")) el("auditThisYear").onclick = () => { auditYear = null; loadAudit(); };
  el("auditCsv").onclick = () => downloadJournal(inc);
  el("auditRecheck").onclick = async () => {
    setBusy(el("auditRecheck"), true, "Checking...");
    const { data: r, error: e } = await supa.functions.invoke("paysera-reconcile", { body: {} });
    if (e) { showMsg("auditMsg", "Re-check failed: " + e.message, "error"); setBusy(el("auditRecheck"), false, "Re-check payments at Paysera"); return; }
    await loadAudit();
    showMsg("auditMsg", `Paysera login: ${r.paysera_login} · checked ${r.checked} open orders: ${r.paid} paid, ${r.canceled} canceled, ${r.still_open} still open, ${r.errors} errors` + (r.marked_failed ? ` · ${r.marked_failed} dead checkouts closed` : ""), r.errors || r.paysera_login !== "ok" ? "error" : "ok");
  };
}

function downloadJournal(inc) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["Date", "Order", "Paysera payment", "Buyer e-mail", "Description", "Amount", "Currency"].map(cell).join(",")]
    .concat((inc.journal || []).map((r) => [r.date, r.order, r.paysera, r.email, r.description, Number(r.eur).toFixed(2), r.currency].map(cell).join(",")));
  lines.push(["", "", "", "", "Total", Number(inc.year_eur || 0).toFixed(2), "EUR"].map(cell).join(","));
  const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const a = h("a", { href: url, download: `jyson-income-journal-${inc.year}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Live: how many Jysons run now, and the downloads (admins only; owner, 23 Dec). Only sums, nobody is recognised. ----
let liveTimer = 0;
async function loadLive() {
  const box = el("liveBody");
  if (!box.childNodes.length) box.append(h("p", { class: "panel-lede" }, "Loading..."));
  const { data, error } = await supa.rpc("admin_live");
  if (error || !data) { box.replaceChildren(h("p", { class: "panel-lede" }, "Could not load: " + (error?.message || "no answer"))); return; }
  const days = data.days || [], today = days[0] || {}, week = days.slice(0, 7);
  const sum = (rows, key) => rows.reduce((t, r) => t + (Number(r[key]) || 0), 0);
  const card = (label, value, note) => h("div", { class: "summary-card" }, h("div", { class: "summary-label" }, label), h("div", { class: "summary-value" }, value), h("div", { class: "summary-note" }, note));
  const day = (d) => new Date(d + "T12:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const hours = (data.hours || []).map((r) => ({ ...r, at: new Date(r.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) })).reverse();
  box.replaceChildren(
    h("div", { class: "summary-grid" },
      card("PCs running now", `~${data.now ?? 0}`, `most today: ${today.most ?? 0} at once · ${when(data.generated_at)}`),
      card("Downloads today", today.downloads ?? 0, `7 days: ${sum(week, "downloads")} · all time: ${data.downloads}`),
      card("Last download", when(data.last_download), "refreshes every minute"),
      card("Accounts", data.accounts, `new in 7 days: ${sum(week, "accounts")}`)),
    h("div", { class: "panel" }, h("h2", {}, "PCs running, last 24 hours"),
      h("p", { class: "panel-lede" }, "An estimate: each running Jyson asks the server every 2 minutes, and only the number of questions is counted. Your own PC is in it."),
      bars(hours, "at", "pcs", String, false)),
    h("div", { class: "panel" }, h("h2", {}, "Last 14 days"),
      table([["Day", (r) => day(r.day)], ["Most PCs at once", (r) => r.most], ["Hours used, all PCs", (r) => r.pc_hours],
             ["Downloads", (r) => r.downloads], ["New accounts", (r) => r.accounts]], days)),
    h("div", { class: "panel" }, h("h2", {}, "Downloads by version, 30 days"), bars(data.versions || [], "version", "count")),
    h("div", { class: "panel" }, h("h2", {}, "Where they came from, 30 days"),
      h("p", { class: "panel-lede" }, "Links with a word at the end are counted apart: get-jyson.netlify.app/?src=tiktok, ?src=youtube, ?src=discord."),
      bars(data.sources || [], "source", "count")));
}
document.querySelector('.dash-nav-item[data-section="live"]')?.addEventListener("click", () => {
  loadLive();
  clearInterval(liveTimer);
  liveTimer = setInterval(() => { if (!document.hidden && el("section-live").classList.contains("active")) loadLive(); }, 60000);
});

document.querySelector('.dash-nav-item[data-section="audit"]')?.addEventListener("click", () => loadAudit());

} catch (fatalError) {
  const banner = document.createElement("div");
  banner.style.cssText = "position:fixed;top:0;left:0;right:0;background:#3a1414;" +
    "color:#ffb0a0;padding:14px 20px;font-family:sans-serif;font-size:14px;" +
    "z-index:9999;border-bottom:2px solid #ff8a80;";
  banner.textContent = "This page failed to start: " + fatalError.message +
    ". Reload the page; if it continues, use the project support link.";
  document.body.prepend(banner);
  console.error("Jyson account.html fatal init error:", fatalError);
}
