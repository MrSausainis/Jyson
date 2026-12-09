const SUPABASE_URL = "https://upiadnvxzpheglvqszvp.supabase.co";
const SUPABASE_KEY = "sb_publishable_iS9do7OPQuY-zEeAFfSrWQ_zA_IAObI";

document.querySelectorAll('a[href*="Jyson-AI-Setup.exe"]').forEach((btn) => {
  btn.addEventListener("click", () => {
    fetch(`${SUPABASE_URL}/rest/v1/rpc/log_download`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_KEY
      },
      body: JSON.stringify({ p_version: "1.2.0" })
    }).catch(() => {});
  });
});