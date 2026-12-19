import {ecdhP256, signPkcs1, signPss, leafCertDer, x25519Keypair} from './pjsk-tls-keys.mjs';
import {aes128Expand, ghashTable, aesGcmEncrypt, aes128Block} from './aesgcm.mjs';
import {cat, u16, u24, u32, u64, be16, be24, be32, te, td, b64, subtle, concatAll, hmacSign, parseClientHello, expandLabel, deriveSecret, prf12, importGcm, eqBytes, x25519, X25519_BASE} from './pjsk-crypto.mjs';
const CT_CCS = 20, CT_ALERT = 21, CT_HANDSHAKE = 22, CT_APPDATA = 23;
const GROUP_P256 = 0x0017, GROUP_X25519 = 0x001d;
class TlsServerConn {
  constructor(onData, log) {
    this.onData = onData; this.log = log || (() => {});
    this.inBuf = new Uint8Array(0);
    this.hsBuf = new Uint8Array(0);
    this.hs13Buf = new Uint8Array(0);
    this.state = 'init';            // init | tls12 | tls12_fin | tls13 | open | closed
    this.mode = 0;                  // 12 or 13
    this.outChunks = []; this.outBytes = 0;
    this.wchain = Promise.resolve();
    this.drainWaiters = [];
    this.transcript = [];
    this.handshakeDone = false;
    this.ccsSeen = false;
  }

  // ---- output queue (drained by the ARNET recv op)
  pushOut(bytes) { if (!bytes.length) return; this.outChunks.push(bytes); this.outBytes += bytes.length; }
  takeOut(max) {
    const chunks = []; let n = 0;
    while (n < max && this.outChunks.length) {
      const c = this.outChunks[0];
      if (c.length <= max - n) { chunks.push(c); n += c.length; this.outChunks.shift(); }
      else { chunks.push(c.subarray(0, max - n)); this.outChunks[0] = c.subarray(max - n); n = max; }
    }
    this.outBytes -= n;
    if (this.outBytes < (256 << 10)) this.notifyDrain();
    if (!chunks.length) return new Uint8Array(0);
    return chunks.length === 1 ? chunks[0] : concatAll(chunks);
  }
  notifyDrain() { const w = this.drainWaiters; this.drainWaiters = []; for (const r of w) r(); }
  waitDrain() { if (this.outBytes < (768 << 10)) return Promise.resolve(); return new Promise(r => this.drainWaiters.push(r)); }

  enqueue(fn) { this.wchain = this.wchain.then(fn).catch(e => this.log('tls write error', e && e.message)); return this.wchain; }

  // plaintext record (no encryption)
  writePlainRecord(type, data) {
    return this.enqueue(() => { this.pushOut(cat(new Uint8Array([type, 3, 3]), u16(data.length), data)); });
  }

  // raw handshake message (4-byte header + body)
  async sendHandshakeMessages(msgs) {          // TLS 1.2 plaintext handshake
    const raw = concatAll(msgs);
    for (const m of msgs) this.transcript.push(m);
    await this.writePlainRecord(CT_HANDSHAKE, raw);
  }

  // ---- TLS 1.3 record protection
  async t13SetKeys(traffic, hash) {
    const raw = await expandLabel(hash, traffic, 'key', '', 16);
    const rk = aes128Expand(raw);
    return {hash, key: await importGcm(raw), rk, ghash: ghashTable(aes128Block(rk, new Uint8Array(16))),
      iv: await expandLabel(hash, traffic, 'iv', '', 12), seq: 0};
  }
  t13Encrypt(st, innerType, data) {
    const nonce = new Uint8Array(st.iv); const sb = u64(st.seq);
    for (let i = 0; i < 8; i++) nonce[4 + i] ^= sb[i];
    st.seq++;
    const plen = data.length + 1;
    const plain = new Uint8Array(plen);
    plain.set(data, 0); plain[data.length] = innerType;
    const len = plen + 16;
    const aad = new Uint8Array([CT_APPDATA, 3, 3, (len >> 8) & 255, len & 255]);
    const out = new Uint8Array(5 + plen + 16);
    out.set(aad, 0);
    aesGcmEncrypt(st.rk, st.ghash, nonce, aad, plain, out, 5, out, 5 + plen);
    return out;
  }
  async t13Decrypt(st, header, payload) {
    const nonce = new Uint8Array(st.iv); const sb = u64(st.seq);
    for (let i = 0; i < 8; i++) nonce[4 + i] ^= sb[i];
    st.seq++;
    const plain = new Uint8Array(await subtle.decrypt({name: 'AES-GCM', iv: nonce, additionalData: header}, st.key, payload));
    return plain;
  }
  // send one TLS 1.3 encrypted record through the write chain
  t13Send(keysState, innerType, data) {
    return this.enqueue(async () => { this.pushOut(await this.t13Encrypt(keysState, innerType, data)); });
  }

