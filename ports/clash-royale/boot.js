// ARM32 boot adapter, Clash Royale copy: downloads come from Cache Storage (assets_store.js) and the game's files live in memory, filled from and saved to the account's cloud save (java_world.js); no IndexedDB.
// same AssetStore and page UI as ARM64; the guest ABI stays 32-bit.
const MB = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
const progressFor = (label, base, span) => m => {
  if (m.type === 'inflate') { UI.progress(base + span, label.replace('Downloading', 'Unpacking') + '…'); return; }
  UI.progress(base + span * (m.total ? m.have / m.total : 0),
    (m.type === 'retry' ? 'Connection lost, resuming… ' : label + ' ') + `${MB(m.have)} / ${MB(m.total)} MB`);
};
// Set environment before Emscripten builds libc's environ, rather than after
// createGame resolves (when changing the JS ENV object is already too late).
cfg.preRun = [() => {
  for (const entry of new URLSearchParams(location.search).getAll('env')) {
    const eq = entry.indexOf('=');
    cfg.ENV[eq < 0 ? entry : entry.slice(0, eq)] = eq < 0 ? '1' : entry.slice(eq + 1);
  }
}];
cfg.instantiateWasm = (imports, receive) => {
  (async () => {
    const response = await AssetStore.response('game.wasm', 'application/wasm', progressFor('Downloading game code', .02, .55));
    UI.progress(.58, 'Compiling game code…');
    const {instance, module} = await WebAssembly.instantiateStreaming(response, imports);
    receive(instance, module);
  })().catch(e => { console.error(e); UI.fail('Could not load the game code: ' + e.message); });
  return {};
};
window.boot = (async () => {
  try {
    UI.progress(.02, 'Loading game code…');
    const M = window.M = await createGame(cfg);
    window.Module = M;
    M.heap = () => new Uint8Array(M.wasmMemory.buffer);
    const base = M._rt_reserve();
    if (!base) throw new Error('guest memory reservation failed');
    const image = await AssetStore.bytes('image.bin', progressFor('Downloading game image', .6, .1));
    if (image.length !== M._rt_image_size()) throw new Error('guest image size does not match game code');
    M.heap().set(image, base);
    const assets = await AssetStore.openAssets(progressFor('Downloading game data', .7, .2));
    M.assets = assets.mount(M.FS);
    out(`[page] assets: ${assets.index.files.length} files (${assets.mode})`);
    const FS = M.FS, pkg = cfg.game.pkg || 'com.andwasm.app';
    const data = '/data/data/' + pkg;
    FS.mkdirTree(data);
    // no IndexedDB: the game's files live in memory and come from / go to this account's cloud save (java_world.js)
    for (const dir of cfg.game.dirs || ['files', 'cache', 'app_storage', 'shared_prefs'])
      FS.mkdirTree(data + '/' + dir);
    // Older ARM32 harnesses use these short paths. Both resolve into the same
    // package-specific persistent directory used by ARM64.
    FS.symlink(data + '/files', '/data/files');
    FS.symlink(data + '/cache', '/data/cache');
    FS.mkdirTree('/tmp');
    // per-game Java constants: new name tsarm32recomp-alpha.cfg, legacy andwasm.cfg fallback.
    // Written to the guest path the runtime reads (android.c prefers tsarm32recomp-alpha.cfg).
    try {
      for (const nm of ['tsarm32recomp-alpha.cfg', 'andwasm.cfg']) {
        const r = await fetch(nm);
        if (r.ok) { FS.writeFile('/tsarm32recomp-alpha.cfg', new Uint8Array(await r.arrayBuffer())); break; }
      }
    } catch (e) { /* optional engine settings */ }
    if (cfg.beforeMain) await cfg.beforeMain(M);   // per-game set-up that needs the file system (java_world.js)
    UI.progress(.96, 'Starting…');
    const result = M.callMain([]);
    if (result) throw new Error('Game startup failed (' + result + ')');
    UI.ready();
  } catch (e) { console.error(e); out('[page] ' + e.message + '\n' + (e.stack || ''), 'e'); UI.fail(e.message); throw e; }
})();
