import {PKI} from './pjsk-pki.mjs';
import {subtle, b64, x25519, X25519_BASE} from './pjsk-crypto.mjs';

// ---------- ECDH / signing helpers
async function ecdhP256() {
  const kp = await subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  return {pub, derive: async (peerRaw) => {
    const peer = await subtle.importKey('raw', peerRaw, {name: 'ECDH', namedCurve: 'P-256'}, false, []);
    return new Uint8Array(await subtle.deriveBits({name: 'ECDH', public: peer}, kp.privateKey, 256));
  }};
}
let rsaPkcs1 = null, rsaPss = null;
async function rsaKey(alg) {
  if (alg === 'pkcs1') { if (!rsaPkcs1) rsaPkcs1 = await subtle.importKey('pkcs8', b64(PKI.key), {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['sign']); return rsaPkcs1; }
  if (!rsaPss) rsaPss = await subtle.importKey('pkcs8', b64(PKI.key), {name: 'RSA-PSS', hash: 'SHA-256'}, false, ['sign']);
  return rsaPss;
}
async function signPkcs1(data) { return new Uint8Array(await subtle.sign('RSASSA-PKCS1-v1_5', await rsaKey('pkcs1'), data)); }
async function signPss(data) { return new Uint8Array(await subtle.sign({name: 'RSA-PSS', saltLength: 32}, await rsaKey('pss'), data)); }
let certDer = null;
function leafCertDer() { if (!certDer) certDer = b64(PKI.cert); return certDer; }

// ---------- TLS record constants

function x25519Keypair() {
  const priv = new Uint8Array(32); crypto.getRandomValues(priv);
  const pub = x25519(priv, X25519_BASE);
  return {pub, derive: async (peerRaw) => x25519(priv, peerRaw)};
}

// One TLS server connection: records in, records out, application data to onData.

export {ecdhP256, rsaKey, signPkcs1, signPss, leafCertDer, x25519Keypair};