  // ---- TLS 1.2 record protection
  async t12SetKeys(keyBlock) {
    const sraw = keyBlock.slice(16, 32), rk = aes128Expand(sraw);
    this.t12 = {
      ckey: await importGcm(keyBlock.slice(0, 16)), skey: await importGcm(sraw),
      rk, ghash: ghashTable(aes128Block(rk, new Uint8Array(16))),
      civ: keyBlock.slice(32, 36), siv: keyBlock.slice(36, 40), cseq: 0, sseq: 0,
    };
  }
  t12Encrypt(type, data) {
    const t = this.t12; const d = t.sseq++;
    const aad = cat(u64(d), new Uint8Array([type, 3, 3]), u16(data.length));
    const nonce = cat(t.siv, u64(d));
    const out = new Uint8Array(5 + 8 + data.length + 16);
    out.set([type, 3, 3], 0); out[3] = (8 + data.length + 16) >> 8; out[4] = (8 + data.length + 16) & 255;
    out.set(u64(d), 5);
    aesGcmEncrypt(t.rk, t.ghash, nonce, aad, data, out, 13, out, 13 + data.length);
    return out;
  }
  async t12Decrypt(header, payload) {
    const t = this.t12; const d = t.cseq++;
    const explicit = payload.slice(0, 8); const ct = payload.slice(8);
    const plen = payload.length - 8 - 16;
    const aad = cat(u64(d), new Uint8Array([header[0], 3, 3]), u16(plen));
    const nonce = cat(t.civ, explicit);
    return new Uint8Array(await subtle.decrypt({name: 'AES-GCM', iv: nonce, additionalData: aad}, t.ckey, ct));
  }
  t12Send(type, data) {
    return this.enqueue(async () => { this.pushOut(await this.t12Encrypt(type, data)); });
  }

  // ---- application data writer (HTTP responses)
  async writeApp(data) {
    for (let off = 0; off < data.length; off += 16384) {
      await this.waitDrain();
      const chunk = data.subarray(off, off + 16384);
      if (this.mode === 13) await this.t13Send(this.w13, CT_APPDATA, chunk);
      else await this.t12Send(CT_APPDATA, chunk);
    }
  }

  // ---- inbound TCP bytes
  async feed(bytes) {
    if (this.state === 'closed' || !bytes.length) return;
    this.inBuf = this.inBuf.length ? cat(this.inBuf, bytes) : bytes;
    await this.process();
  }

  async process() {
    for (;;) {
      if (this.state === 'closed') return;
      const b = this.inBuf;
      if (b.length < 5) return;
      const type = b[0], len = be16(b, 3);
      if (b.length < 5 + len) return;
      const header = b.slice(0, 5), payload = b.slice(5, 5 + len);
      this.inBuf = b.slice(5 + len);
      try { await this.handleRecord(type, header, payload); }
      catch (e) { this.log('tls record error', e && e.message); this.state = 'closed'; return; }
    }
  }

