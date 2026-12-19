// Phoenix dashboard: offline copy of the app itself (hand-written, no paid service).
//
// What it does: keeps the built app files (HTML, JS, CSS, fonts, icons) on the device so the
// dashboard opens without a connection. It never stores data.
//
// What it never does: cache the sheets or anything from Microsoft or Google. Those requests are
// left entirely to the browser (they are cross-origin, so this worker does not answer them), and
// the NEVER list below blocks them even if that rule ever changes.
//
// Registered only by production builds (see src/main.tsx). All paths are relative to the scope,
// so the app works from any sub-folder of a static host.

const CACHE = 'phoenix-shell-v1';
const NEVER = /(^|\.)docs\.google\.com$|(^|\.)googleusercontent\.com$|svc\.ms$|microsoftpersonalcontent\.com$|onedrive\.live\.com$|1drv\.ms$|sharepoint\.com$/i;

const scopeUrl = () => self.registration.scope;
const indexUrl = () => new URL('index.html', scopeUrl()).href;
const sameOrigin = (href) => new URL(href).origin === self.location.origin;
const noHash = (href) => { const u = new URL(href); u.hash = ''; return u.href; };

// Pull the file names the built page needs from index.html and its stylesheets (fonts are referenced from CSS).
function assetsFrom(text, base) {
  const out = new Set();
  for (const m of text.matchAll(/(?:src|href)="([^"#?]+)"/g)) out.add(new URL(m[1], base).href);
  return out;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const html = await (await fetch(indexUrl(), { cache: 'no-store' })).text();
    const wanted = new Set([scopeUrl(), indexUrl(), new URL('manifest.webmanifest', scopeUrl()).href, ...assetsFrom(html, indexUrl())]);
    for (const href of [...wanted]) {
      if (href.endsWith('.css')) {
        const css = await (await fetch(href, { cache: 'no-store' })).text();
        for (const m of css.matchAll(/url\(\s*["']?([^"')]+?)["']?\s*\)/g)) {
          if (!m[1].startsWith('data:')) wanted.add(new URL(m[1], href).href);
        }
      }
    }
    for (const href of wanted) {
      if (!sameOrigin(href) || NEVER.test(new URL(href).hostname)) continue;
      try {
        const res = await fetch(href, { cache: 'no-store' });
        if (res.ok) await cache.put(noHash(href), res);
      } catch { /* a missing optional file is not fatal */ }
    }
  })());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Only same-origin GET requests are answered here. Everything else (sheets, Microsoft, Google) goes straight to the network.
  if (req.method !== 'GET' || url.origin !== self.location.origin || NEVER.test(url.hostname)) return;
  event.respondWith(networkFirst(req));
});

// Online: always the newest file, and a copy is kept. Offline: the kept copy.
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  const key = req.mode === 'navigate' ? indexUrl() : noHash(req.url);
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => undefined);
    return res;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}
