import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPartsLoader } from './lib/parts-loader.mjs';
import { transformGameText } from './lib/game-text.mjs';
import { WEBSITE_EXTENSION } from './lib/site-files.mjs';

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

function partsHtml({cache,total,dataFile,remove='loadingText.remove();'}) {
  return `<!doctype html><html><head><base href="https://cdn.example/"></head><body><div id="loading-text"></div>
<script>
var loadingText = document.querySelector("#loading-text");
    let totalBytes = 0;
    let loadedBytes = 0;

    async function fetchWithProgress(url) {
      const response = await fetch(url);
      const reader = response.body.getReader();
      let chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        let mbTotal = '${total}';
        loadingText.textContent = 'LOADING... ' + mbTotal;
      }
      return new Uint8Array(1).buffer;
    }

    async function mergeFiles(fileParts, cacheKey) {
      const cache = await caches.open("${cache}");
      const cachedResponse = await cache.match(cacheKey);
      if (cachedResponse) {
        const blob = await cachedResponse.blob();
        return URL.createObjectURL(blob);
      }
      const buffers = await Promise.all(fileParts.map(part => fetchWithProgress(part)));
      const mergedBlob = new Blob(buffers);
      const response = new Response(mergedBlob);
      await cache.put(cacheKey, response);
      return URL.createObjectURL(mergedBlob);
    }

    function getParts(file, start, end) {
      let parts = [];
      for (let i = start; i <= end; i++) parts.push(file + ".part" + i);
      return parts;
    }
    (async () => {
      const dataUrl = await mergeFiles(getParts("${dataFile}", 1, 2), "${dataFile.split('/').pop()}");
      const originalOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        if (url.includes("${dataFile.split('/').pop()}")) url = dataUrl;
        return originalOpen.call(this, method, url, ...rest);
      };
      ${remove}
    })();
    </script></body></html>`;
}

function runPatchedLoader(html, fetchImpl, {cachesImpl}={}) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const warnings = [], errors = [];
  let opened = null, instantiated = false, removed = false;
  const el = { textContent: '', isConnected: true, remove() { removed = true; } };
  function XMLHttpRequest() {}
  XMLHttpRequest.prototype.open = function (method, url) { opened = url; };
  const sandbox = {
    document: { querySelector: () => el },
    console: { warn: (...args) => warnings.push(args.join(' ')), error: (...args) => errors.push(args.join(' ')) },
    fetch: fetchImpl,
    caches: cachesImpl || { open: async () => ({ match: async () => null, put: async () => { throw new DOMException('Quota exceeded.', 'QuotaExceededError'); } }) },
    XMLHttpRequest,
    UnityLoader: { instantiate: () => { instantiated = true; new XMLHttpRequest().open('GET', 'Build/tabs.data.unityweb'); return {}; } },
    Blob, Response, ReadableStream, URL, DOMException, setTimeout, clearTimeout, Promise, Array, Math, Object, Error, JSON,
  };
  vm.runInNewContext(script, sandbox, { filename: 'parts-loader.js' });
  return { el, warnings, errors, get opened() { return opened; }, get instantiated() { return instantiated; }, get removed() { return removed; } };
}

const waitFor = async (check, ms = 1500) => {
  const start = Date.now();
  while (!check() && Date.now() - start < ms) await new Promise(resolve => setTimeout(resolve, 10));
};

