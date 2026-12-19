import {te, td, cat, u16, u24, u32, u64, be16, be24, be32} from './pjsk-crypto.mjs';

// ================= msgpack (subset used by the stand-in API) =================
function mpEncode(v) {
  if (v === null || v === undefined) return new Uint8Array([0xc0]);
  if (v === true) return new Uint8Array([0xc3]);
  if (v === false) return new Uint8Array([0xc2]);
  if (typeof v === 'number') {
    if (Number.isInteger(v) && v >= -2147483648 && v <= 4294967295 && !Object.is(v, -0)) {
      if (v >= 0) {
        if (v < 128) return new Uint8Array([v]);
        if (v < 256) return new Uint8Array([0xcc, v]);
        if (v < 65536) return cat(new Uint8Array([0xcd]), u16(v));
        return cat(new Uint8Array([0xce]), u32(v));
      }
      if (v >= -32) return new Uint8Array([0x100 + v]);
      if (v >= -128) return new Uint8Array([0xd0, v & 255]);
      if (v >= -32768) return cat(new Uint8Array([0xd1]), u16(v & 65535));
      return cat(new Uint8Array([0xd2]), u32(v >>> 0));
    }
    if (Number.isInteger(v) && v >= 0) return cat(new Uint8Array([0xcf]), u64(v));
    const b = new Uint8Array(9); b[0] = 0xcb; new DataView(b.buffer).setFloat64(1, v); return b;
  }
  if (typeof v === 'string') {
    const s = te.encode(v);
    if (s.length < 32) return cat(new Uint8Array([0xa0 | s.length]), s);
    if (s.length < 256) return cat(new Uint8Array([0xd9, s.length]), s);
    if (s.length < 65536) return cat(new Uint8Array([0xda]), u16(s.length), s);
    return cat(new Uint8Array([0xdb]), u32(s.length), s);
  }
  if (v instanceof Uint8Array) {
    if (v.length < 256) return cat(new Uint8Array([0xc4, v.length]), v);
    if (v.length < 65536) return cat(new Uint8Array([0xc5]), u16(v.length), v);
    return cat(new Uint8Array([0xc6]), u32(v.length), v);
  }
  if (Array.isArray(v)) {
    const parts = v.map(mpEncode); const head = v.length < 16 ? new Uint8Array([0x90 | v.length])
      : v.length < 65536 ? cat(new Uint8Array([0xdc]), u16(v.length)) : cat(new Uint8Array([0xdd]), u32(v.length));
    return cat(head, ...parts);
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v).filter(k => v[k] !== undefined);
    const head = keys.length < 16 ? new Uint8Array([0x80 | keys.length])
      : keys.length < 65536 ? cat(new Uint8Array([0xde]), u16(keys.length)) : cat(new Uint8Array([0xdf]), u32(keys.length));
    const parts = [head];
    for (const k of keys) { parts.push(mpEncode(k), mpEncode(v[k])); }
    return cat(...parts);
  }
  throw new Error('cannot msgpack ' + typeof v);
}
function mpDecode(buf) {
  let p = 0;
  const rv = (n) => { let v = 0n; for (let i = 0; i < n; i++) v = (v << 8n) | BigInt(buf[p + i]); p += n; return v; };
  function read() {
    const b = buf[p++];
    if (b < 0x80) return b;
    if (b >= 0xe0) return b - 256;
    if ((b & 0xf0) === 0x80) return readMap(b & 15);
    if ((b & 0xf0) === 0x90) return readArr(b & 15);
    if ((b & 0xe0) === 0xa0) { const n = b & 31; const s = td.decode(buf.subarray(p, p + n)); p += n; return s; }
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: { const n = buf[p++]; const v = buf.slice(p, p + n); p += n; return v; }
      case 0xc5: { const n = be16(buf, p); p += 2; const v = buf.slice(p, p + n); p += n; return v; }
      case 0xc6: { const n = be32(buf, p); p += 4; const v = buf.slice(p, p + n); p += n; return v; }
      case 0xca: { const v = new DataView(buf.buffer, buf.byteOffset + p, 4).getFloat32(0); p += 4; return v; }
      case 0xcb: { const v = new DataView(buf.buffer, buf.byteOffset + p, 8).getFloat64(0); p += 8; return v; }
      case 0xcc: return buf[p++];
      case 0xcd: { const v = be16(buf, p); p += 2; return v; }
      case 0xce: { const v = be32(buf, p); p += 4; return v; }
      case 0xcf: return Number(rv(8));
      case 0xd0: { const v = buf[p++]; return v > 127 ? v - 256 : v; }
      case 0xd1: { const v = be16(buf, p); p += 2; return v > 32767 ? v - 65536 : v; }
      case 0xd2: { const v = be32(buf, p); p += 4; return v > 2147483647 ? v - 4294967296 : v; }
      case 0xd3: { const v = rv(8); return Number(BigInt.asIntN(64, v)); }
      case 0xd9: { const n = buf[p++]; const s = td.decode(buf.subarray(p, p + n)); p += n; return s; }
      case 0xda: { const n = be16(buf, p); p += 2; const s = td.decode(buf.subarray(p, p + n)); p += n; return s; }
      case 0xdb: { const n = be32(buf, p); p += 4; const s = td.decode(buf.subarray(p, p + n)); p += n; return s; }
      case 0xdc: { const n = be16(buf, p); p += 2; return readArr(n); }
      case 0xdd: { const n = be32(buf, p); p += 4; return readArr(n); }
      case 0xde: { const n = be16(buf, p); p += 2; return readMap(n); }
      case 0xdf: { const n = be32(buf, p); p += 4; return readMap(n); }
      default: throw new Error('msgpack byte ' + b);
    }
  }
  function readArr(n) { const a = []; for (let i = 0; i < n; i++) a.push(read()); return a; }
  function readMap(n) { const o = {}; for (let i = 0; i < n; i++) { const k = read(); o[typeof k === 'string' ? k : String(k)] = read(); } return o; }
  return read();
}

export {mpEncode, mpDecode};
