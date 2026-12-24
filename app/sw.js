// Opens from the saved copy right away, then refreshes that copy in the background for next time.
// Change the number on every release: it makes phones fetch the new version straight away.
const CACHE = 'lists-v14';
const LIB = 'lists-lib';          // the Supabase library; saved by sync.js the first time it's needed
const SHELL = ['./', './index.html', './manifest.webmanifest', './config.js', './merge.js', './sync.js', '../icons/icon.svg',
               '../icons/icon-192.png', '../icons/icon-512.png', '../icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  // 'reload' skips the browser's own cache, which could still hold the old files.
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const lib = await caches.open(LIB);
    for (const k of await caches.keys()) {
      if (k === CACHE || k === LIB) continue;
      const old = await caches.open(k);        // versions up to 11 kept the library with everything else
      for (const r of await old.keys()) if (r.url.includes('/vendor/')) await lib.put(r, await old.match(r));
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const { request: r } = e, url = new URL(r.url);
  // Never touch Supabase (or any other site): that's live data.
  if (r.method !== 'GET' || url.origin !== location.origin || r.cache === 'no-store') return;
  // The library's file name has its version in it, so a saved copy never goes out of date.
  if (url.pathname.includes('/vendor/')) return e.respondWith(caches.match(r).then(hit => hit || fetch(r)));
  const fresh = fetch(r.url, { cache: 'no-cache' }).then(async res => {
    if (res.ok) await (await caches.open(CACHE)).put(url.origin + url.pathname, res.clone());
    return res;
  });
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(hit => hit || fresh).catch(() => caches.match('./index.html')));
  e.waitUntil(fresh.catch(() => {}));
});
