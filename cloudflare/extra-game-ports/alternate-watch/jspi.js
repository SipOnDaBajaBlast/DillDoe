'use strict';
function jspiInstantiate(source) {
  return (info, done) => {
    const env = Object.assign({}, info.env, { js_yield: new WebAssembly.Suspending(info.env.js_yield) });
    const imports = { env, wasi_snapshot_preview1: env };
    (async () => {
      const src = await source();
      const res = typeof Response !== 'undefined' && src instanceof Response ? await WebAssembly.instantiateStreaming(src, imports) : await WebAssembly.instantiate(src, imports);
      const exp = Object.assign({}, res.instance.exports, { boot: WebAssembly.promising(res.instance.exports.boot) });
      done({ exports: exp });
    })().catch(e => { (typeof console !== 'undefined' ? console : { error() {} }).error('JSPI instantiate failed:', e); throw e; });
    return {};
  };
}
// Without WebGPU/JSPI the engine still needs to instantiate the same wasm bytes. If this hook is missing,
// Emscripten fetches port.wasm from the port directory, where only the split CDN chunks exist (HTTP 404).
function plainInstantiate(source) {
  return (info, done) => {
    (async () => {
      const src = await source();
      const res = typeof Response !== 'undefined' && src instanceof Response ? await WebAssembly.instantiateStreaming(src, info) : await WebAssembly.instantiate(src, info);
      done(res.instance, res.module);
    })().catch(e => { (typeof console !== 'undefined' ? console : { error() {} }).error('WASM instantiate failed:', e); throw e; });
    return {};
  };
}
module.exports = { jspiInstantiate, plainInstantiate };
