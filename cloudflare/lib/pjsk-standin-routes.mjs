import {cat, te, td} from './pjsk-crypto.mjs';
import {createApi, PAGE, STATUS_TEXT} from './pjsk-standin-api.mjs';

export function createRoutes(deps, log) {
  const H = createApi(deps, log);
  const {api, index, enc, dec, apiReply, jsonReply, bytesReply, offline, defaultReply, getState, saveState, savedDecks, suiteUser, liveClear, gameApi} = H;
  const JSON_OFFLINE = te.encode('{"offline":true}');
  // ---- one request: returns {status, type, body|stream, length}
  async function route(method, host0, rawPath, body) {
    const host = host0.toLowerCase();
    const S = await api();
    const u = new URL(rawPath, 'https://x');
    const path = u.pathname;
    const q = {};
    for (const [k, v] of u.searchParams) if (!(k in q)) q[k] = v;
    const get = method === 'GET' || method === 'HEAD';
    if (host === 'social.sega.com' && path === '/wp-admin/admin-ajax.php') {
      const a = q.action;
      if (a === 'legals2-version') return jsonReply({L: 1, C: 1});
      if (a === 'legals2') return jsonReply({PP: 'https://social.sega.com/standin/privacy.html', TOU: 'https://social.sega.com/standin/terms.html'});
      if (a === 'agegate') return jsonReply({countries: [{id: 'US', age: 13, type: 1}]});
    }
    if (host === 'social.sega.com' && (path === '/standin/terms.html' || path === '/standin/privacy.html'))
      return bytesReply(te.encode(PAGE(path.includes('terms') ? 'Terms of use (local placeholder)' : 'Privacy policy (local placeholder)')), 'text/html; charset=utf-8');
    if (host === 'n-production-web.sekai-en.com' && get) {
      if (path === '/json/legals_version.json') return jsonReply({L: 1, C: 1});
      if (['/json/legals_us.json', '/json/legals_fr.json', '/json/legals_br.json'].includes(path))
        return jsonReply({PP: 'https://n-production-web.sekai-en.com/standin/privacy.html', TOU: 'https://n-production-web.sekai-en.com/standin/terms.html'});
      if (path === '/json/agegate.json') return jsonReply({countries: [{id: 'US', age: 13, type: 1}]});
      if (path === '/standin/terms.html' || path === '/standin/privacy.html')
        return bytesReply(te.encode(PAGE(path.includes('terms') ? 'Terms of use (local placeholder)' : 'Privacy policy (local placeholder)')), 'text/html; charset=utf-8');
    }
    if (host === 'game-version.sekai-en.com' && get)
      return apiReply({domain: S.apiDomain, profile: 'production', assetbundleHostHash: S.assetHash});
    if (host === 'assetbundle-info.sekai-en.com' && get) {
      const m = /^\/api\/version\/([^/]+)\/os\/([^/]+)$/.exec(path);
      if (m) return apiReply({version: m[1], bundles: {}});
    }
    if (host === `n-production-${S.assetHash}-assetbundle-info.sekai-en.com` && get) {
      if (/^\/api\/version\/.+\/os\/[^/]+$/.test(path)) {
        const idx = await index('pjsk-index-api.json');
        const rec = idx['asset-index.enc'];
        return {status: 200, type: 'application/octet-stream', length: rec[1], stream: method === 'HEAD' ? null : await deps.readStream('pjsk-api.pack', rec[0], rec[0] + rec[1] - 1)};
      }
    }
    if (host === `n-production-${S.assetHash}-assetbundle.sekai-en.com` && get) {
      // bundle URL: .../<version>/<hash or standin>/android/<bundleName>
      const rel = S.bundles[path.split('?')[0].replace(/^\/+/, '')];
      let relPath = null;
      if (rel) relPath = rel;
      else {
        const p = path.replace(/^\/+/, '');
        const parts = p.split('/');
        for (let k = 0; k < parts.length; k++) {
          const cand = parts.slice(k).join('/');
          if (S.bundles[cand]) { relPath = S.bundles[cand]; break; }
        }
      }
      if (relPath) {
        const ovl = await index('pjsk-index-overlay.json');
        const rec = ovl[relPath];
        if (rec) {
          const key = `pjsk-overlay-${rec[0]}.pack`;
          return {status: 200, type: 'application/octet-stream', length: rec[2], stream: method === 'HEAD' ? null : await deps.readStream(key, rec[1], rec[1] + rec[2] - 1)};
        }
      }
    }
    if (host === S.apiDomain) {
      const stm = /^\/api\/pjsk-616\/selftest\/(\d+)$/.exec(path);
      if (get && stm) {
        const total = Math.min(512, Number(stm[1])) << 20;
        if (method === 'HEAD') return {status: 200, type: 'application/octet-stream', length: total, stream: null};
        let doneB = 0;
        const chunk = new Uint8Array(65536).fill(0x5a);
        const stream = new ReadableStream({pull(c) { if (doneB >= total) { c.close(); return; } const n = Math.min(chunk.length, total - doneB); c.enqueue(n === chunk.length ? chunk.slice() : chunk.subarray(0, n).slice()); doneB += n; }});
        return {status: 200, type: 'application/octet-stream', length: total, stream};
      }
      if (get && path === '/api/suite/master') {
        const midx = await index('pjsk-index-master.json');
        const rec = midx.suite_master;
        if (rec) return {status: 200, type: 'application/octet-stream', length: rec[1], stream: method === 'HEAD' ? null : await deps.readStream('pjsk-master.pack', rec[0], rec[0] + rec[1] - 1)};
      }
      let m = /^\/api\/suitemasterfile\/[^/]+\/([0-9A-Za-z_]+)$/.exec(path);
      if (get && m) {
        const midx = await index('pjsk-index-master.json');
        const rec = midx[m[1]];
        if (rec) return {status: 200, type: 'application/octet-stream', length: rec[1], stream: method === 'HEAD' ? null : await deps.readStream('pjsk-master.pack', rec[0], rec[0] + rec[1] - 1)};
      }
      const st = await getState();
      const r = await gameApi(S, st, method, path, q, body);
      if (r) return r;
    }
    return offline();
  }

  return {route, api};
}

export {PAGE, STATUS_TEXT};
