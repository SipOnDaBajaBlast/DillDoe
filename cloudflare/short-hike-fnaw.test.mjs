import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {needsGameIsolation} from './lib/isolation-page.mjs';
import {EXTRA_ORIGIN,STATIC_LIMIT} from './lib/static-plan.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root));
const text = file => read(file).toString('utf8');

const ports = [
  {wrapper: 'games/AShortHike.html', port: 'a-short-hike', title: 'A Short Hike'},
  {wrapper: 'games/FiveNightsAtWarios.html', port: 'five-nights-at-warios', title: "Five Nights at Wario's"},
];
const ash = 'cloudflare/extra-game-ports/a-short-hike/';
const fnaw = 'cloudflare/extra-game-ports/five-nights-at-warios/';

function walk(directory) {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

// Reads the width and height from a baseline or progressive JPEG.
function jpegSize(buffer) {
  assert.deepEqual([...buffer.subarray(0, 3)], [0xff, 0xd8, 0xff], 'not a JPEG');
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    const marker = buffer[offset + 1];
    const length = buffer.readUInt16BE(offset + 2);
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      return {height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7)};
    }
    offset += 2 + length;
  }
  throw new Error('JPEG size marker not found');
}

test('A Short Hike and Five Nights at Wario\'s are framed from the hand-built port origin', () => {
  for (const {wrapper: file, port, title} of ports) {
    const wrapper = text(file);
    const origin = `${EXTRA_ORIGIN}/ports/${port}/`;
    assert.ok(wrapper.includes(`src="${origin}"`), file + ' frames ' + origin);
    assert.ok(wrapper.includes(`title="${title}"`), file + ' names the frame');
    assert.ok(wrapper.includes('allow="cross-origin-isolated; fullscreen; autoplay; gamepad"'), file + ' allows isolation and fullscreen');
    assert.ok(wrapper.includes('allowfullscreen'), file + ' allows fullscreen');
    assert.ok(wrapper.includes('target="_blank"'), file + ' can open the port on its own');
    assert.equal(needsGameIsolation(file, wrapper), true, file + ' needs isolation headers');
  }
});

