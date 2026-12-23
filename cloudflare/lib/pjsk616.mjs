// Project Sekai 6.1.6 website hosting: the game page, overlay data, APK assets, cold wasm chunks,
// stand-in data and the two Brotli game files are streamed from the pjsk-616-v1/v2 GitHub releases.
import {createReleaseStore, parseByteRange} from './release-store.mjs';

const V1 = 'https://github.com/SipOnDaBajaBlast/DillDoe/releases/download/pjsk-616-v1/';
const V2 = 'https://github.com/SipOnDaBajaBlast/DillDoe/releases/download/pjsk-616-v2/';
const GAME_PREFIX = '/api/pjsk-616/game/';

const V1_FILES = [
  {key: 'pjsk-assets.pack', name: 'pjsk-assets.pack', size: 385836851},
  {key: 'pjsk-overlay-0.pack', name: 'pjsk-overlay-0.pack', size: 524124667},
  {key: 'pjsk-overlay-1.pack', name: 'pjsk-overlay-1.pack', size: 523722511},
  {key: 'pjsk-overlay-2.pack', name: 'pjsk-overlay-2.pack', size: 524082524},
  {key: 'pjsk-overlay-3.pack', name: 'pjsk-overlay-3.pack', size: 523754016},
  {key: 'pjsk-overlay-4.pack', name: 'pjsk-overlay-4.pack', size: 523385213},
  {key: 'pjsk-overlay-5.pack', name: 'pjsk-overlay-5.pack', size: 514295995},
  {key: 'pjsk-overlay-6.pack', name: 'pjsk-overlay-6.pack', size: 524174504},
  {key: 'pjsk-overlay-7.pack', name: 'pjsk-overlay-7.pack', size: 524280653},
  {key: 'pjsk-overlay-8.pack', name: 'pjsk-overlay-8.pack', size: 292491150},
];
// Files that change in a release update get a new asset name (name) while the index key (key) stays
// the same, so the old worker keeps reading the old assets until the new worker is live.
const V2_FILES = [
  {key: 'pjsk-web.pack', name: 'pjsk-web-1223.pack', size: 2142120},
  {key: 'pjsk-assets-extra.pack', name: 'pjsk-assets-extra.pack', size: 171},
  {key: 'pjsk-cold.pack', name: 'pjsk-cold-1223.pack', size: 884403953},
  {key: 'pjsk-overlay-extra-0.pack', name: 'pjsk-overlay-extra-0.pack', size: 1571670097},
  {key: 'pjsk-overlay-extra-1.pack', name: 'pjsk-overlay-extra-1.pack', size: 1536056798},
  {key: 'pjsk-overlay-extra-2.pack', name: 'pjsk-overlay-extra-2-1221.pack', size: 79700748},
  {key: 'pjsk-overlay-extra-3.pack', name: 'pjsk-overlay-extra-3-1221b.pack', size: 9160381},
  {key: 'pjsk-overlay-extra-4.pack', name: 'pjsk-overlay-extra-4-1222.pack', size: 34586528},
  {key: 'pjsk-api.pack', name: 'pjsk-api-1222.pack', size: 24525869},
  {key: 'pjsk-master.pack', name: 'pjsk-master-1222.pack', size: 142092416},
  {key: 'base.apk', name: 'base.apk', size: 387007231},
  {key: 'index.wasm.br', name: 'index-1223.wasm.br', size: 25835838, raw: 167788099},
  {key: 'index.data.br', name: 'index-1221.data.br', size: 34740601, raw: 122043524},
  // APK boot pack: the 16 KB blocks of base.apk the game reads from boot to the home screen, one Brotli file.
  {key: 'apk-boot.bin.br', name: 'apk-boot-1222.bin.br', size: 32560933, raw: 129024767},
  // Second APK pack: the blocks read after the home screen (song select, song, results), one Brotli file.
  {key: 'apk-more.bin.br', name: 'apk-more-1223.bin.br', size: 16224395, raw: 66617344},
  // Saved-data seed pack: the finished first-run saved files the page writes to IndexedDB for a new player.
  {key: 'pjsk-seed.pack', name: 'pjsk-seed-1223.pack', size: 84682832},
];
// Mutable JSON indexes are versioned the same way; pjsk-index-assets.json did not change.
const INDEX_ASSETS = {
  'pjsk-index-web.json': 'pjsk-index-web-1223.json',
  'pjsk-index-overlay.json': 'pjsk-index-overlay-1222.json',
  'pjsk-index-cold.json': 'pjsk-index-cold-1223.json',
  'pjsk-index-assets.json': 'pjsk-index-assets.json',
  'pjsk-index-seed.json': 'pjsk-index-seed-1223.json',
};

