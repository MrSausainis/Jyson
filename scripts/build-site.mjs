import { copyFileSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "dist");

// Only these reviewed public assets may reach Netlify's CDN. New pages/assets
// require an explicit addition; backend source and documentation are excluded.
const publicFiles = [
  "index.html", "account.html", "donate.html", "404.html", "support.html",
  "privacy.html", "terms.html", "refunds.html", "cookies.html",
  "terms-2026-10-24.1.html", "privacy-2026-10-24.1.html",
  "terms-2026-11-07.1.html", "privacy-2026-11-07.1.html",
  "terms-2026-11-14.1.html", "privacy-2026-11-14.1.html",
  "terms-2026-11-20.1.html", "privacy-2026-11-20.1.html",
  "terms-2026-12-08.1.html", "privacy-2026-12-08.1.html",
  "terms-2026-12-10.1.html", "privacy-2026-12-10.1.html",
  "security.html", "accessibility.html",
  "site.css", "site.js", "live.css", "live.js", "account.js", "track.js", "favicon.svg", "logo.svg",
  "vendor/supabase-2.117.2.min.js",
  "img/app-chat.png", "img/app-activity.png", "img/app-activity-phone.webp", "img/app-files.png", "img/app-notes.png",
  "img/mochi.mp4", "img/mochi-poster.webp",
  "robots.txt", "sitemap.xml", "extensions_manifest.json",
  "_headers", ".well-known/security.txt",
];

// Validate before clearing the previous output; never follow source symlinks.
for (const relative of publicFiles) {
  const source = join(root, relative);
  if (!lstatSync(source).isFile()) throw new Error(`Public asset must be a regular file: ${relative}`);
  let parent = dirname(source);
  while (parent !== root.replace(/[\\/]$/, "")) {
    if (!lstatSync(parent).isDirectory()) throw new Error(`Public asset directory must be real: ${relative}`);
    parent = dirname(parent);
  }
}

rmSync(output, { recursive: true, force: true });
for (const relative of publicFiles) {
  const destination = join(output, relative);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(join(root, relative), destination);
}
console.log(`Built ${publicFiles.length} public website files in dist/`);

