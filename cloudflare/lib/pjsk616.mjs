// Project Sekai 6.1.6 website hosting: the game page, overlay data, APK assets, base.apk and the
// two Brotli game files all come from the pjsk-616-v1 GitHub release through this module.
import {createReleaseStore, parseByteRange} from './release-store.mjs';

const BASE = 'https://github.com/SipOnDaBajaBlast/DillDoe/releases/download/pjsk-616-v1/';
const GAME_PREFIX = '/api/pjsk-616/game/';
const API_PREFIX = '/api/pjsk-616/';

// pack sizes, filled by site-tmp/genlib.js from the packer output
const SIZES = {"packs": {"web": [{"name": "pjsk-web.pack", "size": 1982018}], "assets": [{"name": "pjsk-assets.pack", "size": 385836851}], "overlay": [{"name": "pjsk-overlay-0.pack", "size": 524124667}, {"name": "pjsk-overlay-1.pack", "size": 523722511}, {"name": "pjsk-overlay-2.pack", "size": 524082524}, {"name": "pjsk-overlay-3.pack", "size": 523754016}, {"name": "pjsk-overlay-4.pack", "size": 523385213}, {"name": "pjsk-overlay-5.pack", "size": 514295995}, {"name": "pjsk-overlay-6.pack", "size": 524174504}, {"name": "pjsk-overlay-7.pack", "size": 524280653}, {"name": "pjsk-overlay-8.pack", "size": 292491150}]}};

const FILES = [
  {key: 'index.wasm', name: 'index.wasm.br', size: 132681113, raw: 1071926159},
  {key: 'index.data', name: 'index.data.br', size: 60621576, raw: 242831235},
  {key: 'base.apk', name: 'base.apk', size: 387007231, raw: 387007231},
];
for (const key of Object.keys(SIZES.packs)) {
  for (const p of SIZES.packs[key]) FILES.push({key: p.name, name: p.name, size: p.size, raw: p.size});
}
let store = null;
function read(record, start, end, signal) {
  if (!store) store = createReleaseStore(BASE, FILES);
  return store(record, start, end, signal);
}
const fileIndex = key => {
  const i = FILES.findIndex(f => f.key === key);
  if (i < 0) throw new Error('missing file ' + key);
  return i;
};
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, X-Original-Content-Length',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};
const ISO = {'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp'};
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', wasm: 'application/wasm',
  json: 'application/json', pem: 'application/x-pem-file', lst: 'text/plain; charset=utf-8',
  apk: 'application/vnd.android.package-archive',
};
const typeOf = name => TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] || 'application/octet-stream';
const unavailable = headers => new Response('File temporarily unavailable', {status: 503, headers: {...CORS, ...headers, 'Cache-Control': 'no-store', 'Retry-After': '2'}});

// JSON indexes (small, one file each) are kept in the worker isolate for ten minutes.
const indexCache = new Map();
async function loadIndex(name) {
  const hit = indexCache.get(name);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(BASE + name, {headers: {'Accept-Encoding': 'identity'}, cache: 'no-store'});
      if (r.ok) return JSON.parse(await r.text());
      await r.body?.cancel();
    }
    throw new Error('index unavailable ' + name);
  })();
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

// One file stored in a pack: [offset, length) inside release asset FILES[fileIndex(key)].
async function servePacked(request, indexName, packKey, rel, cacheControl, extra, ctx) {
  if (rel.includes('..') || rel.includes('\\') || rel.includes('\0')) return new Response('Bad path', {status: 400, headers: CORS});
  let index;
  try { index = await loadIndex(indexName); } catch (e) { return unavailable({}); }
  const rec = index[rel];
  if (!rec) return new Response('Not found', {status: 404, headers: {...CORS, ...extra}});
  const key = packKey.replace('{i}', rec[0]);
  const fi = FILES.findIndex(f => f.key === key);
  if (fi < 0) return new Response('Not found', {status: 404, headers: CORS});
  let start = 0, end = rec[2] - 1, partial = false;
  const headers = {...CORS, ...extra, 'Cache-Control': cacheControl};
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
  if (!partial) {
    const hit = await edgeGet(request.url);
    if (hit) return new Response(hit.body, {status: 200, headers});
  }
  try {
    const body = await read([fi, rec[1], rec[2]], start, end, request.signal);
    const res = new Response(body, {status: partial ? 206 : 200, headers});
    if (!partial) edgePut(request.url, res, ctx);
    return res;
  } catch (e) {
    console.error('pjsk pack read failed', rel, e instanceof Error ? e.message : String(e));
    return unavailable(extra);
  }
}