let stores = null;
const ASSETS = new Map();
function init() {
  if (stores) return;
  stores = {v1: createReleaseStore(V1, V1_FILES), v2: createReleaseStore(V2, V2_FILES)};
  V1_FILES.forEach((f, i) => ASSETS.set(f.key, {...f, store: stores.v1, index: i}));
  V2_FILES.forEach((f, i) => ASSETS.set(f.key, {...f, store: stores.v2, index: i}));
}
function read(record, start, end, signal) {
  init();
  const asset = ASSETS.get(record[0]);
  if (!asset) throw new Error('missing file ' + record[0]);
  return asset.store([asset.index, record[1], record[2]], start, end, signal);
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, X-Original-Content-Length',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};
const ISO = {'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp'};
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  wasm: 'application/wasm', json: 'application/json', pem: 'application/x-pem-file',
  lst: 'text/plain; charset=utf-8', apk: 'application/vnd.android.package-archive',
};
const typeOf = name => TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] || 'application/octet-stream';
const unavailable = headers => new Response('File temporarily unavailable', {status: 503, headers: {...CORS, ...headers, 'Cache-Control': 'no-store', 'Retry-After': '2'}});

// JSON indexes (small, one file each) are kept in the worker isolate for ten minutes.
// The web pack index is not kept: the web pack can be replaced at any time, so its index
// is read from the release on every request and a new pack is served at once.
const indexCache = new Map();
const uncachedIndexes = new Set(['pjsk-index-web.json']);
// Last good parsed index per name: if the release cannot be read for a moment, the game still gets its page.
const lastGoodIndex = new Map();
async function fetchIndex(name) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 150 * attempt));
    try {
      const r = await fetch(V2 + (INDEX_ASSETS[name] || name), {headers: {'Accept-Encoding': 'identity'}, cache: 'no-store'});
      if (r.ok) {
        const index = JSON.parse(await r.text());
        lastGoodIndex.set(name, index);
        return index;
      }
      await r.body?.cancel();
      lastError = new Error('index HTTP ' + r.status);
    } catch (e) { lastError = e; }
  }
  const fallback = lastGoodIndex.get(name);
  if (fallback) return fallback;
  throw lastError || new Error('index unavailable ' + name);
}
async function loadIndex(name) {
  if (uncachedIndexes.has(name)) return fetchIndex(name);
  const hit = indexCache.get(name);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = fetchIndex(name);
  indexCache.set(name, {promise, exp: Date.now() + 600000});
  try { return await promise; } catch (e) { indexCache.delete(name); throw e; }
}

// Cloudflare edge cache for the immutable packed files. Disabled for this isolate on any error.
let edgeOk = true;
async function edgeGet(url) {
  if (!edgeOk) return null;
  try { return await caches.default.match(new Request(url)); } catch (e) { edgeOk = false; return null; }
}
function edgePut(url, response, ctx) {
  if (!edgeOk || !ctx || typeof ctx.waitUntil !== 'function') return;
  try { ctx.waitUntil(caches.default.put(new Request(url), response.clone()).catch(() => {})); } catch (e) { edgeOk = false; }
}

function byteRange(request, size) {
  return request.headers.has('Range') ? parseByteRange(request.headers.get('Range'), size) : null;
}

