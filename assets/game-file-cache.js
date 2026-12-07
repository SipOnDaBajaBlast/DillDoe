// Keeps large game files in the browser's Cache Storage so a second visit does not download them again.
// A cached file is reused when the server still reports the same ETag for it (one small HEAD request), or
// without asking at all when its URL carries a version (?v=...). If the network is down, the cached copy is used.
(function () {
  if (window.ddCachedFetch) return;
  var CACHE = 'dilldoe-game-files-v1';
  var opened = null;
  function open() {
    if (!opened) opened = (window.caches ? caches.open(CACHE) : Promise.reject(new Error('no Cache Storage')))
      .catch(function () { return null; });
    return opened;
  }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) {}

  async function forget(cache, abs) {
    // a new version of a ?v= file replaces the old one instead of piling up beside it
    var url = new URL(abs);
    try {
      var keys = await cache.keys();
      for (var i = 0; i < keys.length; i++) {
        var k = new URL(keys[i].url);
        if (k.origin === url.origin && k.pathname === url.pathname && k.href !== url.href) await cache.delete(keys[i]);
      }
    } catch (e) {}
  }

  window.ddCachedFetch = async function (url, init, fetchFn) {
    fetchFn = fetchFn || window.fetch.bind(window);
    var method = String((init && init.method) || 'GET').toUpperCase();
    if (method !== 'GET') return fetchFn(url, init);
    var abs = new URL(String(url), location.href).href;
    var cache = await open();
    if (!cache) return fetchFn(url, init);
    var versioned = /[?&]v=[^&]+/.test(abs);
    var hit = null;
    try { hit = await cache.match(abs); } catch (e) {}
    if (hit) {
      if (versioned) return hit;
      try {
        var head = await fetchFn(abs, Object.assign({}, init, { method: 'HEAD', cache: 'no-store' }));
        if (head.status >= 500) return hit;
        if (head.ok && head.headers.get('ETag') === hit.headers.get('X-DD-ETag')) return hit;
      } catch (e) { return hit; }
    }
    var res = await fetchFn(url, init);
    var tag = res.headers.get('ETag');
    if (!res.ok || res.status !== 200 || !res.body || (!tag && !versioned)) return res;
    var type = res.headers.get('Content-Type');
    /* Read the file once and hand that one copy to both the cache and the caller. Teeing the live stream kept a
     * second copy of every chunk in flight, and these game files are hundreds of MB, so the download plus the
     * engine start could run the tab out of memory. */
    var blob = await res.blob();
    var stored = new Headers({ 'X-DD-ETag': tag || '' });
    if (type) stored.set('Content-Type', type);
    cache.put(abs, new Response(blob, { status: 200, headers: stored }))
      .then(function () { if (versioned) return forget(cache, abs); })
      .catch(function () { /* full or blocked storage: the game still runs from the network */ });
    var out = new Headers();
    if (type) out.set('Content-Type', type);
    out.set('Content-Length', String(blob.size));
    return new Response(blob, { status: 200, statusText: res.statusText, headers: out });
  };
})();
