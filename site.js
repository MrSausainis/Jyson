const REVIEWS_URL = "https://upiadmvxzphegivqszvp.supabase.co/rest/v1/reviews?select=rating,body,account_name&order=created_at.desc&limit=6";
const SUPABASE_ANON_KEY = "sb_publishable_iS9do7OPQuY-zEeAFfSrWQ_zA_IAObI";

const SHOTS = {
  chat: ["A chat with Jyson planning a 250 euro weekend in Riga.", "Ask anything. Answers are formatted, and you can copy, rename, export or delete a chat."],
  activity: ["The Activity page with recent commands.", "Commands you gave by voice or typing, with what happened. Run one again with one click."],
  files: ["The Files page with photos and documents.", "Photos, videos, clips and documents in one place. Search, filter and open them."],
  notes: ["The Notes page with a pinned note, open notes and a finished one.", "Notes you or Jyson saved. Pin, tick off, copy or delete them."],
};
document.querySelectorAll(".tour-tab").forEach((tab) => tab.addEventListener("click", () => {
  document.querySelectorAll(".tour-tab").forEach((t) => {
    t.classList.toggle("active", t === tab);
    t.setAttribute("aria-selected", String(t === tab));
  });
  const [alt, cap] = SHOTS[tab.dataset.shot];
  const img = document.getElementById("tourImg");
  img.src = `img/app-${tab.dataset.shot}.png`;
  document.getElementById("tourLink").href = img.src;
  img.alt = alt;
  document.getElementById("tourCap").textContent = cap;
}));

fetch(REVIEWS_URL, { headers: { apikey: SUPABASE_ANON_KEY } })
  .then((r) => r.ok ? r.json() : [])
  .then((reviews) => {
    const grid = document.getElementById("reviewsGrid");
    if (!reviews?.length) {
      grid.innerHTML = '<p class="reviews-empty">No reviews yet. Signed-in users can leave one from the Account page.</p>';
      return;
    }
    grid.innerHTML = reviews.map((r) => {
      const stars = Math.max(0, Math.min(5, Math.round(Number(r.rating) || 0)));
      return `
      <article class="review-card">
        <div class="review-stars" aria-label="${stars} of 5 stars">${"★".repeat(stars)}${"☆".repeat(5 - stars)}</div>
        <div class="review-body">${escapeHtml(r.body)}</div>
        <div class="review-author">${escapeHtml(r.account_name)}</div>
      </article>`;
    }).join("");
  })
  .catch(() => {
    document.getElementById("reviewsGrid").innerHTML = '<p class="reviews-empty">Reviews are unavailable right now.</p>';
  });

