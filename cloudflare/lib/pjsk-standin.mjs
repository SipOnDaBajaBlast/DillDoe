// Project Sekai 6.1.6 on the website: the game's network stand-in (ARNET/1 bridge over a WebSocket)
// runs inside the Cloudflare Worker. This file wires the TLS server (pjsk-tls.mjs), the HTTP router
// (pjsk-standin-routes.mjs) and the ARNET socket emulation together. Everything it serves comes
// from the pjsk-616-v1 release: pjsk-api.pack, pjsk-master.pack, overlay packs.
import {createReleaseStore} from './release-store.mjs';
import {cat, te, td, u32, indexOfCrlf2} from './pjsk-crypto.mjs';
import {TlsServerConn} from './pjsk-tls.mjs';
import {createRoutes, PAGE, STATUS_TEXT} from './pjsk-standin-routes.mjs';

const BASE = 'https://github.com/SipOnDaBajaBlast/DillDoe/releases/download/pjsk-616-v1/';
const SIZES = {"packs": {"web": [{"name": "pjsk-web.pack", "size": 1982018}], "assets": [{"name": "pjsk-assets.pack", "size": 385836851}], "overlay": [{"name": "pjsk-overlay-0.pack", "size": 524124667}, {"name": "pjsk-overlay-1.pack", "size": 523722511}, {"name": "pjsk-overlay-2.pack", "size": 524082524}, {"name": "pjsk-overlay-3.pack", "size": 523754016}, {"name": "pjsk-overlay-4.pack", "size": 523385213}, {"name": "pjsk-overlay-5.pack", "size": 514295995}, {"name": "pjsk-overlay-6.pack", "size": 524174504}, {"name": "pjsk-overlay-7.pack", "size": 524280653}, {"name": "pjsk-overlay-8.pack", "size": 292491150}], "api": [{"name": "pjsk-api.pack", "size": 25416522}], "master": [{"name": "pjsk-master.pack", "size": 327801440}]}};

