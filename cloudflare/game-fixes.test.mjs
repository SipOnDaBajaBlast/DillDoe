import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPartsLoader, patchTabsLoader, patchSiteHtml } from './lib/parts-loader.mjs';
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

function loaderScript(html, anchor) {
  for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    if (match[1].includes(anchor)) return match[1];
  }
  throw new Error('Inline loader script not found for ' + anchor);
}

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

function runPatchedLoader(html, fetchImpl, {cachesImpl, dataFile='Build/INTOTHEPIT.data'}={}) {
  const script = loaderScript(html, 'async function fetchPartBlob');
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
    UnityLoader: { instantiate: () => { instantiated = true; new XMLHttpRequest().open('GET', dataFile); return {}; } },
    Blob, Response, ReadableStream, URL, DOMException, setTimeout, clearTimeout, Promise, Array, Math, Object, Error, JSON,
  };
  vm.runInNewContext(script, sandbox, { filename: 'parts-loader.js' });
  return { el, warnings, errors, get opened() { return opened; }, get instantiated() { return instantiated; }, get removed() { return removed; } };
}

function tabsReeyukiHtml() {
  const script = [
    '        const base = "";',
    '        const dC = 78, wC = 3;',
    '        let u, n = 0, t = dC + wC, blobs = {};',
    '        const up = (v, m) => {',
    "            document.getElementById('l').innerText = m + \"... \" + Math.round(v * 100) + \"%\";",
    '        };',
    '        async function fetchWithRetry(url, options = {}, retries = 3, delay = 1000) {',
    '            for (let attempt = 0; attempt <= retries; attempt++) {',
    '                try {',
    '                    const response = await fetch(url, options);',
    '                    if (!response.ok) throw new Error(`HTTP ${response.status}`);',
    '                    return response;',
    '                } catch (err) {',
    '                    if (attempt === retries) throw err;',
    '                    await new Promise(res => setTimeout(res, delay * (attempt + 1)));',
    '                }',
    '            }',
    '        }',
    '        const ld = async (s, c) => {',
    '            const r = await Promise.all([...Array(c)].map(async (_, i) => {',
    '                const url = base + "Build/tabs." + s + (i < 10 ? "0" + i : i);',
    '                const x = await fetchWithRetry(url);',
    '                const a = await x.arrayBuffer();',
    '                n++;',
    '                up(n / t, "Loading assets");',
    '                return a;',
    '            }));',
    '            return new Blob(r).arrayBuffer();',
    '        };',
    '        const shim = () => {',
    '            const ox = XMLHttpRequest.prototype.open, sx = XMLHttpRequest.prototype.send;',
    '            XMLHttpRequest.prototype.open = function (m, url) { this._u = url; return ox.apply(this, arguments); };',
    '            XMLHttpRequest.prototype.send = function () {',
    '                const p = new URL(this._u, window.location.href).pathname;',
    '                for (const k in blobs) if (p.endsWith(k)) {',
    '                    setTimeout(() => {',
    "                        Object.defineProperty(this, 'status', { value: 200 });",
    "                        Object.defineProperty(this, 'readyState', { value: 4 });",
    "                        Object.defineProperty(this, 'response', { value: blobs[k] });",
    "                        this.dispatchEvent(new Event('load'));",
    '                    }, 1);',
    '                    return;',
    '                }',
    '                return sx.apply(this, arguments);',
    '            };',
    '        };',
    '        (async () => {',
    '            const [dB, wB] = await Promise.all([ld("data", dC), ld("wasm", wC)]);',
    '            blobs["tabs.data.unityweb"] = dB;',
    '            blobs["tabs.wasm.code.unityweb"] = wB;',
    '            shim();',
    '            u = UnityLoader.instantiate("u", base + "Build/tabs.json", {',
    '                onProgress: (inst, v) => {',
    '                    if (v < 1) up(v, "Initializing");',
    "                    else document.getElementById('l').style.display = 'none';",
    '                }',
    '            });',
    '        })();',
  ].join('\n');
  return `<!DOCTYPE html><html><head><base href="https://cdn.example/"><script src="Build/UnityLoader.js"></script></head><body><div id="l">Loading assets... 0%</div><div id="f"></div><div id="u"></div><script>\n${script}\n    </script></body></html>`;
}

