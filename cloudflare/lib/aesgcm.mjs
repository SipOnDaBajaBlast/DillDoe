// Pure-JS AES-128-GCM (TLS 1.2/1.3 write path). WebCrypto AES-GCM in workerd keeps
// memory per call (~0.2x the encrypted bytes) and the isolate hits its 128 MB limit.

// ---------- AES-128 tables (generated once)
const SBOX = new Uint8Array(256);
const T0 = new Uint32Array(256), T1 = new Uint32Array(256), T2 = new Uint32Array(256), T3 = new Uint32Array(256);
(function initAes() {
  const exp = new Uint8Array(512), log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x; log[x] = i;
    x ^= (x << 1) ^ ((x & 0x80) ? 0x11b : 0);
    x &= 255;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
  SBOX[0] = 0x63;
  for (let i = 1; i < 256; i++) {
    const inv = exp[255 - log[i]];
    let s = inv, r = inv;
    for (let k = 0; k < 4; k++) { r = ((r << 1) | (r >> 7)) & 255; s ^= r; }
    SBOX[i] = s ^ 0x63;
  }
  for (let i = 0; i < 256; i++) {
    const s = SBOX[i];
    const s2 = ((s << 1) ^ ((s & 0x80) ? 0x11b : 0)) & 255;
    const s3 = s2 ^ s;
    T0[i] = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
    T1[i] = ((s3 << 24) | (s2 << 16) | (s << 8) | s) >>> 0;
    T2[i] = ((s << 24) | (s3 << 16) | (s2 << 8) | s) >>> 0;
    T3[i] = ((s << 24) | (s << 16) | (s3 << 8) | s2) >>> 0;
  }
})();

export function aes128Expand(rawKey) {
  const rk = new Uint32Array(44);
  for (let i = 0; i < 4; i++) rk[i] = (rawKey[4 * i] << 24) | (rawKey[4 * i + 1] << 16) | (rawKey[4 * i + 2] << 8) | rawKey[4 * i + 3];
  let rcon = 1;
  for (let i = 4; i < 44; i++) {
    let t = rk[i - 1];
    if (i % 4 === 0) {
      t = ((SBOX[(t >> 16) & 255] << 24) | (SBOX[(t >> 8) & 255] << 16) | (SBOX[t & 255] << 8) | SBOX[(t >> 24) & 255]) ^ (rcon << 24);
      rcon = ((rcon << 1) ^ ((rcon & 0x80) ? 0x11b : 0)) & 255;
    }
    rk[i] = (rk[i - 4] ^ t) >>> 0;
  }
  return rk;
}

// Encrypt 4 words (Big-endian byte order) in place: a,b,c,d -> ks[0..3]
function aesEncBlock(rk, a, b, c, d, ks) {
  a = (a ^ rk[0]) >>> 0; b = (b ^ rk[1]) >>> 0; c = (c ^ rk[2]) >>> 0; d = (d ^ rk[3]) >>> 0;
  let k = 4;
  for (let r = 0; r < 9; r++, k += 4) {
    const t0 = (T0[(a >>> 24) & 255] ^ T1[(b >>> 16) & 255] ^ T2[(c >>> 8) & 255] ^ T3[d & 255] ^ rk[k]) >>> 0;
    const t1 = (T0[(b >>> 24) & 255] ^ T1[(c >>> 16) & 255] ^ T2[(d >>> 8) & 255] ^ T3[a & 255] ^ rk[k + 1]) >>> 0;
    const t2 = (T0[(c >>> 24) & 255] ^ T1[(d >>> 16) & 255] ^ T2[(a >>> 8) & 255] ^ T3[b & 255] ^ rk[k + 2]) >>> 0;
    const t3 = (T0[(d >>> 24) & 255] ^ T1[(a >>> 16) & 255] ^ T2[(b >>> 8) & 255] ^ T3[c & 255] ^ rk[k + 3]) >>> 0;
    a = t0; b = t1; c = t2; d = t3;
  }
  ks[0] = (((SBOX[(a >>> 24) & 255] << 24) | (SBOX[(b >>> 16) & 255] << 16) | (SBOX[(c >>> 8) & 255] << 8) | SBOX[d & 255]) ^ rk[40]) >>> 0;
  ks[1] = (((SBOX[(b >>> 24) & 255] << 24) | (SBOX[(c >>> 16) & 255] << 16) | (SBOX[(d >>> 8) & 255] << 8) | SBOX[a & 255]) ^ rk[41]) >>> 0;
  ks[2] = (((SBOX[(c >>> 24) & 255] << 24) | (SBOX[(d >>> 16) & 255] << 16) | (SBOX[(a >>> 8) & 255] << 8) | SBOX[b & 255]) ^ rk[42]) >>> 0;
  ks[3] = (((SBOX[(d >>> 24) & 255] << 24) | (SBOX[(a >>> 16) & 255] << 16) | (SBOX[(b >>> 8) & 255] << 8) | SBOX[c & 255]) ^ rk[43]) >>> 0;
}

