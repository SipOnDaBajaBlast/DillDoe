import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {needsGameIsolation} from './lib/isolation-page.mjs';
import {EXTRA_ORIGIN,STATIC_LIMIT} from './lib/static-plan.mjs';
import {EXTRA_PORT_HEADERS,CATALOG_COMPRESSED_HEADERS} from './static-games.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root));
const text = file => read(file).toString('utf8');
const port = 'cloudflare/extra-game-ports/minecraft-rust/';

function walk(directory) {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

test('Minecraft Rust Edition is framed from the hand-built port origin', () => {
  const wrapper = text('games/MinecraftRust.html');
  const origin = `${EXTRA_ORIGIN}/ports/minecraft-rust/`;
  assert.ok(wrapper.includes(`src="${origin}"`), 'wrapper frames ' + origin);
  assert.ok(wrapper.includes('allow="cross-origin-isolated; fullscreen; autoplay; gamepad"'), 'wrapper allows isolation and fullscreen');
  assert.ok(wrapper.includes('allowfullscreen'));
  assert.ok(wrapper.includes('target="_blank"'));
  assert.equal(needsGameIsolation('games/MinecraftRust.html', wrapper), true);
});

test('the Minecraft Rust port ships complete under the Pages file limit', () => {
  const directory = new URL(port, root).pathname;
  const files = walk(directory);
  assert.ok(files.length > 800, 'port has its files');
  for (const file of files) {
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile(), 'port contains only regular files: ' + path.relative(directory, file));
    assert.ok(stat.size > 0 && stat.size <= STATIC_LIMIT, 'port file is within 25 MiB: ' + path.basename(file));
  }
  assert.ok(text(port + 'index.html').length > 1000, 'port has an index.html');
  assert.ok(text(port + 'sw.js').includes('caches.open'), 'port has a cache worker');
  assert.ok(!fs.existsSync(new URL(port + 'serve.py', root)), 'local Python server is not published');
  const build = JSON.parse(text(port + 'build.json'));
  for (const file of ['pkg/horizon-client_bg.wasm.gz', 'fs/boot.tar.gz', 'pkg/horizon-client.js', 'main.js', 'worker.js', 'fs/manifest.txt']) {
    assert.ok(fs.existsSync(new URL(port + file, root)), 'missing ' + file);
    assert.ok(build[file], 'build.json has a hash for ' + file);
  }
  assert.ok(fs.existsSync(new URL(port + 'pkg/snippets/horizon-os-37ecb54e3a5aa2ab/inline0.js', root)), 'missing wasm glue snippets');
  // Every resource pack and loose resource the manifest names is hosted, so worlds can load them.
  const manifest = text(port + 'fs/manifest.txt').split('\n').filter(Boolean);
  assert.ok(manifest.length > 6000);
  const packs = new Set();
  let loose = 0;
  for (const line of manifest) {
    const [name, size, pack] = line.split('\t');
    if (pack) {
      const file = path.resolve(directory, 'fs/res', pack.split('?')[0]);
      packs.add(file);
      assert.ok(fs.existsSync(file), 'missing pack ' + pack);
    } else if (fs.existsSync(path.join(directory, 'fs/res', name))) {
      loose++;
      assert.equal(fs.statSync(path.join(directory, 'fs/res', name)).size, Number(size), 'size matches for ' + name);
    }
  }
  assert.ok(packs.size >= 320, 'all resource packs are present');
  assert.ok(loose >= 499, 'all loose resources are present');
  // dist-games2 publishes every extra port, and Pages stops a deployment above 20,000 files.
  assert.ok(walk(new URL('cloudflare/extra-game-ports/', root).pathname).length <= 20000, 'extra ports fit one Pages deployment');
});

