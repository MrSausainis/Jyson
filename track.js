const SUPABASE_URL = "https://upiadmvxzphegivqszvp.supabase.co";
const SUPABASE_KEY = "sb_publishable_iS9do7OPQuY-zEeAFfSrWQ_zA_IAObI";

// Where visitors come from (?src=tiktok, ?src=yt ...), read from this page's link and sent only with a Download click.
// Nothing is stored in the browser (no cookies, no localStorage - that would need consent under ePrivacy art. 5(3)).
const SRC = (() => {
  const src = new URLSearchParams(window.location.search).get("src") || "";
  return /^[a-zA-Z0-9_.-]{1,40}$/.test(src) ? src.toLowerCase() : null;
})();

function platform() {
  const p = (navigator.userAgentData?.platform || navigator.platform || "").toLowerCase();
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return "android";
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (p.includes("win")) return "windows";
  if (p.includes("mac")) return "mac";
  if (p.includes("linux")) return "linux";
  return "other";
}

document.querySelectorAll('a[href*="Jyson-AI-Setup.exe"]').forEach((btn) => {
  btn.addEventListener("click", () => {
    fetch(`${SUPABASE_URL}/rest/v1/rpc/log_download`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_KEY
      },
      body: JSON.stringify({ p_version: "1.2.0", p_source: SRC, p_platform: platform() })
    }).catch(() => {});
  });
});
