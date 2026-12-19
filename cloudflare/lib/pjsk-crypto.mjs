const te = new TextEncoder(), td = new TextDecoder();
const subtle = globalThis.crypto.subtle;

// ---------- small byte helpers
function cat(...parts) {
  let n = 0; for (const p of parts) n += p.length;
  const o = new Uint8Array(n); let k = 0;
  for (const p of parts) { o.set(p, k); k += p.length; }
  return o;
}
const u16 = n => new Uint8Array([(n >> 8) & 255, n & 255]);
const u24 = n => new Uint8Array([(n >> 16) & 255, (n >> 8) & 255, n & 255]);
const u32 = n => { const o = new Uint8Array(4); new DataView(o.buffer).setUint32(0, n >>> 0); return o; };
const u64 = n => { const o = new Uint8Array(8); new DataView(o.buffer).setBigUint64(0, BigInt(n)); return o; };
const be16 = (b, p) => (b[p] << 8) | b[p + 1];
const be24 = (b, p) => (b[p] << 16) | (b[p + 1] << 8) | b[p + 2];
const be32 = (b, p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
function b64(s) { const bin = atob(s); const o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
function hex(s) { const o = new Uint8Array(s.length / 2); for (let i = 0; i < o.length; i++) o[i] = parseInt(s.substr(i * 2, 2), 16); return o; }
function concatAll(chunks) { let n = 0; for (const c of chunks) n += c.length; const o = new Uint8Array(n); let k = 0; for (const c of chunks) { o.set(c, k); k += c.length; } return o; }
function indexOfCrlf2(b) {
  for (let i = 0; i + 3 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i;
  return -1;
}
function eqBytes(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

// ---------- crypto helpers (WebCrypto)
const HASH = {256: 'SHA-256', 384: 'SHA-384'};
async function hmacSign(hash, key, data) {
  const k = await subtle.importKey('raw', key, {name: 'HMAC', hash}, false, ['sign']);
  return new Uint8Array(await subtle.sign('HMAC', k, data));
}
async function hkdfExpand(hash, prk, info, len) {
  let t = new Uint8Array(0); const out = []; let olen = 0; let i = 1;
  while (olen < len) {
    t = await hmacSign(hash, prk, cat(t, info, new Uint8Array([i++ & 255])));
    out.push(t); olen += t.length;
  }
  return concatAll(out).slice(0, len);
}
async function expandLabel(hash, secret, label, context, length) {
  const lb = te.encode('tls13 ' + label);
  return hkdfExpand(hash, secret, cat(u16(length), new Uint8Array([lb.length]), lb, new Uint8Array([context.length]), context), length);
}
async function deriveSecret(hash, secret, label, transcriptHash) {
  return expandLabel(hash, secret, label, transcriptHash, hash === 'SHA-256' ? 32 : 48);
}
async function prf12(hash, secret, label, seed, len) {
  const ls = cat(te.encode(label), seed);
  let a = await hmacSign(hash, secret, ls); const out = []; let olen = 0;
  while (olen < len) {
    const b = await hmacSign(hash, secret, cat(a, ls));
    out.push(b); olen += b.length;
    if (olen < len) a = await hmacSign(hash, secret, a);
  }
  return concatAll(out).slice(0, len);
}
async function importGcm(raw) { return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']); }
async function importCbc(raw) { return subtle.importKey('raw', raw, 'AES-CBC', false, ['encrypt', 'decrypt']); }
async function aesCbcEncrypt(key, iv, data) { return new Uint8Array(await subtle.encrypt({name: 'AES-CBC', iv}, key, data)); }
async function aesCbcDecrypt(key, iv, data) { return new Uint8Array(await subtle.decrypt({name: 'AES-CBC', iv}, key, data)); }

// ---------- X25519 (RFC 7748) in pure JS BigInt
const P25519 = (1n << 255n) - 19n;
const modp = a => { a %= P25519; return a < 0n ? a + P25519 : a; };
function powp(b, e) { let r = 1n; b = modp(b); while (e > 0n) { if (e & 1n) r = r * b % P25519; b = b * b % P25519; e >>= 1n; } return r; }
function x25519(scalar, u) {
  const k = new Uint8Array(scalar); k[0] &= 248; k[31] &= 127; k[31] |= 64;
  let kk = 0n; for (let i = 31; i >= 0; i--) kk = (kk << 8n) | BigInt(k[i]);
  const ub = new Uint8Array(u); ub[31] &= 127;
  let x1 = 0n; for (let i = 31; i >= 0; i--) x1 = (x1 << 8n) | BigInt(ub[i]);
  x1 = modp(x1);
  let x2 = 1n, z2 = 0n, x3 = x1, z3 = 1n, swap = 0n;
  const A24 = 121665n;
  for (let t = 254; t >= 0; t--) {
    const kt = (kk >> BigInt(t)) & 1n;
    swap ^= kt;
    if (swap) { const a = x2; x2 = x3; x3 = a; const b = z2; z2 = z3; z3 = b; }
    swap = kt;
    const A = modp(x2 + z2), AA = A * A % P25519, B = modp(x2 - z2), BB = B * B % P25519;
    const E = modp(AA - BB);
    const C = modp(x3 + z3), D = modp(x3 - z3);
    const DA = D * A % P25519, CB = C * B % P25519;
    const nx3 = modp(DA + CB); x3 = nx3 * nx3 % P25519;
    const nz3 = modp(DA - CB); const nz3s = nz3 * nz3 % P25519; z3 = x1 * nz3s % P25519;
    x2 = AA * BB % P25519;
    z2 = E * modp(AA + A24 * E) % P25519;
  }
  if (swap) { const a = x2; x2 = x3; x3 = a; const b = z2; z2 = z3; z3 = b; }
  const res = x2 * powp(z2, P25519 - 2n) % P25519;
  const out = new Uint8Array(32); let v = res;
  for (let i = 0; i < 32; i++) { out[i] = Number(v & 255n); v >>= 8n; }
  return out;
}
const X25519_BASE = (() => { const b = new Uint8Array(32); b[0] = 9; return b; })();

function parseClientHello(body) {
  let p = 2 + 32;                                     // legacy version + random
  const sidLen = body[p]; p += 1;
  const sessionId = body.slice(p, p + sidLen); p += sidLen;
  const csLen = be16(body, p); p += 2;
  const ciphers = [];
  for (let i = 0; i < csLen; i += 2) ciphers.push(be16(body, p + i));
  p += csLen;
  const compLen = body[p]; p += 1 + compLen;
  const exts = {};
  if (p + 2 <= body.length) {
    const total = be16(body, p); p += 2;
    const end = Math.min(body.length, p + total);
    while (p + 4 <= end) {
      const t = be16(body, p), l = be16(body, p + 2); p += 4;
      exts[t] = body.slice(p, p + l); p += l;
    }
  }
  const out = {sessionId, ciphers, exts, versions: [], groups: [], sigalgs: [], keyShares: [], ems: !!exts[23]};
  if (exts[43]) { const b = exts[43]; const n = b[0]; for (let i = 0; i + 1 < n; i += 2) out.versions.push(be16(b, 1 + i)); }
  if (exts[10]) { const b = exts[10]; const n = be16(b, 0); for (let i = 0; i + 1 < n; i += 2) out.groups.push(be16(b, 2 + i)); }
  if (exts[13]) { const b = exts[13]; const n = be16(b, 0); for (let i = 0; i + 1 < n; i += 2) out.sigalgs.push(be16(b, 2 + i)); }
  if (exts[51]) {
    const b = exts[51]; const total = be16(b, 0); let q = 2;
    while (q + 4 <= 2 + total) { const g = be16(b, q), l = be16(b, q + 2); out.keyShares.push({group: g, key: b.slice(q + 4, q + 4 + l)}); q += 4 + l; }
  }
  return out;
}

export {parseClientHello, te, td, subtle, cat, u16, u24, u32, u64, be16, be24, be32, eqBytes, indexOfCrlf2, hex, b64, concatAll, HASH, hmacSign, hkdfExpand, expandLabel, deriveSecret, prf12, importGcm, importCbc, aesCbcEncrypt, aesCbcDecrypt, x25519, X25519_BASE};