test('TABS and FNAF loaders start when Cache Storage is full and fetch parts four at a time', async () => {
  const tabsSource = partsHtml({ cache: 'tabs-cache', total: '1746.00', dataFile: 'Build/tabs.data.unityweb', remove: 'var unityInstance = UnityLoader.instantiate("gameContainer", "Build/tabs.json");\n      loadingText.remove();' });
  const tabs = transformGameText(tabsSource, 'tabs', { repo: 'x', sha: 'y', files: { 'index.html': 1 } }, 'index.html');
  assert.ok(tabs.includes('async function fetchPartBlob(url)'), 'TABS loader was not patched');
  assert.ok(tabs.includes('UnityLoader.instantiate("gameContainer", "Build/tabs.txt")'));
  assert.ok(!tabs.includes('await cache.put(cacheKey, response)'));
  const fnafSource = partsHtml({ cache: 'intothepit-cache', total: '645.25', dataFile: 'Build/INTOTHEPIT.data' });
  const fnaf = transformGameText(fnafSource, 'fnaf-into-the-pit', { repo: 'x', sha: 'y', files: { 'index.html': 1 } }, 'index.html');
  assert.ok(fnaf.includes('async function fetchPartBlob(url)'), 'FNAF loader was not patched');
  let inFlight = 0, peak = 0;
  const run = runPatchedLoader(patchPartsLoader(tabsSource, { cacheName: 'tabs-cache', totalLabel: '1746.00' }), async (url) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise(resolve => setTimeout(resolve, 5));
    inFlight--;
    return new Response(new Blob(['part:' + url]));
  });
  await waitFor(() => run.instantiated);
  assert.equal(run.instantiated, true);
  assert.equal(run.removed, true);
  assert.ok(run.opened.startsWith('blob:'), 'XHR was not given the merged blob URL: ' + run.opened);
  assert.ok(peak > 1 && peak <= 4, 'expected at most four part fetches at once, got ' + peak);
  await waitFor(() => run.warnings.some(w => w.includes('not saved for later visits')));
  assert.ok(run.warnings.some(w => w.includes('not saved for later visits')));
  assert.deepEqual(run.errors, []);
});

test('split-file loaders show a clear error when a part cannot download', async () => {
  const source = partsHtml({ cache: 'intothepit-cache', total: '645.25', dataFile: 'Build/INTOTHEPIT.data' });
  const run = runPatchedLoader(patchPartsLoader(source, { cacheName: 'intothepit-cache', totalLabel: '645.25' }), async (url) => {
    if (url.endsWith('.part1')) return new Response('missing', { status: 404 });
    await new Promise(resolve => setTimeout(resolve, 25));
    return new Response(new Blob(['part:' + url]));
  });
  await waitFor(() => run.el.textContent.includes('Unable to load the game files'));
  assert.match(run.el.textContent, /Unable to load the game files: Download failed \(HTTP 404\)/);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.match(run.el.textContent, /Unable to load the game files/);
  assert.equal(run.instantiated, false);
  assert.equal(run.errors.length, 1);
});

test('Sally Face loader makes Cache Storage optional and reports download errors', () => {
  const html = fs.readFileSync(new URL('../ports/sally-face/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('async function fetchPartBlob(url)'));
  assert.ok(html.includes('cache.put(cacheKey, new Response(mergedBlob)).catch'));
  assert.ok(!html.includes('await cache.put(cacheKey, response)'));
  assert.ok(html.includes('Unable to load the game files'));
});

test('Hello Neighbor counts WebGL 2 fallback frames and retries failed data parts', () => {
  const html = fs.readFileSync(new URL('./extra-game-ports/hello-neighbor/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('(m.uewPresents | 0) || (m.uewFrameSeq | 0)'));
  assert.ok(html.includes('attempt >= 3'));
  assert.ok(!html.includes('const frames = (window.Module && Module.uewPresents) | 0;'));
});

test('tracked Unity .unityweb runtimes are copied into the published website', () => {
  for (const file of ['WebGLBuild.framework.js.unityweb', 'WebGLBuild.wasm.unityweb']) {
    const relative = 'ports/tcg-card-game/Build/' + file;
    assert.ok(WEBSITE_EXTENSION.test(relative), 'website file filter drops ' + relative);
    const stat = fs.statSync(new URL('../' + relative, import.meta.url));
    assert.ok(stat.size > 0 && stat.size <= 25 * 1024 * 1024, relative + ' does not fit the Pages file limit');
  }
});