export function makePjskBridge(deps) {
  const log = deps.log || (() => {});
  const {route, api} = createRoutes(deps, log);

  // ---- one TLS connection carrying HTTP/1.1
  function newConn() {
    const conn = new TlsServerConn((chunk) => {
      conn.httpBuf = conn.httpBuf && conn.httpBuf.length ? cat(conn.httpBuf, chunk) : chunk;
      conn.httpChain = conn.httpChain.then(() => drainHttp(conn)).catch(e => log('http error', e && e.message));
    }, log);
    conn.httpBuf = new Uint8Array(0);
    conn.httpChain = Promise.resolve();
    return conn;
  }

  async function drainHttp(conn) {
    for (;;) {
      const buf = conn.httpBuf;
      const idx = indexOfCrlf2(buf);
      if (idx < 0) return;
      const lines = td.decode(buf.subarray(0, idx)).split('\r\n');
      const [method, target] = lines[0].split(' ');
      const headers = {};
      for (const l of lines.slice(1)) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
      const cl = Number(headers['content-length'] || 0);
      if (cl > 0 && /100-continue/i.test(headers['expect'] || '')) {
        const key = `${idx}:${cl}:${lines[0]}`;
        if (conn.continueKey !== key) {
          conn.continueKey = key;
          await conn.writeApp(te.encode('HTTP/1.1 100 Continue\r\n\r\n'));
        }
      }
      if (buf.length < idx + 4 + cl) return;
      const body = buf.slice(idx + 4, idx + 4 + cl);
      conn.httpBuf = buf.slice(idx + 4 + cl);
      const hostHeader = headers['host'] || '';
      let res;
      try { res = await route(method, hostHeader.split(':')[0], target, body); }
      catch (e) { log('route error', target, e && e.message, e && e.stack); res = {status: 500, type: 'text/plain', body: te.encode('error')}; }
      if (globalThis.__PJSK_DBG) console.log('[http]', method, hostHeader, target.slice(0,80), '->', res.status, res.type);
      const head = `HTTP/1.1 ${res.status} ${STATUS_TEXT[res.status] || 'OK'}\r\nContent-Type: ${res.type}\r\nContent-Length: ${res.length !== undefined ? res.length : res.body.length}\r\nConnection: keep-alive\r\n\r\n`;
      await conn.writeApp(te.encode(head));
      if (method === 'HEAD') { await res.stream?.cancel?.(); continue; }
      if (res.stream) {
        const reader = res.stream.getReader();
        try { for (;;) { const {done, value} = await reader.read(); if (done) break; await conn.writeApp(value); } }
        catch (e) { log('stream error', e && e.message); return; }
      } else if (res.body && res.body.length) await conn.writeApp(res.body);
    }
  }

  // ---- ARNET/1 WebSocket session (ops like arecomp/netbridge.py, sockets are TLS connections)
  function handleBridge(request, env, ctx) {
    const upgrade = (request.headers.get('Upgrade') || '').toLowerCase();
    if (upgrade !== 'websocket' || typeof WebSocketPair === 'undefined') {
      return new Response('Expected WebSocket', {status: 426, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
    }
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    server.accept();
    const socks = new Map();
    let nextFd = 1;
    let chain = Promise.resolve();
    let sendErr = '', maxBa = 0, sentBytes = 0, diagT = 0, nudgeAt = 0;
    const send = async (buf) => {
      if (!buf) return;
      // Keep the outgoing WebSocket queue small (it counts toward the 128 MB isolate memory limit).
      for (let i = 0; i < 20000; i++) {
        const ba = server.bufferedAmount;
        if (typeof ba !== 'number' || ba < (1 << 20)) break;
        if (ba > maxBa) maxBa = ba;
        await new Promise(r => setTimeout(r, 1));
      }
      try {
        let ba;
        try { ba = server.bufferedAmount; } catch (_) {}
        if (typeof ba === 'number' && ba > maxBa) maxBa = ba;
        server.send(buf); sentBytes += buf.length; diagT++;
        // Encourage V8 to collect the ArrayBuffers of the stream (isolate memory is limited to 128 MB).
        if (sentBytes - nudgeAt > (4 << 20)) {
          nudgeAt = sentBytes;
          let junk = [];
          for (let i = 0; i < 40000; i++) junk.push({i, s: 'x' + i});
          junk = null;
          if (typeof globalThis.gc === 'function') try { globalThis.gc(); } catch (_) {}
        }
        return;
      } catch (e) { sendErr = String(e && e.message || e); }
      try { server.send(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)); } catch (e2) {}
    };
    async function handleOp(msg) {
      const dv = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
      if (msg.length < 20) return;
      const rid = dv.getUint32(0, true), op = dv.getInt32(4, true), a = dv.getInt32(8, true), b = dv.getInt32(12, true), c = dv.getInt32(16, true);
      const data = msg.subarray(20);
      let res = -1, err = 95; const outParts = [];
      try {
        if (op === 1) {                                   // DNS
          let z = data.indexOf(0); if (z < 0) z = data.length;
          const host = td.decode(data.subarray(0, z)).toLowerCase();
          const S = await api();
          const mapped = host === 'social.sega.com' || host === 'game-version.sekai-en.com' || host === S.apiDomain ||
            host === 'assetbundle-api.sekai-en.com' || host === 'assetbundle.sekai-en.com' || host === 'assetbundle-info.sekai-en.com' ||
            host === 'n-production-web.sekai-en.com' || host === `n-production-${S.assetHash}-assetbundle-info.sekai-en.com` ||
            host === `n-production-${S.assetHash}-assetbundle.sekai-en.com`;
          if (mapped) {
            const port = parseInt(td.decode(data.subarray(z + 1).filter(x => x)) || '0', 10) || 0;
            const types = (b === 1 || b === 2) ? [b] : [1];
            let out = new Uint8Array(0);
            const name = cat(te.encode(host), new Uint8Array([0]));
            for (const t of types) {
              const sa = new Uint8Array(16);
              const sdv = new DataView(sa.buffer); sdv.setUint16(0, 2, true); sdv.setUint16(2, port, false); sa.set([127, 0, 0, 2], 4);
              out = cat(out, u32(2), u32(t), u32(t === 1 ? 6 : 17), u32(sa.length), u32(name.length), sa, name);
            }
            res = types.length; err = 0; outParts.push(out);
          } else { res = -1; err = 4; }
        } else if (op === 2) {                            // socket
          const fd = nextFd++;
          socks.set(fd, {conn: null, connecting: false});
          res = fd; err = 0;
        } else if (op === 3) {                            // connect
          const e = socks.get(a); if (!e) { res = -1; err = 9; }
          else {
            const fam = new DataView(data.buffer, data.byteOffset, 2).getUint16(0, true);
            if (fam !== 2) { res = -1; err = 97; }
            else {
              e.conn = newConn();
              e.connecting = false;
              res = 0; err = 0;
            }
          }
        } else if (op === 4) {                            // send
          const e = socks.get(a); if (!e || !e.conn) { res = -1; err = 9; }
          else {
            await e.conn.feed(data);
            res = data.length; err = 0;
          }
        } else if (op === 5) {                            // recv
          const e = socks.get(a); if (!e || !e.conn) { res = -1; err = 9; }
          else {
            const out = e.conn.takeOut(Math.max(1, b));
            if (out.length) { res = out.length; err = 0; outParts.push(out); }
            else { res = -1; err = 11; }
          }
        } else if (op === 8) { res = 0; err = 0; }         // shutdown
        else if (op === 9) {                               // close
          const e = socks.get(a); if (e) { if (e.conn) { e.conn.state = 'closed'; e.conn.notifyDrain(); } socks.delete(a); }
          res = 0; err = 0;
        } else if (op === 10) {                            // poll
          const e = socks.get(a); if (!e) { res = 0; err = 0; }
          else {
            let rev = 0;
            if (b & 4) rev |= 4;
            if (e.conn && (e.conn.outBytes > 0 || e.conn.state === 'closed')) { if (b & 1) rev |= 1; }
            res = rev; err = 0;
          }
        } else if (op === 11) { res = 0; err = 0; }        // SO_ERROR
        else if (op === 12) { res = -1; err = 95; }
        else if (op === 13 || op === 14) {                 // getsockname / getpeername
          const sa = new Uint8Array(16); const sdv = new DataView(sa.buffer);
          sdv.setUint16(0, 2, true); sdv.setUint16(2, op === 13 ? 50000 : 443, false); sa.set(op === 13 ? [127, 0, 0, 1] : [127, 0, 0, 2], 4);
          res = 0; err = 0; outParts.push(sa);
        } else if (op === 15) { res = 0; err = 0; }
        else if (op === 0x7fff) {                          // diag
          const e = socks.get(a);
          const info = `ba=${server.bufferedAmount} maxba=${maxBa} sent=${sentBytes} n=${diagT} out=${e && e.conn ? e.conn.outBytes : -1} socks=${socks.size}`;
          const b = te.encode(info);
          res = b.length; err = 0; outParts.push(b);
        }
        else if (op === 6 || op === 7) { res = -1; err = 101; }
        else { res = -1; err = 95; }
      } catch (e) { log('op error', op, e && e.message); res = -1; err = 22; outParts.length = 0; }
      const hdr = new Uint8Array(12); const hv = new DataView(hdr.buffer);
      hv.setUint32(0, rid, true); hv.setInt32(4, res, true); hv.setInt32(8, err, true);
      return cat(hdr, ...outParts);
    }
    server.addEventListener('message', (ev) => {
      // Cloudflare Workers gives the message data as a Blob; other runtimes give ArrayBuffer or Uint8Array.
      chain = chain.then(async () => {
        const d = ev && ev.data !== undefined ? ev.data : ev;
        let msg;
        if (d instanceof Uint8Array) msg = d;
        else if (d instanceof ArrayBuffer) msg = new Uint8Array(d);
        else if (d && typeof d.arrayBuffer === 'function') msg = new Uint8Array(await d.arrayBuffer());
        else if (d && d.buffer instanceof ArrayBuffer) msg = new Uint8Array(d.buffer, d.byteOffset || 0, d.byteLength);
        else { log('bridge msg type', typeof d); return undefined; }
        if (msg.length < 20) return undefined;
        return handleOp(msg);
      }).then(send).catch(e => log('bridge msg error', e && e.message));
    });
    server.addEventListener('close', () => { for (const [, e] of socks) if (e.conn) { e.conn.state = 'closed'; e.conn.notifyDrain(); } socks.clear(); });
    server.addEventListener('error', () => {});
    return new Response(null, {status: 101, webSocket: client});
  }

  return handleBridge;
}

// ================= default (release-backed) bridge =================
let defaultHandler = null;
export function handlePjskBridge(request, env, ctx) {
  if (!defaultHandler) {
    const FILES = [];
    for (const key of Object.keys(SIZES.packs)) for (const p of SIZES.packs[key]) FILES.push({key: p.name, name: p.name, size: p.size, raw: p.size});
    const fi = key => { const i = FILES.findIndex(f => f.key === key); if (i < 0) throw new Error('missing file ' + key); return i; };
    const store = createReleaseStore(BASE, FILES);
    // Big files are fetched from the release in windows. A single long fetch stream buffers far ahead in
    // isolate memory (the WebSocket bridge drains slowly), and Cloudflare kills an isolate over 128 MB.
    const WINDOW = 4 << 20;
    const readStream = (key, start, end, signal) => {
      const idx = fi(key);
      if (end - start + 1 <= WINDOW) return store([idx, 0], start, end, signal);
      let pos = start;
      return new ReadableStream({
        async pull(c) {
          if (signal && signal.aborted) { c.error(new Error('aborted')); return; }
          if (pos > end) { c.close(); return; }
          const hi = Math.min(end, pos + WINDOW - 1);
          let reader;
          try {
            const body = await store([idx, 0], pos, hi, signal);
            reader = body.getReader();
            for (;;) {
              const {done, value} = await reader.read();
              if (done) break;
              c.enqueue(value);
            }
          } catch (e) {
            try { await reader?.cancel(); } catch (_) {}
            c.error(e); return;
          }
          pos = hi + 1;
          if (pos > end) c.close();
        },
      });
    };
    const readBytes = async (key, start, end) => {
      const stream = await readStream(key, start, end);
      return new Uint8Array(await new Response(stream).arrayBuffer());
    };
    const indexCache = new Map();
    const loadIndex = async (name) => {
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
    };
    let memoryState = null;
    const stateUrl = new URL('/api/pjsk-616/_state', request.url).href;
    const stateGet = async () => {
      try {
        const r = await caches.default.match(new Request(stateUrl));
        if (r) return await r.json();
      } catch (e) {}
      return memoryState || {};
    };
    const stateSave = async (st) => {
      memoryState = st;
      try {
        await caches.default.put(new Request(stateUrl), new Response(JSON.stringify(st), {headers: {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=31536000, immutable'}}));
      } catch (e) {}
    };
    defaultHandler = makePjskBridge({loadIndex, readBytes, readStream, stateGet, stateSave,
      log: (m, d) => console.log('[pjsk-bridge]', m, d === undefined ? '' : d)});
  }
  return defaultHandler(request, env, ctx);
}
