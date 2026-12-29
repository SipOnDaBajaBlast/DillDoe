// Keeps downloaded game files in this browser's Cache Storage, so the next
// visit starts from the saved copy instead of downloading everything again.
// The port is static and its large files carry a version in the address, so
// cached files stay valid. HTML and JSON use the network first so a site
// update is picked up straight away and still works offline from the saved
// copy.
const CACHE_PREFIX = 'dilldoe-minecraftrust-';
const CACHE_NAME = CACHE_PREFIX + 'v1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      for (const name of await caches.keys()) {
        if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
      }
    } catch (error) { /* cache cleanup is optional */ }
    await self.clients.claim();
  })());
});

// Calling waitUntil after the event dispatch has finished can throw in some
// browsers. Saving is only an optimisation, so a failure there must never
// break the download the game is waiting for.
function keepAlive(event, promise) {
  try { event.waitUntil(promise); } catch (error) { /* the browser will finish the cache write on its own */ }
}

async function openCache() {
  try { return await caches.open(CACHE_NAME); } catch (error) { return null; }
}

async function fromCache(cache, request) {
  if (!cache) return null;
  try { return (await cache.match(request, { ignoreVary: true })) || null; } catch (error) { return null; }
}

function save(event, cache, request, response) {
  if (!cache || !response.ok || response.status !== 200) return;
  try {
    const copy = response.clone();
    keepAlive(event, cache.put(request, copy).catch(() => {}));
  } catch (error) { /* saving is optional */ }
}

async function cacheFirst(event, cache) {
  const request = event.request;
  const saved = await fromCache(cache, request);
  if (saved) return saved;
  const response = await fetch(request);
  save(event, cache, request, response);
  return response;
}

async function networkFirst(event, cache) {
  const request = event.request;
  try {
    const response = await fetch(request);
    save(event, cache, request, response);
    return response;
  } catch (error) {
    const saved = await fromCache(cache, request);
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  // A byte-range request (media players) is left to the browser.
  if (request.headers.has('range')) return;
  const fresh = request.mode === 'navigate' || /\.(?:html?|json)$/i.test(url.pathname);
  // A broken or full Cache Storage must not stop the game files from downloading.
  event.respondWith((async () => {
    const cache = await openCache();
    return fresh ? networkFirst(event, cache) : cacheFirst(event, cache);
  })());
});