  async handleRecord(type, header, payload) {
    if (this.state === 'init') {
      if (type !== CT_HANDSHAKE) return;              // ignore anything before ClientHello
      this.hsBuf = cat(this.hsBuf, payload);
      await this.handleHandshakeLoop();
      return;
    }
    if (this.mode === 12) {
      if (type === CT_CCS) { this.ccsSeen = true; return; }
      if (!this.ccsSeen) {
        if (type === CT_HANDSHAKE) {
          this.hsBuf = cat(this.hsBuf, payload);
          await this.handleHandshakeLoop();
        }
        return;
      }
      const plain = await this.t12Decrypt(header, payload);
      if (this.state === 'tls12_fin') {
        const m = parseHandshake(plain);
        if (m && m.type === 20) await this.finishTls12(m);
        return;
      }
      if (type === CT_APPDATA) { if (plain.length) this.onData(plain); }
      else if (type === CT_ALERT) { this.state = 'closed'; this.notifyDrain(); }
      return;
    }
    if (this.mode === 13 && (this.state === 'tls13' || this.state === 'open')) {
      if (type === CT_CCS) return;                     // middlebox compatibility
      if (type === CT_ALERT) { this.state = 'closed'; this.notifyDrain(); return; }
      if (type !== CT_APPDATA) return;
      const st = this.state === 'tls13' ? this.r13hs : this.r13;
      const plain = await this.t13Decrypt(st, header, payload);
      if (!plain.length) return;
      const innerType = plain[plain.length - 1];
      const data = plain.subarray(0, plain.length - 1);
      if (this.state === 'tls13') {
        if (innerType === CT_HANDSHAKE) {
          this.hs13Buf = cat(this.hs13Buf, data);
          const m = parseHandshake(this.hs13Buf);
          if (m) {
            this.hs13Buf = this.hs13Buf.slice(4 + m.len);
            if (m.type !== 20) throw new Error('expected client Finished');
            await this.finishTls13(m);
          }
        } else if (innerType === CT_ALERT) { this.state = 'closed'; this.notifyDrain(); }
        return;
      }
      await this.onRecordInner(innerType, data);
      return;
    }
  }

  async onRecordInner(innerType, data) {
    if (innerType === CT_APPDATA) { if (data.length) this.onData(data); }
    else if (innerType === CT_ALERT) { this.state = 'closed'; this.notifyDrain(); }
    else if (innerType === CT_HANDSHAKE) {
      // TLS 1.2 renegotiation: not supported, ignore
    }
  }

  // ---- handshake messages (ClientHello / ClientKeyExchange for TLS 1.2)
  async handleHandshakeLoop() {
    for (;;) {
      const m = parseHandshake(this.hsBuf);
      if (!m) return;
      this.hsBuf = this.hsBuf.slice(4 + m.len);
      if (m.type === 1 && this.state === 'init') { await this.onClientHello(m); continue; }
      if (m.type === 16 && this.mode === 12) { await this.onClientKeyExchange(m); continue; }
      // ignore other client messages
    }
  }

  async onClientHello(m) {
    const ch = parseClientHello(m.body);
    this.clientRandom = m.body.slice(2, 34);
    this.transcript = [m.raw];
    const has13 = ch.versions.includes(0x0304);
    const has12 = !ch.versions.length || ch.versions.includes(0x0303);
    const c13 = ch.ciphers.includes(0x1301);
    const hasPss = ch.sigalgs.includes(0x0804);
    const ks = ch.keyShares.find(k => (k.group === GROUP_P256 && k.key.length === 65) || (k.group === GROUP_X25519 && k.key.length === 32));
    if (has13 && c13 && hasPss && ks) { await this.startTls13(m, ch, ks); return; }
    if (has12 && (ch.ciphers.includes(0xc02f) || ch.ciphers.includes(0xc030))) {
      let group = 0;
      if (ch.groups.includes(GROUP_P256)) group = GROUP_P256;
      else if (ch.groups.includes(GROUP_X25519)) group = GROUP_X25519;
      else if (!ch.groups.length) group = GROUP_P256;
      if (group) { await this.startTls12(m, ch, group); return; }
    }
    this.log('no common TLS parameters', JSON.stringify({has13, has12, c13, hasPss, ks: !!ks, groups: ch.groups, ciphers: ch.ciphers.slice(0, 8)}));
    this.state = 'closed';
  }