// ---- plans and the membership, from the owner's admin panel (app_config 'prices' is public; public.offer_status gives
// only counts). If they can't be read the page keeps the numbers written in it.
const SUPABASE = "https://upiadmvxzphegivqszvp.supabase.co";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "")); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ""; };
const money = (v) => (typeof v === "number" && v > 0) ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : null;
// Why the plans are hidden (admin panel: Prices and trials > Reason while hidden); "hidden" leaves out the section.
const HOLD = {
  launch: ["Plans open soon.", "The prices go up here at launch. Until then: Jyson on Free, or every feature with a free trial."],
  prices: ["New prices are being set.", "Check back in a few days. Free and the free trial work as usual."],
  maintenance: ["Payments are under maintenance.", "Nothing can be bought for a little while. Free and the free trial work as usual."],
};
Promise.all([
  fetch(`${SUPABASE}/rest/v1/app_config?select=value&key=eq.prices`, { headers: { apikey: SUPABASE_ANON_KEY } }).then((r) => r.ok ? r.json() : []),
  fetch(`${SUPABASE}/rest/v1/rpc/offer_status`, { method: "POST", headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: "{}" })
    .then((r) => r.ok ? r.json() : {}).catch(() => ({})),
]).then(([rows, offer]) => {
  const p = (rows && rows[0] && rows[0].value) || null;
  if (!p) return;
  document.querySelectorAll("[data-currency]").forEach((e) => { e.textContent = String(p.currency || "EUR").slice(0, 3); });
  document.querySelectorAll("[data-price]").forEach((e) => {
    const v = money(p[e.dataset.price]);
    if (v) e.textContent = v; else e.closest(".plan")?.remove();
  });
  // Lifetime (owner, 10 Dec): EUR 17 with a #1-#50 number for the first 50, then EUR 25 - the database says which.
  const life = (offer && offer.lifetime) || {};
  const plan = document.getElementById("lifetimePlan");
  if (plan) {
    const now = money(Number(life.current_price)) || money(p.lifetime);
    const after = money(Number(life.after_price));
    const early = typeof life.left === "number" && life.left > 0;
    if (now) {
      plan.querySelector("[data-price=lifetime]").textContent = now;
      document.getElementById("lifetimeBuy").textContent = `Get Lifetime — €${now}`;
    }
    document.getElementById("lifetimeTerms").textContent = early
      ? `First ${life.limit} users (#1–#${life.limit} badge)${after ? ` · €${after} after` : ""}. All Pro features + future updates. Pay once.`
      : `One-time payment · Early #1–#${life.limit || 50} spots claimed. All Pro features + future updates.`;
    if (typeof life.left === "number" && life.limit > 0) {
      document.getElementById("lifetimeBar").style.width = `${Math.min(100, 100 * life.taken / life.limit)}%`;
      document.getElementById("lifetimeLeft").textContent = life.open === false ? "This offer has ended." : `${life.left} / ${life.limit} spots left`;
    } else if (life.open === false) {
      document.getElementById("lifetimeLeft").textContent = "This offer has ended.";
    }
    plan.querySelector(".plan-perk").hidden = !early;
    plan.querySelector(".plan-badge").hidden = !early;
    plan.classList.toggle("plan-soldout", life.open === false);
  }

  // while nothing can be bought: "Notify me", with how many Lifetime spots there really are (from the database)
  const founders = document.getElementById("foundersLine");
  document.getElementById("notify").hidden = p.checkout_open === true;
  if (life.open === false || !(life.limit > 0)) founders.textContent = "One e-mail, on the day they open.";
  else if (typeof life.left === "number") founders.textContent =
    `The first ${life.limit} people get Lifetime with a #1–#${life.limit} badge: pay once, keep every feature. ${life.left} / ${life.limit} spots left.`;

  // the plans themselves, or why they are not here yet
  const show = p.show_plans === true;
  const hold = HOLD[p.plans_reason] || (p.plans_reason === "hidden" ? null : HOLD.launch);
  document.getElementById("plansGrid").hidden = !show;
  document.getElementById("plansHold").hidden = show || !hold;
  if (!show && hold) {
    document.getElementById("plansHoldTitle").textContent = hold[0];
    document.getElementById("plansHoldText").textContent = hold[1];
  }
  if (!show && !hold) {
    document.getElementById("pricing")?.remove();
    document.querySelector('a[href="#pricing"]')?.remove();
  }

  // Free, the trial and the release membership, as the admin panel has them now
  const today = new Date().toISOString().slice(0, 10);
  const release = p.release_until && p.release_until >= today ? p.release_until : "";
  const days = Number(p.trial_on_signup && p.early_access ? p.trial_days_early_access : p.trial_days) || 0;
  const trialOpen = p.trial_open !== false && days > 0;
  const gap = Number(p.trial_gap_days) || 0;
  const fact = document.getElementById("membershipFact");
  const line = document.getElementById("trialLine");
  if (release) {
    if (fact) fact.innerHTML = `<strong>Free until ${longDate(release)}.</strong> Every feature, no card. Nothing is charged afterwards.`;
    if (line) line.textContent = "After New Year the basics stay free: chat, voice, music on Mochi and the taskbar. The extras come with a plan.";
  } else if (trialOpen && p.trial_on_signup) {
    if (fact) fact.innerHTML = `<strong>Free trial.</strong> Every new account gets every feature for ${days} days. No card, nothing to pay, and it ends by itself.`;
    if (line) line.textContent = `${days}-day free trial for every new account. No card needed.`;
  } else if (trialOpen) {
    if (fact) fact.innerHTML = `<strong>Free trial.</strong> Every feature for ${days} days, started from your account page when you want. No card, nothing to pay, and it ends by itself.`;
    if (line) line.textContent = `Start on Free, or take a free ${days}-day trial from your account page - every feature, no card, and it ends by itself.`
      + (gap ? ` One trial per account every ${gap} days.` : "");
  } else {
    if (fact) fact.innerHTML = "<strong>Free to start.</strong> Jyson works on Free, no card needed.";
    if (line) line.textContent = "";
  }
  if (!release) document.querySelectorAll("[data-free]").forEach((e) => { e.textContent = e.dataset.free; });   // after New Year
  const note = document.getElementById("pricingNote");
  if (note) note.textContent = show && p.checkout_open ? (release ? `Everything is free until ${longDate(release)}, with or without an account. ` : "") + "Lifetime is one payment, bought on your account page; Monthly and Yearly come after New Year."
    : release ? `Everything is free until ${longDate(release)}, with or without an account.` + (show ? " These are the planned prices after that. Nothing can be bought yet." : "")
    : show ? "These are the planned prices. Paid plans aren't on sale yet while we finish the paperwork - until then the free trial gives you every paid feature."
    : trialOpen ? "Paid plans aren't on sale yet - we're finishing the paperwork to sell them. Until prices are announced, the free trial gives you everything the paid version has: every feature, no card, and it ends by itself."
    : "Paid plans aren't on sale yet - we're finishing the paperwork to sell them. Until then Jyson works on Free.";
}).catch(() => { /* the written texts stay */ });