function runTabsLoader(html, fetchImpl) {
  const script = loaderScript(html, 'const ld = async');
  const warnings = [], errors = [], xhrs = [];
  const label = { innerText: '', textContent: '', style: { display: 'block' } };
  let instantiated = false, config = null;
  function XMLHttpRequest() {}
  XMLHttpRequest.prototype.open = function (method, url) { this._u = url; };
  XMLHttpRequest.prototype.send = function () {};
  XMLHttpRequest.prototype.dispatchEvent = function () {};
  const sandbox = {
    window: { location: { href: 'https://dilldoe-games.pages.dev/ports/tabs/index.html' } },
    document: { getElementById: id => id === 'l' ? label : null },
    console: { warn: (...args) => warnings.push(args.join(' ')), error: (...args) => errors.push(args.join(' ')), log: () => {} },
    fetch: fetchImpl,
    XMLHttpRequest,
    Event: class Event { constructor(type) { this.type = type; } },
    UnityLoader: { instantiate: (container, cfg, options) => {
      instantiated = true; config = cfg;
      for (const name of ['tabs.data.unityweb', 'tabs.wasm.code.unityweb']) {
        const x = new XMLHttpRequest();
        x.open('GET', 'https://dilldoe-games.pages.dev/ports/tabs/Build/' + name);
        x.send();
        xhrs.push(x);
      }
      if (options && typeof options.onProgress === 'function') options.onProgress({}, 1);
      return { SetFullscreen() {} };
    } },
    Blob, Response, ReadableStream, URL, DOMException, Promise, Array, Math, Object, Error, JSON,
    setTimeout: fn => setTimeout(fn, 0), clearTimeout, TextDecoder,
  };
  vm.runInNewContext(script, sandbox, { filename: 'tabs-loader.js' });
  return { label, warnings, errors, xhrs, get instantiated() { return instantiated; }, get config() { return config; } };
}

function runSallyFaceLoader(html, fetchImpl) {
  const script = loaderScript(html, 'var loadingText');
  const elements = {};
  for (const sel of ['#loading-text', '#unity-container', '#unity-canvas', '#unity-loading-bar', '#unity-progress-bar-full', '#unity-warning']) {
    elements[sel] = { textContent: '', isConnected: true, style: {}, remove() { this.isConnected = false; } };
  }
  const warnings = [], errors = [];
  let appendedScript = null, config = null;
  function XMLHttpRequest() {}
  XMLHttpRequest.prototype.open = function (method, url) { this.url = url; };
  const sandbox = {
    document: {
      querySelector: sel => elements[sel] || null,
      createElement: tag => { appendedScript = { tag, src: '', style: {} }; return appendedScript; },
      getElementsByTagName: () => [{}],
      body: { appendChild: el => { if (el === appendedScript && typeof el.onload === 'function') el.onload(); } },
    },
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' },
    console: { warn: (...args) => warnings.push(args.join(' ')), error: (...args) => errors.push(args.join(' ')) },
    fetch: fetchImpl,
    caches: { open: async () => ({ match: async () => null, put: async () => { throw new DOMException('Quota exceeded.', 'QuotaExceededError'); } }) },
    createUnityInstance: (canvas, cfg, progress) => { config = cfg; progress(1); return Promise.resolve({ setFullscreen() {} }); },
    alert: () => {},
    XMLHttpRequest, Blob, Response, ReadableStream, URL, DOMException, setTimeout, clearTimeout, Promise, Array, Math, Object, Error, JSON,
  };
  vm.runInNewContext(script, sandbox, { filename: 'sally-face-loader.js' });
  return { elements, warnings, errors, get appendedScript() { return appendedScript; }, get config() { return config; } };
}

const waitFor = async (check, ms = 1500) => {
  const start = Date.now();
  while (!check() && Date.now() - start < ms) await new Promise(resolve => setTimeout(resolve, 10));
};