  // ================= TLS 1.3 =================
  async startTls13(chMsg, ch, ks) {
    this.mode = 13; this.state = 'tls13';
    const ephem = ks.group === GROUP_P256 ? await ecdhP256() : x25519Keypair();
    const shared = await ephem.derive(ks.key);
    const random = new Uint8Array(32); crypto.getRandomValues(random);
    const shBody = cat(new Uint8Array([3, 3]), random, new Uint8Array([ch.sessionId.length]), ch.sessionId,
      new Uint8Array([0x13, 0x01]), new Uint8Array([0]),
      cat(u16(14 + ephem.pub.length),
        u16(43), u16(2), new Uint8Array([3, 4]),
        u16(51), u16(4 + ephem.pub.length), u16(ks.group), u16(ephem.pub.length), ephem.pub));
    const sh = handshakeMsg(2, shBody);
    this.transcript.push(sh);
    const th = async () => new Uint8Array(await subtle.digest('SHA-256', concatAll(this.transcript)));
    const zeros = new Uint8Array(32);
    const early = await hmacSign('SHA-256', zeros, zeros);
    const derived1 = await deriveSecret('SHA-256', early, 'derived', await new Uint8Array(await subtle.digest('SHA-256', new Uint8Array(0))));
    const hsSecret = await hmacSign('SHA-256', derived1, shared);
    const t1 = await th();
    const cHs = await deriveSecret('SHA-256', hsSecret, 'c hs traffic', t1);
    const sHs = await deriveSecret('SHA-256', hsSecret, 's hs traffic', t1);
    this.r13hs = await this.t13SetKeys(cHs, 'SHA-256');
    const sHsState = await this.t13SetKeys(sHs, 'SHA-256');

    // server flight: ServerHello (plaintext record), CCS, then encrypted EE / Certificate / CertificateVerify / Finished
    await this.writePlainRecord(CT_HANDSHAKE, sh);
    await this.writePlainRecord(CT_CCS, new Uint8Array([1]));
    const ee = handshakeMsg(8, new Uint8Array(2));
    const cert = handshakeMsg(11, cat(new Uint8Array([0]), u24(5 + leafCertDer().length), u24(leafCertDer().length), leafCertDer(), u16(0)));
    this.transcript.push(ee, cert);
    const cvContent = cat(new Uint8Array(64).fill(32), te.encode('TLS 1.3, server CertificateVerify'), new Uint8Array([0]), await th());
    const sig = await signPss(cvContent);
    const cv = handshakeMsg(15, cat(u16(0x0804), u16(sig.length), sig));
    this.transcript.push(cv);
    const finKey = await expandLabel('SHA-256', sHs, 'finished', '', 32);
    const finData = await hmacSign('SHA-256', finKey, await th());
    const fin = handshakeMsg(20, finData);
    this.transcript.push(fin);
    const flight = cat(ee, cert, cv, fin);
    await this.t13Send(sHsState, CT_HANDSHAKE, flight);
    // application traffic secrets use the transcript through server Finished
    const t2 = await th();
    const derived2 = await deriveSecret('SHA-256', hsSecret, 'derived', await new Uint8Array(await subtle.digest('SHA-256', new Uint8Array(0))));
    const master = await hmacSign('SHA-256', derived2, zeros);
    this.cAppSecret = await deriveSecret('SHA-256', master, 'c ap traffic', t2);
    this.sAppSecret = await deriveSecret('SHA-256', master, 's ap traffic', t2);
    this.cFinKey = await expandLabel('SHA-256', cHs, 'finished', '', 32);
  }

  async finishTls13(m) {
    const th = new Uint8Array(await subtle.digest('SHA-256', concatAll(this.transcript)));
    const want = await hmacSign('SHA-256', this.cFinKey, th);
    if (!eqBytes(want, m.body)) this.log('tls13 client Finished mismatch');
    this.r13 = await this.t13SetKeys(this.cAppSecret, 'SHA-256');
    this.w13 = await this.t13SetKeys(this.sAppSecret, 'SHA-256');
    this.state = 'open'; this.handshakeDone = true;
  }

