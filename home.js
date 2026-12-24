// The front page: looks, films, pointers and the download steps.
const $ = (id) => document.getElementById(id);
const root = document.documentElement;

// ---- a look recolours the page: the wallpaper behind it, the accent and the big picture
const TINT = { obsidian: "#c6b3ff", nordic: "#9fdcff", alabaster: "#b9c5ff", overclock: "#ff9ecf", carbon: "#ffc288", lens: "#a9ecf5", paper: "#f7b19c", chroma: "#95f0ce" };
const layers = document.querySelectorAll("#backdrop i");
let layer = 0;
const paintBack = (name) => { layers[layer].style.backgroundImage = `url(img/site/bg-${name}.webp)`; };
paintBack("obsidian");
async function setLook(input) {
  const name = input.value, label = input.nextElementSibling.textContent, now = $("lookPic"), next = $("lookNext");
  root.dataset.look = name;
  document.body.style.setProperty("--tint-soft", TINT[name]);
  const picture = new Image(), wall = new Image();
  picture.src = `img/site/look-${name}.webp`; wall.src = `img/site/bg-${name}.webp`;
  await Promise.all([picture.decode(), wall.decode()]).catch(() => {});
  if (root.dataset.look !== name) return;                       // another one was picked while it loaded
  layer = 1 - layer; paintBack(name); layers.forEach((e, i) => e.classList.toggle("on", i === layer));
  const chip = input.parentElement.getBoundingClientRect(), box = now.getBoundingClientRect();
  next.classList.remove("go"); next.hidden = false; next.src = picture.src;
  next.style.setProperty("--x", `${((chip.x + chip.width / 2 - box.x) / box.width) * 100}%`);
  void next.offsetWidth; next.classList.add("go");
  now.alt = `The desktop in the ${label} look.`;
  setTimeout(() => { if (root.dataset.look === name) { now.src = picture.src; now.decode().catch(() => {}).then(() => { if (root.dataset.look === name) next.hidden = true; }); } }, 640);
}
document.querySelectorAll("input[name=look]").forEach((e) => { e.addEventListener("change", () => setLook(e)); });
const kept = document.querySelector("input[name=look]:checked");   // the browser may bring back an earlier pick
if (kept && kept.value !== "obsidian") setLook(kept);

// ---- films play only while they can be seen, and one button stops everything that moves
let still = false;
const seen = new Set();
const play = (v) => { if (!still && seen.has(v)) v.play().catch(() => {}); };
const films = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
  if (isIntersecting) { seen.add(target); play(target); } else { seen.delete(target); target.pause(); }
}), { threshold: 0.2 });
document.querySelectorAll("video.film").forEach((v) => films.observe(v));
$("heroFilmPause").addEventListener("click", (e) => {
  still = !still;
  e.target.textContent = still ? "Play motion" : "Pause motion";
  document.querySelectorAll("video.film").forEach((v) => (still ? v.pause() : play(v)));
});

// ---- Mochi's four films
const tabs = [...document.querySelectorAll("[data-film]")], shot = document.querySelector("#mochiShot video");
function showFilm(tab) {
  tabs.forEach((t) => { t.setAttribute("aria-selected", String(t === tab)); t.tabIndex = t === tab ? 0 : -1; });
  $("mochiShot").setAttribute("aria-labelledby", tab.id);
  shot.poster = `img/site/${tab.dataset.film}.webp`; shot.src = `img/site/${tab.dataset.film}.mp4`; play(shot);
}
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => showFilm(tab));
  tab.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault(); const to = tabs[(i + step + tabs.length) % tabs.length]; to.focus(); showFilm(to);
  });
});

// ---- pointers
const pointers = [...document.querySelectorAll("[data-cur]")];
const HOT = { aim: "20 20", ring: "20 20", foam: "11 1" };   // where it clicks; the arrows click at their tip
function wear(name) {
  root.classList.toggle("has-cur", !!name);
  if (name) root.style.setProperty("--cur", `url("${new URL(`img/site/cur-${name}-s.png`, location.href)}") ${HOT[name] || "3 3"}, auto`);
  pointers.forEach((p) => p.setAttribute("aria-pressed", String(p.dataset.cur === name)));
  $("curReset").hidden = !name;
}
pointers.forEach((p) => p.addEventListener("click", () => wear(p.getAttribute("aria-pressed") === "true" ? "" : p.dataset.cur)));
$("curReset").addEventListener("click", () => { wear(""); pointers[0].focus(); });

// ---- Download: the file starts to download as always, and this shows what to click when Windows stops it
const steps = $("steps"), demo = $("demo"), stepButtons = [...document.querySelectorAll("[data-step]")].filter((b) => b.tagName === "BUTTON");
let ticking = 0;
function aim() {                                                // the drawn hand goes to what has to be clicked, whatever the size
  const box = demo.getBoundingClientRect();
  [demo.querySelector(".demo-file span"), demo.querySelector("u"), demo.querySelector(".run")].forEach((e, i) => {
    let x = e.offsetWidth * 0.6, y = e.offsetHeight * 0.55;
    for (let p = e; p && p !== demo; p = p.offsetParent) { x += p.offsetLeft; y += p.offsetTop; }
    if (i === 0) { x -= demo.querySelector(".demo-file").offsetWidth / 2; y -= demo.querySelector(".demo-file").offsetHeight / 2; }
    demo.style.setProperty(`--h${i + 1}`, `${Math.min(x, box.width - 26)}px`); demo.style.setProperty(`--v${i + 1}`, `${y}px`);
  });
}
function step(n) { demo.dataset.step = n; stepButtons.forEach((b) => b.classList.toggle("on", b.dataset.step === String(n))); }
function openSteps(started) {
  $("stepsTitle").textContent = started ? "It's downloading. Windows will probably stop it first" : "Windows will probably stop it first";
  steps.querySelector(".steps-foot .btn").textContent = started ? "Download again" : "Download";
  if (!steps.open) steps.showModal();
  demo.style.backgroundImage = `linear-gradient(rgba(12,10,20,.45),rgba(12,10,20,.45)),url(img/site/bg-${root.dataset.look || "obsidian"}.webp)`;
  aim(); step(1); clearInterval(ticking);
  ticking = setInterval(() => { if (!still) step(demo.dataset.step % 3 + 1); }, 2600);
}
stepButtons.forEach((b) => b.addEventListener("click", () => { clearInterval(ticking); step(b.dataset.step); }));
steps.addEventListener("close", () => clearInterval(ticking));
steps.addEventListener("click", (e) => {                              // a click beside it, not on its own empty edge
  const b = steps.getBoundingClientRect();
  if (e.target === steps && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)) steps.close();
});
document.querySelectorAll("a.dl").forEach((a) => a.addEventListener("click", () => openSteps(true)));
document.querySelectorAll("[data-open-steps]").forEach((b) => b.addEventListener("click", () => openSteps(false)));
$("shaCopy").addEventListener("click", async (e) => {
  try { await navigator.clipboard.writeText($("sha").textContent); e.target.textContent = "Copied"; } catch { getSelection().selectAllChildren($("sha")); }
});
if (location.hash === "#steps") openSteps(false);                     // from the account page