function mulX(x) {
  // x: Uint32Array(4), multiply by x in GF(2^128) GCM bit order (in place)
  const lsb = x[3] & 1;
  x[3] = ((x[3] >>> 1) | ((x[2] & 1) << 31)) >>> 0;
  x[2] = ((x[2] >>> 1) | ((x[1] & 1) << 31)) >>> 0;
  x[1] = ((x[1] >>> 1) | ((x[0] & 1) << 31)) >>> 0;
  x[0] = ((x[0] >>> 1) ^ (lsb ? 0xe1000000 : 0)) >>> 0;
}

// 16 x 256 tables: M[j*256+v] = contribution (4 words) of byte v at position j (0 = MSB)
export function ghashTable(H) {
  const M = new Uint32Array(16 * 256 * 4);
  const base = new Uint32Array([H[0], H[1], H[2], H[3]].map((_, i) => ((H[4 * i] << 24) | (H[4 * i + 1] << 16) | (H[4 * i + 2] << 8) | H[4 * i + 3]) >>> 0));
  const cur = new Uint32Array(base);
  const w = new Uint32Array(8 * 4);
  for (let j = 0; j < 16; j++) {
    w.set(cur, 0);
    for (let k = 1; k < 8; k++) { mulX(cur); w.set(cur, k * 4); }
    for (let v = 1; v < 256; v++) {
      const o = (j * 256 + v) * 4;
      for (let k = 0; k < 8; k++) if (v & (128 >> k)) {
        const s = k * 4;
        M[o] ^= w[s]; M[o + 1] ^= w[s + 1]; M[o + 2] ^= w[s + 2]; M[o + 3] ^= w[s + 3];
      }
    }
    mulX(cur);
  }
  return M;
}

