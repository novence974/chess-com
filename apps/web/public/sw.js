// Arab Chess service worker: plays offline after the first visit.
// Hashed build assets are cache-first; packs, engine and fonts are stale-while-revalidate;
// the page itself is network-first so updates arrive on the next launch.
// Caching is always best-effort: a cache failure must never fail the request itself.
// Owner/admin pages and any URL carrying an auth code or token are NEVER cached:
// /connect and /admin are gated server-side (or by the owner lock), and an OAuth
// return URL must not leave its code sitting in Cache Storage.
const CACHE = 'arab-chess-v12';
const SHELL = ['./', './index.html', './player.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

const cacheable = (req) => {
  try {
    const url = new URL(req.url);
    if (/\/(connect|admin)(\.html)?$/.test(url.pathname)) return false;
    if (/\/api\//.test(url.pathname)) return false;
    for (const k of ['code', 'token', 'access_token', 'refresh_token']) {
      if (url.searchParams.has(k)) return false;
    }
    return true;
  } catch { return false; }
};

const put = async (req, res) => {
  try {
    if (cacheable(req) && res && (res.ok || res.type === 'opaque') && !res.redirected) {
      await (await caches.open(CACHE)).put(req, res.clone());
    }
  } catch { /* cache is best-effort */ }
};
const match = async (req) => { try { return await caches.match(req); } catch { return undefined; } };

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE).catch(() => null);
    if (cache) await Promise.all(SHELL.map((u) => cache.add(u).catch(() => undefined)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k).catch(() => false))))
    .catch(() => undefined)
    .then(() => self.clients.claim()));
});

const cacheFirst = async (req) => {
  const hit = await match(req);
  if (hit) return hit;
  const res = await fetch(req);
  void put(req, res);
  return res;
};
const staleWhileRevalidate = async (req) => {
  const hit = await match(req);
  const net = fetch(req).then((res) => { void put(req, res); return res; }).catch(() => hit);
  return hit || net;
};
const networkFirst = async (req) => {
  try {
    const res = await fetch(req.url, { cache: 'no-cache', credentials: 'include' }).catch(() => fetch(req));
    void put(req, res);
    return res;
  } catch {
    const fallback = /\/player(\.html)?$/.test(new URL(req.url).pathname) ? './player.html' : './index.html';
    return (await match(req)) || (await match(fallback))
      || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  // Gated owner/admin pages and API calls go straight to the network:
  // never cached, never answered with an offline fallback page.
  if (url.origin === location.origin
    && (/\/(connect|admin)(\.html)?$/.test(url.pathname) || /\/api\//.test(url.pathname))) return;
  // Last-resort guard: if a strategy ever rejects, fall back to the plain network
  // request instead of surfacing ERR_FAILED to the page.
  const guard = (p) => e.respondWith(Promise.resolve(p).catch(() => fetch(req)));
  if (req.mode === 'navigate') { guard(networkFirst(req)); return; }
  if (url.pathname.endsWith('/version.json')) return;
  if (url.origin === location.origin) {
    if (url.pathname.includes('/assets/')) { guard(cacheFirst(req)); return; }
    if (/\/(packs|arab-engine|env|vendor|icons|data)\//.test(url.pathname)) { guard(staleWhileRevalidate(req)); return; }
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') guard(staleWhileRevalidate(req));
});