// A whole release asset (Brotli game files, base.apk) with Range support.
async function serveFile(request, key, extra, contentType, rawHeader) {
  const fi = fileIndex(key), entry = FILES[fi];
  let start = 0, end = entry.size - 1, partial = false;
  const headers = {...CORS, ...extra, 'Content-Type': contentType || typeOf(entry.name),
    'Cache-Control': 'public, max-age=31536000, immutable'};
  try {
    if (request.headers.has('Range')) {
      [start, end] = byteRange(request, entry.size); partial = true;
      headers['Content-Range'] = `bytes ${start}-${end}/${entry.size}`;
      headers['Vary'] = 'Range';
    }
  } catch (e) {
    return new Response('Invalid byte range', {status: 416, headers: {...CORS, 'Content-Range': 'bytes */' + entry.size}});
  }
  headers['Content-Length'] = String(end - start + 1);
  if (rawHeader) headers['X-Original-Content-Length'] = String(entry.raw);
  if (request.method === 'HEAD') return new Response(null, {status: partial ? 206 : 200, headers});
  try {
    const body = await read([fi, 0, entry.size], start, end, request.signal);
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

  // game page and its files under /api/pjsk-616/game/ (inside the /api/* worker route)
  if (path.startsWith(GAME_PREFIX)) {
    let rel = path.slice(GAME_PREFIX.length);
    if (rel.startsWith('overlay/')) {
      return servePacked(request, 'pjsk-index-overlay.json', 'pjsk-overlay-{i}.pack', rel.slice('overlay/'.length), 'public, max-age=31536000, immutable', {}, ctx);
    }
    if (rel.startsWith('assets/')) {
      return servePacked(request, 'pjsk-index-assets.json', 'pjsk-assets.pack', rel.slice('assets/'.length), 'public, max-age=31536000, immutable', ISO, ctx);
    }
    if (rel === 'base.apk') return serveFile(request, 'base.apk', ISO);
    if (rel === 'webview') {
      return new Response('<!doctype html><meta charset=utf-8><p>Offline: this page is not available in the web build.</p>',
        {status: 502, headers: {'Content-Type': 'text/html; charset=utf-8'}});
    }
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    if (rel.includes('..') || rel.includes('\\') || rel.includes('\0')) return new Response('Bad path', {status: 400, headers: ISO});
    let idx;
    try { idx = await loadIndex('pjsk-index-web.json'); } catch (e) { return unavailable(ISO); }
    const rec = idx[rel];
    if (!rec) return new Response('Not found', {status: 404, headers: ISO});
    const headers = {...ISO, 'Content-Type': typeOf(rel), 'Cache-Control': 'no-cache', 'Content-Length': String(rec[2])};
    if (request.method === 'HEAD') return new Response(null, {status: 200, headers});
    try {
      const body = await read([fileIndex('pjsk-web.pack'), rec[1], rec[2]], 0, rec[2] - 1, request.signal);
      return new Response(body, {status: 200, headers});
    } catch (e) {
      return unavailable(ISO);
    }
  }

  if (!path.startsWith(API_PREFIX)) return null;
  const name = path.slice(API_PREFIX.length);
  if (name === 'index.wasm' || name === 'index.data') {
    return serveFile(request, name, {}, 'application/octet-stream', true);
  }
  if (name === 'base.apk') return serveFile(request, 'base.apk', {});
  if (name.startsWith('assets/')) {
    return servePacked(request, 'pjsk-index-assets.json', 'pjsk-assets.pack', name.slice('assets/'.length), 'public, max-age=31536000, immutable', {}, ctx);
  }
  if (name.startsWith('overlay/')) {
    return servePacked(request, 'pjsk-index-overlay.json', 'pjsk-overlay-{i}.pack', name.slice('overlay/'.length), 'public, max-age=31536000, immutable', {}, ctx);
  }
  return new Response('Not found', {status: 404, headers: {...CORS, 'Cache-Control': 'no-store'}});
}

// The game API stand-in still runs on the helper PC; the page's WebSocket bridge is forwarded there.
// The address comes from games/projectsekai-server.json, so a new tunnel URL needs no redeploy.
export async function proxyPjskBridge(request, env) {
  let target = 'https://complicated-destinations-encouraged-oldest.trycloudflare.com/';
  try {
    const r = await env.ASSETS.fetch(new Request(new URL('/games/projectsekai-server.json', request.url), {cache: 'no-store'}));
    if (r.ok) {
      const j = await r.json();
      if (j && typeof j.url === 'string' && j.url.startsWith('https://')) target = j.url;
    }
  } catch (e) {}
  if (!target.endsWith('/')) target += '/';
  try {
    const upstream = await fetch(target + 'bridge', {method: request.method, headers: request.headers});
    if (upstream.status === 101 && upstream.webSocket) {
      return new Response(null, {status: 101, webSocket: upstream.webSocket});
    }
    await upstream.body?.cancel();
  } catch (e) {}
  return new Response('Game server offline', {status: 502, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
}