// One file stored in a pack: index record [assetKey, offset, length].
async function servePacked(request, indexName, rel, cacheControl, extra, ctx) {
  if (rel.includes('..') || rel.includes('\\') || rel.includes('\0')) return new Response('Bad path', {status: 400, headers: CORS});
  let index;
  try { index = await loadIndex(indexName); } catch (e) { return unavailable({}); }
  const rec = index[rel];
  if (!rec) return new Response('Not found', {status: 404, headers: {...CORS, ...extra}});
  let start = 0, end = rec[2] - 1, partial = false;
  const headers = {...CORS, ...extra, 'Content-Type': typeOf(rel), 'Accept-Ranges': 'bytes', 'Cache-Control': cacheControl};
  try {
    if (request.headers.has('Range')) {
      [start, end] = byteRange(request, rec[2]); partial = true;
      headers['Content-Range'] = `bytes ${start}-${end}/${rec[2]}`;
      headers['Vary'] = 'Range';
    }
  } catch (e) {
    return new Response('Invalid range', {status: 416, headers: {...headers, 'Content-Range': 'bytes */' + rec[2]}});
  }
  headers['Content-Length'] = String(end - start + 1);
  if (request.method === 'HEAD') return new Response(null, {status: partial ? 206 : 200, headers});
  // no-cache files (the page and the stand-in indexes) are read from the release on every request, never from the edge.
  const cacheable = !partial && !cacheControl.includes('no-cache');
  if (cacheable) {
    const hit = await edgeGet(request.url);
    if (hit) return new Response(hit.body, {status: 200, headers});
  }
  try {
    const body = await read(rec, start, end, request.signal);
    const res = new Response(body, {status: partial ? 206 : 200, headers});
    if (cacheable) edgePut(request.url, res, ctx);
    return res;
  } catch (e) {
    console.error('pjsk pack read failed', rel, e instanceof Error ? e.message : String(e));
    return unavailable(extra);
  }
}

// A whole release asset (Brotli game files, base.apk, stand-in packs) with Range support.
async function serveAsset(request, key, extra, contentType, rawHeader) {
  init();
  const entry = ASSETS.get(key);
  if (!entry) return new Response('Not found', {status: 404, headers: {...CORS, ...extra}});
  let start = 0, end = entry.size - 1, partial = false;
  // Rebuilt files (game code/data, stand-in packs) carry a build version (?v=...) on their URLs; without
  // it they must not be cached as immutable, or a later build stays hidden behind the old copy.
  const versioned = new URL(request.url).searchParams.has('v');
  const rebuilt = ['index.wasm.br', 'index.data.br', 'apk-boot.bin.br', 'apk-more.bin.br', 'pjsk-api.pack', 'pjsk-master.pack'].includes(key);
  const headers = {...CORS, ...extra, 'Content-Type': contentType || typeOf(entry.name),
    'Accept-Ranges': 'bytes', 'Cache-Control': rebuilt && !versioned ? 'no-cache' : 'public, max-age=31536000, immutable'};
  try {
    if (request.headers.has('Range')) {
      [start, end] = byteRange(request, entry.size); partial = true;
      headers['Content-Range'] = `bytes ${start}-${end}/${entry.size}`;
      headers['Vary'] = 'Range';
    }
  } catch (e) {
    return new Response('Invalid byte range', {status: 416, headers: {...CORS, ...extra, 'Content-Range': 'bytes */' + entry.size}});
  }
  headers['Content-Length'] = String(end - start + 1);
  if (rawHeader && entry.raw) headers['X-Original-Content-Length'] = String(entry.raw);
  if (request.method === 'HEAD') return new Response(null, {status: partial ? 206 : 200, headers});
  try {
    const body = await read([key, 0, entry.size], start, end, request.signal);
    return new Response(body, {status: partial ? 206 : 200, headers});
  } catch (e) {
    return unavailable({...extra, 'Cache-Control': 'no-store'});
  }
}

