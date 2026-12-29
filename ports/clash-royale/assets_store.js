// Download store for the big game files (game.wasm, image.bin, assets.data), Clash Royale copy: kept in the browser's
// Cache Storage (one cache, "clashroyale-web"), fetched again only when the server copy changes (its size and
// Last-Modified/ETag are part of the key; older copies are deleted). Nothing else is stored on the device: the
// account and the game's saves live on the server. Uses url.gz when the server has it. assets.data is published in
// several parts (parts/assets.data.partN, listed in assets.data.parts.txt, each under the site's 25 MB file limit):
// the parts are downloaded one by one, joined into one Blob and kept in Cache Storage like a single file. The index and
// the part list are .txt, not .json: the site forwards every /ports/*.json request to its data host, which serves the
// other games' data files and does not hold this port.
(() => {
  const CACHE = 'clashroyale-web';
  const abs = u => new URL(u, location.href).href;
  async function openCache() { try { return await caches.open(CACHE); } catch (e) { return null; } }
  async function head(url) {
    try {
      const h = await fetch(url, {method: 'HEAD', cache: 'no-store'});
      if (h.ok) return {total: +h.headers.get('Content-Length') || 0, version: h.headers.get('Last-Modified') || h.headers.get('ETag') || ''};
    } catch (e) { /* offline */ }
    return null;
  }
  // download with progress; .gz bodies are inflated as they arrive. have0 is the progress already made before this
  // piece (assets.data comes in parts). Network errors and server errors are tried again a few times.
  async function download(url, gz, total, onProgress, have0) {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, 800 * attempt));
      let r;
      try { r = await fetch(url, {cache: 'no-store'}); } catch (e) { lastErr = e; continue; }
      if (!r.ok || !r.body) {
        lastErr = new Error(url + ': HTTP ' + r.status);
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) break;   // a missing file stays missing
        continue;
      }
      try {
        let have = have0 || 0;
        const counted = r.body.pipeThrough(new TransformStream({transform(chunk, ctl) {
          have += chunk.byteLength; if (onProgress) onProgress({type: 'progress', have, total}); ctl.enqueue(chunk); }}));
        const body = gz ? counted.pipeThrough(new DecompressionStream('gzip')) : counted;
        return await new Response(body).blob();
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error(url + ': download failed');
  }
  async function keep(cache, base, key, blob, url) {
    try {
      // older copies of this file: other versions, and entries of an earlier build keyed without the query
      for (const k of await cache.keys()) if ((k.url.startsWith(base) && k.url !== key) || k.url.split('?')[0].split('#')[0] === abs(url) && !k.url.includes('?stored=')) await cache.delete(k);
      await cache.put(key, new Response(blob, {headers: {'Content-Length': String(blob.size)}}));
    } catch (e) { console.warn('[store] could not keep ' + url + ' in Cache Storage:', e); }
  }
  // the file as a Blob, from the cache when current
  async function cachedBlob(url, onProgress) {
    const cache = await openCache();
    const gzMeta = await head(url + '.gz'), meta = gzMeta && gzMeta.total ? gzMeta : await head(url);
    const gz = !!(gzMeta && gzMeta.total);
    const base = abs(url) + '?stored=';      // a query: Cache Storage ignores #fragments when matching
    if (!meta) {                                  // offline: whatever copy is stored
      if (cache) for (const k of await cache.keys()) if (k.url.startsWith(base)) { const r = await cache.match(k); if (r) return r.blob(); }
      throw new Error(url + ': offline and not stored');
    }
    const key = base + encodeURIComponent(meta.total + ':' + meta.version + (gz ? ':gz' : ''));
    if (cache) { const hit = await cache.match(key); if (hit) return hit.blob(); }
    const blob = await download(url + (gz ? '.gz' : ''), gz, meta.total, onProgress, 0);
    if (cache) await keep(cache, base, key, blob, url);
    return blob;
  }
  // a file stored in several parts (assets.data): each part is fetched on its own and joined into one Blob
  async function cachedParts(url, manifest, onProgress) {
    const cache = await openCache();
    const parts = manifest.parts.map(p => ({name: p.name, size: p.size | 0}));
    const total = parts.reduce((a, p) => a + p.size, 0);
    const base = abs(url) + '?stored=';
    const key = base + encodeURIComponent(total + ':parts:' + String(manifest.version || parts.map(p => p.size).join('-')));
    if (cache) { const hit = await cache.match(key); if (hit) return hit.blob(); }
    const dir = new URL('.', abs(url));
    const blobs = []; let have = 0;
    for (const part of parts) {
      const blob = await download(new URL(part.name, dir).href, false, total, onProgress, have);
      have += blob.size; blobs.push(blob);
      if (onProgress) onProgress({type: 'progress', have, total});
    }
    const blob = new Blob(blobs, {type: 'application/octet-stream'});
    if (cache) await keep(cache, base, key, blob, url);
    return blob;
  }

  // Build /assets/... in MEMFS, file contents read from the assets.data bytes on first use.
  function mountLazy(FS, index, read) {
    const dirs = new Set();
    for (const [path, off, len] of index.files) {
      const full = '/assets/' + path, slash = full.lastIndexOf('/'), dir = full.slice(0, slash);
      if (!dirs.has(dir)) { FS.mkdirTree(dir); dirs.add(dir); }
      const node = FS.createFile(dir, full.slice(slash + 1), null, true, false);
      node._assetOff = off; node._assetLen = len; node.usedBytes = len;
      Object.defineProperty(node, 'contents', {
        get() { return this._own || read(this._assetOff, this._assetLen); },
        set(v) { this._own = v; },
        configurable: true,
      });
    }
    return {stats: {}, cachedBytes: () => 0, clear: () => {}};
  }

  window.AssetStore = {
    opfsOk: false,
    async response(url, type, onProgress) {
      return new Response(await cachedBlob(url, onProgress), {headers: {'Content-Type': type}});
    },
    async bytes(url, onProgress) {
      return new Uint8Array(await (await cachedBlob(url, onProgress)).arrayBuffer());
    },
    async openAssets(onProgress) {
      const index = await (await fetch('assets_index.txt', {cache: 'no-store'})).json();
      let all;
      // assets.data is served in parts (each part under the site's 25 MB per-file limit); a single file still works
      let manifest = null;
      try { const mr = await fetch('assets.data.parts.txt', {cache: 'no-store'}); if (mr.ok) manifest = await mr.json(); } catch (e) {}
      if (manifest && Array.isArray(manifest.parts) && manifest.parts.length && manifest.parts.every(p => p && typeof p.name === 'string' && p.size > 0)) {
        all = new Uint8Array(await (await cachedParts('assets.data', manifest, onProgress)).arrayBuffer());
      } else {
        all = new Uint8Array(await (await cachedBlob('assets.data', onProgress)).arrayBuffer());
      }
      const read = (offset, len) => all.subarray(offset, offset + len);
      return {index, mode: 'cache storage', mount: FS => mountLazy(FS, index, read)};
    },
  };
})();