test('FNAF split-file loader starts when Cache Storage is full and fetches parts four at a time', async () => {
  const fnafSource = partsHtml({ cache: 'intothepit-cache', total: '645.25', dataFile: 'Build/INTOTHEPIT.data', remove: 'var unityInstance = UnityLoader.instantiate("gameContainer", "Build/INTOTHEPIT.data");\n      loadingText.remove();' });
  const fnaf = transformGameText(fnafSource, 'fnaf-into-the-pit', { repo: 'x', sha: 'y', files: { 'index.html': 1 } }, 'index.html');
  assert.ok(fnaf.includes('async function fetchPartBlob(url)'), 'FNAF loader was not patched');
  assert.ok(fnaf.includes('failure.httpStatus = response.status;'));
  let inFlight = 0, peak = 0;
  const run = runPatchedLoader(patchPartsLoader(fnafSource, { cacheName: 'intothepit-cache', totalLabel: '645.25' }), async (url) => {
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

test('split-file part loader retries a failed part before starting', async () => {
  const source = partsHtml({ cache: 'intothepit-cache', total: '645.25', dataFile: 'Build/INTOTHEPIT.data', remove: 'var unityInstance = UnityLoader.instantiate("gameContainer", "Build/INTOTHEPIT.data");\n      loadingText.remove();' });
  const calls = new Map();
  const run = runPatchedLoader(patchPartsLoader(source, { cacheName: 'intothepit-cache', totalLabel: '645.25' }), async (url) => {
    const n = (calls.get(url) || 0) + 1; calls.set(url, n);
    if (url.endsWith('.part1') && n === 1) return new Response('busy', { status: 503 });
    return new Response(new Blob(['part:' + url]));
  });
  await waitFor(() => run.instantiated, 3000);
  assert.equal(run.instantiated, true);
  assert.equal(calls.get('Build/INTOTHEPIT.data.part1'), 2);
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

test('TABS port streams Reeyuki chunks four at a time, retries a failed chunk, and reads the .txt config', async () => {
  const source = tabsReeyukiHtml();
  const patched = patchTabsLoader(source);
  assert.ok(patched.includes('await x.blob()'));
  assert.ok(patched.includes('Math.min(4, c)'));
  const viaGame = transformGameText(source, 'tabs', { repo: 'x', sha: 'y', files: { 'index.html': 1 } }, 'index.html');
  assert.ok(viaGame.includes('UnityLoader.instantiate("u", base + "Build/tabs.txt", {'));
  assert.ok(!viaGame.includes('Build/tabs.json'));
  assert.ok(!/<base\b/i.test(viaGame));
  const active = { data: 0, wasm: 0 };
  let dataPeak = 0, wasmPeak = 0, peak = 0, calls = 0, retried = 0;
  const run = runTabsLoader(patched, async (url) => {
    calls++;
    const match = url.match(/tabs\.(data|wasm)(\d+)$/);
    const kind = match[1];
    active[kind]++; dataPeak = Math.max(dataPeak, active.data); wasmPeak = Math.max(wasmPeak, active.wasm); peak = Math.max(peak, active.data + active.wasm);
    try {
      await new Promise(resolve => setTimeout(resolve, 2));
      if (kind === 'data' && match[2] === '05' && !retried) { retried++; return new Response('busy', { status: 503 }); }
      return new Response(new Blob([(kind === 'wasm' ? 'W' : 'D') + Number(match[2]) + '|']));
    } finally { active[kind]--; }
  });
  await waitFor(() => run.xhrs.length === 2 && run.xhrs.every(x => x.response), 3000);
  const decoder = new TextDecoder();
  assert.equal(run.instantiated, true);
  assert.equal(run.config, 'Build/tabs.txt');
  assert.equal(decoder.decode(run.xhrs[0].response), Array.from({ length: 78 }, (_, i) => 'D' + i + '|').join(''));
  assert.equal(decoder.decode(run.xhrs[1].response), 'W0|W1|W2|');
  assert.equal(run.label.style.display, 'none');
  assert.equal(retried, 1);
  assert.equal(calls, 82);
  assert.ok(dataPeak > 1 && dataPeak <= 4, 'expected at most four data fetches at once, got ' + dataPeak);
  assert.ok(wasmPeak <= 4, 'expected at most four wasm fetches at once, got ' + wasmPeak);
  assert.ok(peak <= 8);
  assert.deepEqual(run.errors, []);
});

test('TABS chunk loader shows a clear error when a chunk still fails after retries', async () => {
  let failedCalls = 0;
  const run = runTabsLoader(patchTabsLoader(tabsReeyukiHtml()), async (url) => {
    if (url.endsWith('tabs.data03')) { failedCalls++; return new Response('missing', { status: 404 }); }
    const match = url.match(/tabs\.(data|wasm)(\d+)$/);
    return new Response(new Blob([(match[1] === 'wasm' ? 'W' : 'D') + Number(match[2]) + '|']));
  });
  await waitFor(() => run.label.textContent.includes('Unable to load the game files'), 3000);
  assert.match(run.label.textContent, /Unable to load the game files: HTTP 404/);
  assert.equal(run.instantiated, false);
  assert.equal(failedCalls, 4);
  assert.equal(run.errors.length, 1);
});

test('Sally Face loader is generated from the shared part loader and works when Cache Storage is full', async () => {
  const original = fs.readFileSync(new URL('../ports/sally-face/index.html', import.meta.url), 'utf8');
  assert.ok(!original.includes('fetchPartBlob'), 'Sally Face should not keep its own copy of the shared loader');
  const html = patchSiteHtml('ports/sally-face/index.html', original);
  assert.ok(html.includes('async function fetchPartBlob(url)'));
  assert.ok(html.includes('cache.put(cacheKey, new Response(mergedBlob)).catch'));
  assert.ok(!html.includes('await cache.put(cacheKey, response)'));
  assert.ok(html.includes('Unable to load the game files'));
  const run = runSallyFaceLoader(html, async url => new Response(new Blob(['x:' + url])));
  await waitFor(() => !run.elements['#loading-text'].isConnected && run.warnings.length > 0, 2500);
  assert.ok(run.config, 'Sally Face did not reach createUnityInstance');
  assert.ok(run.config.dataUrl.startsWith('blob:'));
  assert.ok(run.config.codeUrl.startsWith('blob:'));
  assert.equal(run.elements['#unity-loading-bar'].style.display, 'none');
  assert.equal(run.elements['#unity-progress-bar-full'].style.width, '100%');
  assert.ok(run.warnings.some(w => w.includes('not saved for later visits')));
  assert.deepEqual(run.errors, []);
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