test('both new ports ship complete under the Pages file limits', () => {
  for (const {port} of ports) {
    const directory = new URL('cloudflare/extra-game-ports/' + port + '/', root).pathname;
    const files = walk(directory);
    assert.ok(files.length > 4, port + ' has its files');
    for (const file of files) {
      const stat = fs.lstatSync(file);
      assert.ok(stat.isFile(), port + ' contains only regular files: ' + path.relative(directory, file));
      assert.ok(stat.size > 0 && stat.size <= STATIC_LIMIT, port + ' file is within 25 MiB: ' + path.basename(file));
    }
    assert.ok(text('cloudflare/extra-game-ports/' + port + '/index.html').length > 1000, port + ' has an index.html');
  }
  // A Short Hike is a Unity WebGL build whose 28 MB data file is gzip data split over two plain part files.
  for (const file of ['Build/AShortHike-Web.loader.js', 'Build/AShortHike-Web.framework.js.unityweb', 'Build/AShortHike-Web.wasm.unityweb', 'Build/AShortHike-Web.data.unityweb.part1', 'Build/AShortHike-Web.data.unityweb.part2', 'StreamingAssets/aa/catalog.json', 'StreamingAssets/aa/settings.json', 'TemplateData/style.css']) {
    assert.ok(fs.existsSync(new URL(ash + file, root)), 'missing ' + file);
  }
  const dataSize = fs.statSync(new URL(ash + 'Build/AShortHike-Web.data.unityweb.part1', root)).size + fs.statSync(new URL(ash + 'Build/AShortHike-Web.data.unityweb.part2', root)).size;
  assert.equal(dataSize, 28236590, 'the two data parts add up to the size the page declares');
  const ashPage = text(ash + 'index.html');
  assert.match(ashPage, /"Build\/AShortHike-Web\.data\.unityweb": \{"parts": 2, "size": 28236590, "hash": "61b2ba1844114064", "gzip": true\}/);
  assert.ok(!fs.existsSync(new URL(ash + 'single.html', root)), 'the unrelated single.html page is not published');

  // Five Nights at Wario's is one 32 MB HTML file split into two parts; the manifest names each part and its size.
  const manifest = JSON.parse(text(fnaw + 'game.html.parts.json'));
  assert.equal(manifest.parts.length, 2, 'the game ships as two parts');
  const pieces = [];
  let total = 0;
  for (const item of manifest.parts) {
    const bytes = read(fnaw + item.url);
    assert.equal(bytes.length, item.size, 'part size matches the manifest: ' + item.url);
    assert.ok(bytes.length <= STATIC_LIMIT, 'part is within 25 MiB: ' + item.url);
    total += item.size;
    pieces.push(bytes);
  }
  assert.equal(total, manifest.size, 'part sizes add up to the game size');
  const game = Buffer.concat(pieces);
  assert.equal(createHash('sha256').update(game).digest('hex').slice(0, 16), manifest.version, 'version is the hash of the joined game file');
  const gameText = game.toString('utf8');
  assert.match(gameText.slice(0, 200), /^<!DOCTYPE html>/, 'joined file is the converted game page');
  assert.ok(gameText.includes('id="gamedata"') && gameText.includes('id="assets"'), 'joined file has the game data and assets');
  assert.ok(text(fnaw + 'sw.js').includes('caches.open'), 'port has a cache worker');
  assert.ok(!/https?:\/\//.test(gameText.slice(0, 4000)), 'the game start screen has no external URLs');
  // dist-games2 publishes every extra port, and Pages stops a deployment above 20,000 files.
  assert.ok(walk(new URL('cloudflare/extra-game-ports/', root).pathname).length <= 20000, 'extra ports fit one Pages deployment');
});

test('the Five Nights at Wario\'s page joins its parts with a loading bar and registers its cache worker', () => {
  const page = text(fnaw + 'index.html');
  assert.match(page, /id="loader"/);
  assert.match(page, /id="loader-fill"/);
  assert.match(page, /id="loader-status"/);
  assert.match(page, /id="loader-detail"/);
  assert.match(page, /MB of 32 MB/);
  assert.match(page, /var TOTAL = 31935328;/);
  assert.match(page, /navigator\.serviceWorker\.register\("sw\.js"\)/);
  assert.match(page, /navigator\.storage\.persist/);
  assert.match(page, /WwwWario/);
  assert.match(page, /IordBeerus/);
  // The parts load by the version in the manifest (so the cache worker keeps revisions apart) and must arrive complete.
  assert.match(page, /fetch\('game\.html\.parts\.json', \{ cache: 'no-store' \}\)/);
  assert.match(page, /part\.url \+ '\?v=' \+ encodeURIComponent\(manifest\.version \|\| '1'\)/);
  assert.match(page, /if \(got !== part\.size\) throw new Error/);
  // The joined file replaces this page in place, so the address and the saved progress stay the same.
  assert.match(page, /document\.open\(\);/);
  assert.match(page, /document\.write\(html\);/);
  assert.match(page, /document\.close\(\);/);
  assert.match(page, /The game files could not load\./);
  assert.ok(!/https?:\/\//.test(page), 'index.html has no external URLs');
});

test('the Five Nights at Wario\'s cache worker keeps revisions apart and leaves range requests to the browser', () => {
  const worker = text(fnaw + 'sw.js');
  assert.ok(worker.includes("const CACHE_PREFIX = 'dilldoe-fnaw-';"), 'uses its own cache prefix');
  assert.match(worker, /CACHE_NAME = CACHE_PREFIX \+ 'v\d+'/);
  assert.match(worker, /self\.skipWaiting\(\)/);
  assert.match(worker, /self\.clients\.claim\(\)/);
  assert.match(worker, /caches\.keys\(\)/);
  assert.match(worker, /const copy = response\.clone\(\);/);
  assert.match(worker, /cache\.put\(request, copy\)/);
  assert.match(worker, /cache\.match\(request, \{ ignoreVary: true \}\)/);
  assert.match(worker, /catch \(error\) \{ return null; \}/);
  assert.match(worker, /if \(!cache \|\| !response\.ok \|\| response\.status !== 200\) return;/);
  assert.match(worker, /request\.method !== 'GET'/);
  assert.match(worker, /url\.origin !== self\.location\.origin/);
  assert.match(worker, /request\.headers\.has\('range'\)/);
  assert.match(worker, /request\.mode === 'navigate'/);
});

test('both new games have library cards, real screenshots or artwork as covers, guide notes and added dates', () => {
  const library = text('games.html');
  assert.match(library, /<a href="games\/FiveNightsAtWarios\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/five-nights-at-warios\.jpg" alt="Five Nights at Wario's">\s*<\/div>\s*<div class="game-title">Five Nights at Wario's<\/div>\s*<\/a>/);
  assert.match(library, /<a href="games\/AShortHike\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/a-short-hike\.jpg" alt="A Short Hike">\s*<\/div>\s*<div class="game-title">A Short Hike<\/div>\s*<\/a>/);

  // Covers are real pictures: the linked Minecraft Rust screenshot, the official A Short Hike key art and a capture of the
  // Five Nights at Wario's title screen from the running port (no generated images).
  const rust = read('assets/game-thumbnails/minecraft-rust.jpg');
  assert.deepEqual(jpegSize(rust), {width: 1280, height: 720});
  assert.ok(rust.length > 40000, 'Minecraft Rust cover exists');
  const hike = read('assets/game-thumbnails/a-short-hike.jpg');
  assert.deepEqual(jpegSize(hike), {width: 460, height: 215});
  assert.ok(hike.length > 40000, 'A Short Hike cover exists');
  const wario = read('assets/game-thumbnails/five-nights-at-warios.jpg');
  assert.deepEqual(jpegSize(wario), {width: 1280, height: 598});
  assert.ok(wario.length > 40000, 'Five Nights at Wario\'s cover exists');

  const guides = text('vercel/game-guides.mjs');
  assert.match(guides, /'AShortHike': \['Adventure', /);
  assert.match(guides, /'FiveNightsAtWarios': \['Horror', /);
  const added = JSON.parse(text('vercel/game-added.json'));
  assert.ok(added['games/AShortHike.html'], 'A Short Hike has an added date');
  assert.ok(added['games/FiveNightsAtWarios.html'], 'Five Nights at Wario\'s has an added date');
});

test('Minecraft (v26) is renamed Minecraft Eaglecraft and keeps its guide and play page', () => {
  const library = text('games.html');
  assert.ok(library.includes('<div class="game-title">Minecraft Eaglecraft (JAVA 1.20.1)</div>'), 'card shows the new name');
  assert.ok(!library.includes('Minecraft (v26)'), 'the old card name is gone');
  assert.match(library, /<a href="games\/wasm-gc 1\.20\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="lazy" decoding="async" src="\/assets\/game-thumbnails\/wasm-gc-1-20\.jpg" alt="Minecraft Eaglecraft \(JAVA 1\.20\.1\)">/);
  // The guide and play pages take their title from the card, and the guide entry is still keyed by the same slug.
  assert.match(text('vercel/game-guides.mjs'), /'wasm-gc 1\.20': \['Sandbox', /);
  assert.ok(fs.existsSync(new URL('games/wasm-gc 1.20.html', root)), 'the game page stays in place');
});

test('the live check proves both new ports serve raw part files with isolation headers', () => {
  const verify = text('cloudflare/verify-published.mjs');
  assert.match(verify, /ports\/a-short-hike\/Build\/AShortHike-Web\.data\.unityweb\.part1/);
  assert.match(verify, /A Short Hike data part is sent with Content-Encoding/);
  assert.match(verify, /ports\/five-nights-at-warios\/game\.html\.parts\.json/);
  assert.match(verify, /Five Nights at Wario\\'s part is sent with Content-Encoding/);
});
