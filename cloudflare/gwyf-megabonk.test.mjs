import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {needsGameIsolation} from './lib/isolation-page.mjs';
import {EXTRA_ORIGIN,STATIC_LIMIT} from './lib/static-plan.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root));
const text = file => read(file).toString('utf8');

const ports = [
  {wrapper: 'games/GambleWithYourFriends.html', port: 'gamble-with-your-friends'},
  {wrapper: 'games/Megabonk.html', port: 'megabonk'},
];

function walk(directory) {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

test('Gamble With Your Friends and Megabonk are framed from the hand-built port origin', () => {
  for (const {wrapper: file, port} of ports) {
    const wrapper = text(file);
    const origin = `${EXTRA_ORIGIN}/ports/${port}/`;
    assert.ok(wrapper.includes(`src="${origin}"`), file + ' frames ' + origin);
    assert.ok(wrapper.includes('allow="cross-origin-isolated; fullscreen; autoplay; gamepad"'), file + ' allows isolation and fullscreen');
    assert.ok(wrapper.includes('allowfullscreen'), file + ' allows fullscreen');
    assert.ok(wrapper.includes('target="_blank"'), file + ' can open the port on its own');
    assert.equal(needsGameIsolation(file, wrapper), true, file + ' needs isolation headers');
  }
  assert.equal(fs.existsSync(new URL('ports/gamble-with-your-friends', root)), false, 'old main-origin port is removed');
  assert.ok(text('games/GambleWithYourFriends.html').includes('https://dilldoe-gamefiles2.pages.dev/ports/gamble-with-your-friends/'));
  assert.ok(!text('games/GambleWithYourFriends.html').includes('Camzzz'));
});

test('both hand-built ports ship complete, static pages under the Pages file limit', () => {
  for (const {port} of ports) {
    const directory = new URL('cloudflare/extra-game-ports/' + port + '/', root).pathname;
    const files = walk(directory);
    assert.ok(files.length > 10, port + ' has its files');
    for (const file of files) {
      const stat = fs.lstatSync(file);
      assert.ok(stat.isFile(), port + ' contains only regular files: ' + path.relative(directory, file));
      assert.ok(stat.size > 0 && stat.size <= STATIC_LIMIT, port + ' file is within 25 MiB: ' + path.basename(file));
    }
    assert.ok(text('cloudflare/extra-game-ports/' + port + '/index.html').length > 1000, port + ' has an index.html');
    assert.ok(text('cloudflare/extra-game-ports/' + port + '/sw.js').includes('caches.open'), port + ' has a cache worker');
  }
  const gwyf = 'cloudflare/extra-game-ports/gamble-with-your-friends/';
  for (const file of ['Build/GWYF-Web.loader.js', 'Build/GWYF-Web.framework.js.unityweb', 'Build/GWYF-Web.data.unityweb.part0001', 'Build/GWYF-Web.wasm.unityweb.part0001', 'StreamingAssets/Master.bank.part0001', 'StreamingAssets/Master.strings.bank', 'TemplateData/split-files.js', 'TemplateData/canvas-size.js']) {
    assert.ok(fs.existsSync(new URL(gwyf + file, root)), 'missing ' + file);
  }
  const megabonk = 'cloudflare/extra-game-ports/megabonk/';
  for (const file of ['engine.js', 'engine_gfx.js', 'engine_gfx.wasm', 'player.js', 'gfx_worker.js', 'skins.js', 'manifest.json', 'd85abc677a5b1f412283442d.part', 'game/megabonk_data/level0.0']) {
    assert.ok(fs.existsSync(new URL(megabonk + file, root)), 'missing ' + file);
  }
  // dist-games2 publishes every extra port, and Pages stops a deployment above 20,000 files.
  assert.ok(walk(new URL('cloudflare/extra-game-ports/', root).pathname).length <= 20000, 'extra ports fit one Pages deployment');
});

test('both port pages show a loading bar and register their cache worker', () => {
  const gwyf = text('cloudflare/extra-game-ports/gamble-with-your-friends/index.html');
  assert.match(gwyf, /id="unity-loading-bar"/);
  assert.match(gwyf, /id="gwyf-fill"/);
  assert.match(gwyf, /id="gwyf-status"/);
  assert.match(gwyf, /Loading game… /);
  assert.match(gwyf, /navigator\.serviceWorker\.register\('sw\.js'\)/);
  assert.match(gwyf, /navigator\.storage\.persist/);
  assert.match(gwyf, /TemplateData\/split-files\.js/);
  assert.match(gwyf, /TemplateData\/canvas-size\.js/);

  const mega = text('cloudflare/extra-game-ports/megabonk/index.html');
  assert.match(mega, /id="overlay"/);
  assert.match(mega, /id="loader-fill"/);
  assert.match(mega, /id="status"/);
  assert.match(mega, /id="loader-detail"/);
  assert.match(mega, /MB of 555 MB/);
  assert.match(mega, /keeps loading the rest while you play/);
  assert.match(mega, /TOTAL=555000000/);
  assert.match(mega, /window\.fetch=function/);
  assert.match(mega, /__megaLoader\.finish\(\)/);
  assert.match(mega, /__megaLoader\.fail\(/);
  assert.match(mega, /navigator\.serviceWorker\.register\("sw\.js"\)/);
  assert.match(mega, /navigator\.storage\.persist/);
  assert.match(mega, /<script src="engine\.js"><\/script>/);
});

test('cache workers keep revisions apart and leave range requests to the browser', () => {
  const expected = {
    'gamble-with-your-friends': "const CACHE_PREFIX = 'dilldoe-gwyf-';",
    'megabonk': "const CACHE_PREFIX = 'dilldoe-megabonk-';",
  };
  for (const [port, prefix] of Object.entries(expected)) {
    const worker = text('cloudflare/extra-game-ports/' + port + '/sw.js');
    assert.ok(worker.includes(prefix), port + ' uses its own cache prefix');
    assert.match(worker, /CACHE_NAME = CACHE_PREFIX \+ 'v\d+'/);
    assert.match(worker, /self\.skipWaiting\(\)/);
    assert.match(worker, /self\.clients\.claim\(\)/);
    assert.match(worker, /caches\.keys\(\)/);
    assert.match(worker, /const copy = response\.clone\(\);/);
    assert.match(worker, /cache\.put\(request, copy\)/);
    assert.match(worker, /cache\.match\(request, \{ ignoreVary: true \}\)/);
    // A broken or full cache must fall back to the network instead of failing the request.
    assert.match(worker, /catch \(error\) \{ return null; \}/);
    assert.match(worker, /if \(!cache \|\| !response\.ok \|\| response\.status !== 200\) return;/);
    assert.match(worker, /request\.method !== 'GET'/);
    assert.match(worker, /url\.origin !== self\.location\.origin/);
    assert.match(worker, /request\.headers\.has\('range'\)/);
    assert.match(worker, /request\.mode === 'navigate'/);
  }
});

test('Megabonk has its library card, guide note and added date and both games have guides', () => {
  const library = text('games.html');
  assert.match(library, /<a href="games\/Megabonk\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/megabonk\.jpg" alt="Megabonk">\s*<\/div>\s*<div class="game-title">Megabonk<\/div>\s*<\/a>/);
  assert.match(library, /<a href="games\/GambleWithYourFriends\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="lazy" decoding="async" src="\/assets\/game-thumbnails\/gamblewithyourfriends\.jpg" alt="Gamble With Your Friends">\s*<\/div>\s*<div class="game-title">Gamble With Your Friends<\/div>\s*<\/a>/);
  assert.ok(read('assets/game-thumbnails/megabonk.jpg').length > 2000, 'Megabonk thumbnail exists');
  assert.ok(read('assets/game-thumbnails/gamblewithyourfriends.jpg').length > 2000, 'Gamble With Your Friends thumbnail exists');
  const guides = text('vercel/game-guides.mjs');
  assert.match(guides, /'Megabonk': \['Action', /);
  assert.match(guides, /'GambleWithYourFriends': \['Casual', /);
  assert.ok(JSON.parse(text('vercel/game-added.json'))['games/Megabonk.html']);
  assert.ok(JSON.parse(text('vercel/game-added.json'))['games/GambleWithYourFriends.html']);
});