export function ghashBlock(z, M, b0, b1, b2, b3) {
  const x0 = (z[0] ^ b0) >>> 0, x1 = (z[1] ^ b1) >>> 0, x2 = (z[2] ^ b2) >>> 0, x3 = (z[3] ^ b3) >>> 0;
  let z0 = 0, z1 = 0, z2 = 0, z3 = 0, o;
  o = (((x0 >>> 24) & 255) << 2); z0 = M[o]; z1 = M[o + 1]; z2 = M[o + 2]; z3 = M[o + 3];
  o = ((256 + ((x0 >>> 16) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((512 + ((x0 >>> 8) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((768 + (x0 & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((1024 + ((x1 >>> 24) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((1280 + ((x1 >>> 16) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((1536 + ((x1 >>> 8) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((1792 + (x1 & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((2048 + ((x2 >>> 24) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((2304 + ((x2 >>> 16) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((2560 + ((x2 >>> 8) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((2816 + (x2 & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((3072 + ((x3 >>> 24) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((3328 + ((x3 >>> 16) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((3584 + ((x3 >>> 8) & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  o = ((3840 + (x3 & 255)) << 2); z0 ^= M[o]; z1 ^= M[o + 1]; z2 ^= M[o + 2]; z3 ^= M[o + 3];
  z[0] = z0 >>> 0; z[1] = z1 >>> 0; z[2] = z2 >>> 0; z[3] = z3 >>> 0;
}

export function aesGcmEncrypt(rk, M, nonce, aad, plain, out, outOff, tagOut, tagOff) {
  // nonce: 12 bytes; plain Uint8Array; writes ciphertext to out[outOff..], 16-byte tag at tagOut[tagOff..]
  const n = plain.length;
  const z = new Uint32Array(4);
  if (aad && aad.length) {
    for (let i = 0; i < aad.length; i += 16) {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
      for (let k = 0; k < 16 && i + k < aad.length; k++) {
        const v = aad[i + k]; const w = k >> 2, sh = 24 - ((k & 3) * 8);
        if (w === 0) b0 |= v << sh; else if (w === 1) b1 |= v << sh; else if (w === 2) b2 |= v << sh; else b3 |= v << sh;
      }
      ghashBlock(z, M, b0 >>> 0, b1 >>> 0, b2 >>> 0, b3 >>> 0);
    }
  }
  const c0 = ((nonce[0] << 24) | (nonce[1] << 16) | (nonce[2] << 8) | nonce[3]) >>> 0;
  const c1 = ((nonce[4] << 24) | (nonce[5] << 16) | (nonce[6] << 8) | nonce[7]) >>> 0;
  const c2 = ((nonce[8] << 24) | (nonce[9] << 16) | (nonce[10] << 8) | nonce[11]) >>> 0;
  const ks = new Uint32Array(4);
  let ctr = 1;
  let i = 0;
  for (; i + 16 <= n; i += 16) {
    ctr = (ctr + 1) >>> 0;
    aesEncBlock(rk, c0, c1, c2, ctr, ks);
    const p0 = ((plain[i] << 24) | (plain[i + 1] << 16) | (plain[i + 2] << 8) | plain[i + 3]) >>> 0;
    const p1 = ((plain[i + 4] << 24) | (plain[i + 5] << 16) | (plain[i + 6] << 8) | plain[i + 7]) >>> 0;
    const p2 = ((plain[i + 8] << 24) | (plain[i + 9] << 16) | (plain[i + 10] << 8) | plain[i + 11]) >>> 0;
    const p3 = ((plain[i + 12] << 24) | (plain[i + 13] << 16) | (plain[i + 14] << 8) | plain[i + 15]) >>> 0;
    const q0 = (p0 ^ ks[0]) >>> 0, q1 = (p1 ^ ks[1]) >>> 0, q2 = (p2 ^ ks[2]) >>> 0, q3 = (p3 ^ ks[3]) >>> 0;
    out[outOff + i] = q0 >>> 24; out[outOff + i + 1] = (q0 >>> 16) & 255; out[outOff + i + 2] = (q0 >>> 8) & 255; out[outOff + i + 3] = q0 & 255;
    out[outOff + i + 4] = q1 >>> 24; out[outOff + i + 5] = (q1 >>> 16) & 255; out[outOff + i + 6] = (q1 >>> 8) & 255; out[outOff + i + 7] = q1 & 255;
    out[outOff + i + 8] = q2 >>> 24; out[outOff + i + 9] = (q2 >>> 16) & 255; out[outOff + i + 10] = (q2 >>> 8) & 255; out[outOff + i + 11] = q2 & 255;
    out[outOff + i + 12] = q3 >>> 24; out[outOff + i + 13] = (q3 >>> 16) & 255; out[outOff + i + 14] = (q3 >>> 8) & 255; out[outOff + i + 15] = q3 & 255;
    ghashBlock(z, M, q0, q1, q2, q3);
  }
  if (i < n) {
    ctr = (ctr + 1) >>> 0;
    aesEncBlock(rk, c0, c1, c2, ctr, ks);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
    for (let k = 0; i + k < n; k++) {
      const sh = 24 - ((k & 3) * 8);
      const v = (plain[i + k] ^ ((ks[k >> 2] >>> sh) & 255)) & 255;
      out[outOff + i + k] = v;
      if ((k >> 2) === 0) b0 |= v << sh; else if ((k >> 2) === 1) b1 |= v << sh; else if ((k >> 2) === 2) b2 |= v << sh; else b3 |= v << sh;
    }
    ghashBlock(z, M, b0 >>> 0, b1 >>> 0, b2 >>> 0, b3 >>> 0);
  }
  const ab = (aad ? aad.length : 0) * 8, cb = n * 8;
  ghashBlock(z, M, Math.floor(ab / 0x100000000) >>> 0, ab >>> 0, Math.floor(cb / 0x100000000) >>> 0, cb >>> 0);
  aesEncBlock(rk, c0, c1, c2, 1, ks);
  tagOut[tagOff] = ((z[0] >>> 24) ^ (ks[0] >>> 24)) & 255;
  tagOut[tagOff + 1] = ((z[0] >>> 16) ^ (ks[0] >>> 16)) & 255;
  tagOut[tagOff + 2] = ((z[0] >>> 8) ^ (ks[0] >>> 8)) & 255;
  tagOut[tagOff + 3] = (z[0] ^ ks[0]) & 255;
  tagOut[tagOff + 4] = ((z[1] >>> 24) ^ (ks[1] >>> 24)) & 255;
  tagOut[tagOff + 5] = ((z[1] >>> 16) ^ (ks[1] >>> 16)) & 255;
  tagOut[tagOff + 6] = ((z[1] >>> 8) ^ (ks[1] >>> 8)) & 255;
  tagOut[tagOff + 7] = (z[1] ^ ks[1]) & 255;
  tagOut[tagOff + 8] = ((z[2] >>> 24) ^ (ks[2] >>> 24)) & 255;
  tagOut[tagOff + 9] = ((z[2] >>> 16) ^ (ks[2] >>> 16)) & 255;
  tagOut[tagOff + 10] = ((z[2] >>> 8) ^ (ks[2] >>> 8)) & 255;
  tagOut[tagOff + 11] = (z[2] ^ ks[2]) & 255;
  tagOut[tagOff + 12] = ((z[3] >>> 24) ^ (ks[3] >>> 24)) & 255;
  tagOut[tagOff + 13] = ((z[3] >>> 16) ^ (ks[3] >>> 16)) & 255;
  tagOut[tagOff + 14] = ((z[3] >>> 8) ^ (ks[3] >>> 8)) & 255;
  tagOut[tagOff + 15] = (z[3] ^ ks[3]) & 255;
}

// Encrypt one 16-byte block (for H = AES_K(0^128)).
export function aes128Block(rk, input16) {
  const a = ((input16[0] << 24) | (input16[1] << 16) | (input16[2] << 8) | input16[3]) >>> 0;
  const b = ((input16[4] << 24) | (input16[5] << 16) | (input16[6] << 8) | input16[7]) >>> 0;
  const c = ((input16[8] << 24) | (input16[9] << 16) | (input16[10] << 8) | input16[11]) >>> 0;
  const d = ((input16[12] << 24) | (input16[13] << 16) | (input16[14] << 8) | input16[15]) >>> 0;
  const ks = new Uint32Array(4);
  aesEncBlock(rk, a, b, c, d, ks);
  const o = new Uint8Array(16);
  o[0] = ks[0] >>> 24; o[1] = (ks[0] >>> 16) & 255; o[2] = (ks[0] >>> 8) & 255; o[3] = ks[0] & 255;
  o[4] = ks[1] >>> 24; o[5] = (ks[1] >>> 16) & 255; o[6] = (ks[1] >>> 8) & 255; o[7] = ks[1] & 255;
  o[8] = ks[2] >>> 24; o[9] = (ks[2] >>> 16) & 255; o[10] = (ks[2] >>> 8) & 255; o[11] = ks[2] & 255;
  o[12] = ks[3] >>> 24; o[13] = (ks[3] >>> 16) & 255; o[14] = (ks[3] >>> 8) & 255; o[15] = ks[3] & 255;
  return o;
}
