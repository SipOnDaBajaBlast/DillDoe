'use strict';
function describeError(error) {
  return String((error && error.message) || error);
}
function reportFailure(label, error) {
  if (typeof console !== 'undefined' && console.error) console.error(label + ': ' + describeError(error));
  try {
    if (typeof postMessage === 'function') {
      postMessage({ t: 'log', lines: [label + ': ' + describeError(error)] });
      postMessage({ t: 'status', s: 'wasm load failed: ' + describeError(error) });
    }
  } catch (_) {}
}
async function instantiate(source, info) {
  const src = await source();
  if (typeof Response !== 'undefined' && src instanceof Response) {
    const type = src.headers.get('content-type') || '';
    if (typeof WebAssembly.instantiateStreaming === 'function' && /^application\/wasm\b/i.test(type)) {
      try {
        return await WebAssembly.instantiateStreaming(src, info);
      } catch (error) {
        if (src.bodyUsed) throw error;
      }
    }
    return WebAssembly.instantiate(await src.arrayBuffer(), info);
  }
  return WebAssembly.instantiate(src, info);
}
function start(label, source, info, finish) {
  (async () => finish(await instantiate(source, info)))().catch(error => reportFailure(label, error));
}
function jspiInstantiate(source) {
  return (info, done) => {
    const env = Object.assign({}, info.env, { js_yield: new WebAssembly.Suspending(info.env.js_yield) });
    const imports = { env, wasi_snapshot_preview1: env };
    start('JSPI instantiate failed', source, imports, res => {
      const exp = Object.assign({}, res.instance.exports, { boot: WebAssembly.promising(res.instance.exports.boot) });
      done({ exports: exp });
    });
    return {};
  };
}
// Without WebGPU/JSPI the engine still needs to instantiate the same wasm bytes. If this hook is missing,
// Emscripten fetches port.wasm from the port directory, where only the split CDN chunks exist (HTTP 404).
function plainInstantiate(source) {
  return (info, done) => {
    start('WASM instantiate failed', source, info, res => done(res.instance, res.module));
    return {};
  };
}
module.exports = { jspiInstantiate, plainInstantiate };
