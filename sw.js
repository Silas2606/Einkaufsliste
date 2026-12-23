// Service Worker: App-Dateien sofort aus dem Speicher zeigen (auch ohne Empfang im Supermarkt)
// und im Hintergrund erneuern. Eine neue Version ist damit beim nächsten Öffnen da.
// Datenbank-Aufrufe laufen nicht hierüber.
const CACHE = 'einkauf-v1';
const DATEIEN = ['./', 'style.css', 'kern.js', 'app.js', 'config.js', 'manifest.webmanifest',
  'fonts/bricolage.woff2', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(DATEIEN)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // Nur eigene alte Speicher löschen: andere Apps unter derselben Adresse haben eigene.
  for (const k of await caches.keys()) if (k.startsWith('einkauf-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const antwort = (async () => {
    const cache = await caches.open(CACHE);
    const schluessel = req.mode === 'navigate' ? './' : req;
    const netz = fetch(req, { cache: 'no-cache' }).then(async (res) => {
      if (res.ok) await cache.put(schluessel, res.clone());
      return res;
    });
    e.waitUntil(netz.catch(() => {}));
    return (await cache.match(schluessel)) || netz;
  })();
  e.respondWith(antwort);
});
