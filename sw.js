// Service worker: l'app funziona anche offline. Per aggiornare, cambia VERSION.
const VERSION = 'bp-2.1.0';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'js/app.js', 'js/ledger.js', 'js/parse.js', 'js/store.js', 'js/sync.js', 'js/ai.js', 'js/portfolio.js', 'fonts/newsreader.woff2', 'fonts/libre-franklin.woff2', 'icons/icon.svg', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // API esterne: mai in cache
  // Rete prima (per ricevere gli aggiornamenti), cache se offline.
  // cache: 'no-cache' chiede sempre al server se il file è cambiato (risposta leggera se non lo è).
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); } return r; }).catch(() => caches.match(e.request)));
});