export async function servePjsk(request, env, ctx) {
  const path = new URL(request.url).pathname;
  if (request.method === 'OPTIONS') {
    return new Response(null, {status: 204, headers: {...CORS, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Range'}});
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', {status: 405, headers: CORS});

  // fallback path used by the page when ./base.apk cannot be read
  if (path === '/api/pjsk-616/base.apk') return serveAsset(request, 'base.apk', ISO);

  if (!path.startsWith(GAME_PREFIX)) return new Response('Not found', {status: 404, headers: {...CORS, 'Cache-Control': 'no-store'}});
  let rel = path.slice(GAME_PREFIX.length);
  // Browsers percent-encode names such as 'assets/bin/Data/unity default resources' before sending them.
  try { rel = decodeURIComponent(rel); } catch (e) { return new Response('Bad path', {status: 400, headers: ISO}); }
  if (rel.includes('..') || rel.includes('\\') || rel.includes('\0')) return new Response('Bad path', {status: 400, headers: ISO});
  if (rel.startsWith('overlay/')) {
    const key = rel.slice('overlay/'.length);
    // Bundle files have content-hash names and never change; the cache record (AssetBundleInfo) does.
    const immutable = /(?:^|\/)[0-9a-f]{32}$/i.test(key);
    return servePacked(request, 'pjsk-index-overlay.json', key, immutable ? 'public, max-age=31536000, immutable' : 'no-cache', {}, ctx);
  }
  if (rel.startsWith('assets/')) {
    return servePacked(request, 'pjsk-index-assets.json', rel.slice('assets/'.length), 'public, max-age=31536000, immutable', {}, ctx);
  }
  if (rel.startsWith('cold/')) {
    // Cold chunks are rebuilt with the game; only a versioned URL (?v=...) may be cached as immutable.
    const immutable = new URL(request.url).searchParams.has('v');
    return servePacked(request, 'pjsk-index-cold.json', rel.slice('cold/'.length), immutable ? 'public, max-age=31536000, immutable' : 'no-cache', {}, ctx);
  }
  if (rel === 'base.apk') return serveAsset(request, 'base.apk', ISO);
  if (rel === 'index.wasm.br') return serveAsset(request, 'index.wasm.br', ISO, 'application/octet-stream', true);
  if (rel === 'index.data.br') return serveAsset(request, 'index.data.br', ISO, 'application/octet-stream', true);
  if (rel === 'apk-boot.bin.br') return serveAsset(request, 'apk-boot.bin.br', ISO, 'application/octet-stream', true);
  if (rel === 'apk-more.bin.br') return serveAsset(request, 'apk-more.bin.br', ISO, 'application/octet-stream', true);
  if (rel.startsWith('save-seed/')) {
    // Saved-data seed files have content-hash names and never change.
    return servePacked(request, 'pjsk-index-seed.json', rel.slice('save-seed/'.length), 'public, max-age=31536000, immutable', {}, ctx);
  }
  if (rel.startsWith('standin-data/')) {
    const name = rel.slice('standin-data/'.length);
    if (name === 'pjsk-master.pack') return serveAsset(request, 'pjsk-master.pack', ISO);
    if (name === 'pjsk-api.pack') return serveAsset(request, 'pjsk-api.pack', ISO);
  }
  if (rel === 'webview') {
    // the game opens terms/privacy in a web view; show the same local placeholder as the stand-in
    const u = new URL(request.url).searchParams.get('url') || '';
    const t = u.includes('terms') ? 'Terms of use (local placeholder)' : 'Privacy policy (local placeholder)';
    return new Response(`<!doctype html><meta charset=utf-8><title>${t}</title><body style='font:16px sans-serif;padding:16px'><h3>${t}</h3><p>Offline local test build. This stand-in does not serve the real document.</p></body>`,
      {status: 200, headers: {...ISO, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}});
  }
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  return servePacked(request, 'pjsk-index-web.json', rel, 'no-cache', ISO, ctx);
}