test('the port page shows a loading bar, saves files and registers its cache worker', () => {
  const page = text(port + 'index.html');
  assert.match(page, /id="loader"/);
  assert.match(page, /id="loader-fill"/);
  assert.match(page, /id="loader-status"/);
  assert.match(page, /id="loader-detail"/);
  assert.match(page, /MB of 35 MB/);
  assert.match(page, /var TOTAL = 34500000;/);
  assert.match(page, /window\.fetch = function/);
  assert.match(page, /navigator\.serviceWorker\.register\("sw\.js"\)/);
  assert.match(page, /navigator\.storage\.persist/);
  assert.match(page, /Aunavvi and Eric Larpman/);
  // The upstream bootstrap stays, so main.js loads by its content hash.
  assert.match(page, /fetch\("build\.json", \{ cache: "no-store" \}\)/);
  assert.match(page, /globalThis\.horizonBuild = files;/);
  // Only the files the bar counts are streamed through the byte counter; the background packs pass straight through.
  assert.match(page, /fs\\\/boot\\.tar\\.gz\|fs\\\/manifest\\.txt/);
  // A website visit saves worlds in browser storage instead of stopping on the folder prompt first.
  const main = text(port + 'main.js');
  assert.match(main, /if \(!\["localhost", "127\.0\.0\.1", "::1", "\[::1\]"\]\.includes\(location\.hostname\)\) return null;/);
  assert.match(main, /const SERVER_API = "\/__horizon";/);
  assert.ok(!/https?:\/\//.test(page), 'index.html has no external URLs');
});

test('the extra game origin serves raw archives without Content-Encoding', () => {
  // The hand-built ports ship real .tar.gz and .wasm.gz files the browser must download untouched.
  assert.ok(!/Content-Encoding/i.test(EXTRA_PORT_HEADERS), 'extra origin sets no Content-Encoding');
  assert.ok(!EXTRA_PORT_HEADERS.includes('.gz') && !EXTRA_PORT_HEADERS.includes('.br'), 'extra origin has no compressed-runtime rules');
  for (const header of [
    'Cross-Origin-Opener-Policy: same-origin',
    'Cross-Origin-Embedder-Policy: require-corp',
    'Cross-Origin-Resource-Policy: cross-origin',
    'Access-Control-Allow-Origin: *',
    'Cache-Control: public, max-age=3600',
    '/ports/*.html\n  Cache-Control: no-cache',
    '/ports/*.wasm\n  Content-Type: application/wasm',
    '/ports/:game/\n  Cache-Control: no-cache',
  ]) assert.ok(EXTRA_PORT_HEADERS.includes(header), 'extra origin sends ' + header.split('\n')[0]);
  // The catalog game origin keeps its pre-compressed runtime rules.
  assert.match(CATALOG_COMPRESSED_HEADERS, /\/ports\/\*\.gz\n  Content-Encoding: gzip/);
  assert.match(CATALOG_COMPRESSED_HEADERS, /\/ports\/\*\.wasm\.gz\n  Content-Type: application\/wasm/);
  assert.match(text('cloudflare/build.mjs'), /writeFile\(path\.join\(extraOutput,'_headers'\),staticGames\.extraHeaders\)/);
  assert.match(text('cloudflare/verify-published.mjs'), /ports\/minecraft-rust\/fs\/boot\.tar\.gz/);
});

test('build.json hashes match the shipped files, including the patched main.js', () => {
  const build = JSON.parse(text(port + 'build.json'));
  for (const [file, hash] of Object.entries(build)) {
    assert.equal(createHash('sha256').update(read(port + file)).digest('hex').slice(0, 16), hash, 'hash matches for ' + file);
  }
  assert.match(text(port + 'main.js'), /instead of asking for a save folder before the game can load/);
});

test('the Minecraft Rust cache worker keeps revisions apart and leaves range requests to the browser', () => {
  const worker = text(port + 'sw.js');
  assert.ok(worker.includes("const CACHE_PREFIX = 'dilldoe-minecraftrust-';"), 'uses its own cache prefix');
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

test('Minecraft Rust Edition has its library card, thumbnail, guide note and added date', () => {
  const library = text('games.html');
  assert.match(library, /<a href="games\/MinecraftRust\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/minecraft-rust\.jpg" alt="Minecraft Rust Edition">\s*<\/div>\s*<div class="game-title">Minecraft Rust Edition<\/div>\s*<\/a>/);
  const thumb = read('assets/game-thumbnails/minecraft-rust.jpg');
  assert.ok(thumb.length > 20000, 'thumbnail exists');
  assert.deepEqual([...thumb.subarray(0, 3)], [0xff, 0xd8, 0xff], 'thumbnail is a JPEG');
  const guides = text('vercel/game-guides.mjs');
  assert.match(guides, /'MinecraftRust': \['Sandbox', /);
  assert.ok(JSON.parse(text('vercel/game-added.json'))['games/MinecraftRust.html']);
});
