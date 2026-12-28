import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadJspiModule() {
  const source = fs.readFileSync(new URL('./extra-game-ports/alternate-watch/jspi.js', import.meta.url), 'utf8');
  const sandbox = {
    module: { exports: {} },
    exports: {},
    console,
    Response,
    WebAssembly,
    postMessage: undefined,
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(source, sandbox, { filename: 'jspi.js' });
  return sandbox.module.exports;
}

test('Alternate Watch plain wasm hook instantiates streamed, buffered and wrong-type responses', async () => {
  const { plainInstantiate } = loadJspiModule();
  const emptyWasm = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  const sources = [
    async () => new Response(emptyWasm, { headers: { 'Content-Type': 'application/wasm' } }),
    async () => new Response(emptyWasm, { headers: { 'Content-Type': 'text/plain' } }),
    async () => emptyWasm,
  ];
  for (const source of sources) {
    const result = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('wasm hook did not call done')), 5000);
      plainInstantiate(source)({ env: {} }, (instance, module) => {
        clearTimeout(timeout);
        resolve({ instance, module });
      });
    });
    assert.ok(result.instance instanceof WebAssembly.Instance);
    assert.ok(result.module instanceof WebAssembly.Module);
  }
});

test('Bowmasters opts into the Yandex SDK strip and ytgame stub', () => {
  const loader = fs.readFileSync(new URL('./public/assets/local-split-game-loader.js', import.meta.url), 'utf8');
  const page = fs.readFileSync(new URL('./public/ports/bowmasters/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes('data-platform-stub="ytgame"'));
  assert.ok(loader.includes('data:text\\/javascript;base64,'));
  assert.ok(loader.includes('window.ytgame={'));
  for (const method of ['loadData', 'saveData', 'firstFrameReady', 'gameReady', 'isAudioEnabled', 'getLanguage', 'sendScore']) {
    assert.ok(loader.includes(method), 'ytgame stub is missing ' + method);
  }
});

test('FNF embeds the Doki Doki Bad Ending game from a frameable host', () => {
  const html = fs.readFileSync(new URL('../games/FNF.html', import.meta.url), 'utf8');
  assert.ok(html.includes("frame.src='https://game.fnfhub.net/24870/'"));
  assert.ok(!html.includes('fnf.kdata1.com'));
  assert.ok(!html.includes('w8.snokido.com/games/'));
});