// The film at the top: it can be paused. A download opens the three steps of Windows' first-launch warning.
document.getElementById("heroFilmPause").addEventListener("click", (event) => {
  const film = document.getElementById("heroFilm");
  film.paused ? film.play() : film.pause();
  event.target.textContent = film.paused ? "Play" : "Pause";
  event.target.setAttribute("aria-pressed", String(film.paused));
});
document.querySelectorAll("a.dl").forEach((link) => link.addEventListener("click", () => {
  document.getElementById("firstLaunch").open = true;
}));

// The Discord server window, only after a click (it is Discord's page and sets Discord's cookies).
document.getElementById("discordLoad")?.addEventListener("click", () => {
  const frame = document.createElement("iframe");
  frame.src = "https://discord.com/widget?id=1569725304253972499&theme=dark";
  frame.title = "Jyson's Discord server";
  frame.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts");
  frame.setAttribute("loading", "lazy");
  const box = document.getElementById("discordBox");
  box.replaceChildren(frame);
});

// On a phone the download is a Windows installer it cannot run: the button sends this page on instead
// (the share sheet: e-mail, a chat, or "send to PC"), or copies the link where there is no share sheet.
document.querySelectorAll("[data-send-to-pc]").forEach((button) => button.addEventListener("click", async () => {
  const url = location.origin + "/";
  try {
    if (navigator.share) {
      await navigator.share({ title: "Jyson for Windows", text: "Download Jyson on my PC", url });
      return;
    }
    await navigator.clipboard.writeText(url);
    button.textContent = "Link copied - open it on your PC";
  } catch {
    /* closed the share sheet: nothing to do */
  }
}));

function escapeHtml(value){
  const div = document.createElement("div");
  div.textContent = value ?? "";
  return div.innerHTML;
}

(() => {
  const fill = document.getElementById("scrollFill");
  if (fill) {
    let ticking = false;
    const updateRail = () => {
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      const pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;
      fill.style.height = pct.toFixed(2) + "%";
      ticking = false;
    };
    window.addEventListener("scroll", () => {
      if (!ticking) {
        requestAnimationFrame(updateRail);
        ticking = true;
      }
    }, { passive: true });
    window.addEventListener("resize", updateRail, { passive: true });
    window.addEventListener("load", updateRail, { passive: true });
    updateRail();
  }

  const reveals = document.querySelectorAll(".reveal");
  if (reveals.length && "IntersectionObserver" in window) {
    document.documentElement.classList.add("has-reveal");
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in-view");
          observer.unobserve(entry.target);
        }
      }
    }, { threshold: 0.12 });
    reveals.forEach((el) => observer.observe(el));
  }
})();