  // ================= TLS 1.2 =================
  async startTls12(chMsg, ch, group) {
    this.mode = 12; this.state = 'tls12';
    this.group = group;
    this.ephem = group === GROUP_P256 ? await ecdhP256() : x25519Keypair();
    const random = new Uint8Array(32); crypto.getRandomValues(random);
    this.serverRandom = random;
    const useEms = ch.ems;
    this.ems = useEms;
    // ServerHello
    const shExts = [];
    if (useEms) shExts.push(u16(23), u16(0));
    if (ch.exts[0xff01]) shExts.push(u16(0xff01), u16(1), new Uint8Array([0]));
    const shBody = cat(new Uint8Array([3, 3]), random, new Uint8Array([ch.sessionId.length]), ch.sessionId,
      new Uint8Array([0xc0, 0x2f, 0]), shExts.length ? cat(u16(shExts.reduce((n, e) => n + e.length, 0)), ...shExts) : new Uint8Array(0));
    const sh = handshakeMsg(2, shBody);
    // Certificate
    const cert = handshakeMsg(11, cat(u24(3 + leafCertDer().length), u24(leafCertDer().length), leafCertDer()));
    // ServerKeyExchange
    const params = cat(new Uint8Array([3]), u16(group), new Uint8Array([this.ephem.pub.length]), this.ephem.pub);
    const sigAlg = ch.sigalgs.length === 0 || ch.sigalgs.includes(0x0401) ? 0x0401 : 0x0401;
    const signedData = cat(this.clientRandom, random, params);
    const sig = await signPkcs1(signedData);
    const ske = handshakeMsg(12, cat(params, u16(sigAlg), u16(sig.length), sig));
    const shd = handshakeMsg(14, new Uint8Array(0));
    await this.sendHandshakeMessages([sh, cert, ske, shd]);
  }

  async onClientKeyExchange(m) {
    const key = m.body.subarray(1);                       // skips the 1-byte point length
    const pms = await this.ephem.derive(key);
    this.transcript.push(m.raw);
    let master;
    if (this.ems) {
      const sh = new Uint8Array(await subtle.digest('SHA-256', concatAll(this.transcript)));
      master = await prf12('SHA-256', pms, 'extended master secret', sh, 48);
    } else {
      master = await prf12('SHA-256', pms, 'master secret', cat(this.clientRandom, this.serverRandom), 48);
    }
    const kb = await prf12('SHA-256', master, 'key expansion', cat(this.serverRandom, this.clientRandom), 40);
    await this.t12SetKeys(kb);
    this.master = master;
    this.state = 'tls12_fin';
  }

  async finishTls12(m) {
    const th = new Uint8Array(await subtle.digest('SHA-256', concatAll(this.transcript)));
    const want = await prf12('SHA-256', this.master, 'client finished', th, 12);
    if (!eqBytes(want, m.body)) this.log('tls12 client Finished mismatch');
    this.transcript.push(m.raw);
    await this.writePlainRecord(CT_CCS, new Uint8Array([1]));
    const th2 = new Uint8Array(await subtle.digest('SHA-256', concatAll(this.transcript)));
    const sfin = await prf12('SHA-256', this.master, 'server finished', th2, 12);
    const finMsg = handshakeMsg(20, sfin);
    await this.t12Send(CT_HANDSHAKE, finMsg);
    this.state = 'open'; this.handshakeDone = true;
  }
}

function handshakeMsg(type, body) { return cat(new Uint8Array([type]), u24(body.length), body); }
function parseHandshake(buf) {
  if (buf.length < 4) return null;
  const type = buf[0], len = be24(buf, 1);
  if (buf.length < 4 + len) return null;
  return {type, len, body: buf.slice(4, 4 + len), raw: buf.slice(0, 4 + len)};
}

export {TlsServerConn};
