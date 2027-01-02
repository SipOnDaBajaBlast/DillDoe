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
  {wrapper: 'games/DownhillBowling.html', port: 'downhill-bowling', title: 'Downhill Bowling'},
  {wrapper: 'games/JohnGleep.html', port: 'john-gleep', title: 'John Gleep'},
];
const downhill = 'cloudflare/extra-game-ports/downhill-bowling/';
const john = 'cloudflare/extra-game-ports/john-gleep/';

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

test('Downhill Bowling and John Gleep are framed from the hand-built port origin', () => {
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
  // Downhill Bowling is a 38 MB Unity WebGL build with four plain files, copied unchanged from the upstream repository.
  for (const [file, size] of [['Build/web.data', 21832692], ['Build/web.framework.js', 366309], ['Build/web.loader.js', 20680], ['Build/web.wasm', 15680853]]) {
    assert.equal(fs.statSync(new URL(downhill + file, root)).size, size, 'Downhill Bowling ' + file + ' matches the upstream build');
  }
  const webWasm = read(downhill + 'Build/web.wasm');
  assert.deepEqual([...webWasm.subarray(0, 4)], [0x00, 0x61, 0x73, 0x6d], 'Downhill Bowling wasm has the WebAssembly header');
  // dist-games2 publishes every extra port, and Pages stops a deployment above 20,000 files.
  assert.ok(walk(new URL('cloudflare/extra-game-ports/', root).pathname).length <= 20000, 'extra ports fit one Pages deployment');
});

test('the Downhill Bowling page loads the Unity build with a loading bar and no external URLs', () => {
  const page = text(downhill + 'index.html');
  assert.match(page, /<title>Downhill Bowling<\/title>/);
  assert.match(page, /id="unity-progress-bar-full"/);
  assert.match(page, /id="unity-status"/);
  assert.match(page, /src = 'Build\/web\.loader\.js'/);
  assert.match(page, /dataUrl: 'Build\/web\.data'/);
  assert.match(page, /frameworkUrl: 'Build\/web\.framework\.js'/);
  assert.match(page, /codeUrl: 'Build\/web\.wasm'/);
  assert.match(page, /createUnityInstance\(canvas, config/);
  assert.match(page, /GameResort LLC/);
  assert.match(page, /ashtonmkatz-ops/);
  assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(page), 'the Downhill Bowling page has no external URLs');
});

test('the John Gleep page joins and inflates its gzip parts itself', () => {
  const page = text(john + 'index.html');
  assert.match(page, /<title>JOHN GLEEP<\/title>/);
  assert.match(page, /GODOT_THREADS_ENABLED = false/);
  assert.match(page, /new DecompressionStream\('gzip'\)/);
  assert.match(page, /navigator\.storage\?\.persist\?\.\(\)/);
  assert.match(page, /id="status-progress"/);
  assert.ok(!/https?:\/\//.test(page), 'the John Gleep page has no external URLs');

  // The page names every gzip part of the game pack and the WebAssembly modules, and each part is gzip data.
  const manifest = JSON.parse(page.match(/loadSplitPck\(engine, (\{.*?\})\);/s)[1]);
  assert.equal(manifest.name, 'john-gleep-web');
  assert.deepEqual(Object.keys(manifest.files).sort(), ['index.pck', 'index.side.wasm', 'index.wasm', 'libjohn_physics.web.template_release.wasm32.wasm']);
  assert.equal(manifest.files['index.pck'].size, 885310972);
  assert.equal(manifest.files['index.pck'].parts.length, 106);
  assert.equal(manifest.files['index.side.wasm'].size, 41113842);
  assert.equal(manifest.files['index.side.wasm'].parts.length, 5);
  let totalParts = 0;
  for (const [name, entry] of Object.entries(manifest.files)) {
    let size = 0;
    for (const part of entry.parts) {
      const file = new URL(john + part.file, root);
      assert.ok(fs.existsSync(file), 'missing ' + part.file);
      const bytes = fs.statSync(file).size;
      assert.equal(bytes, part.zipped, part.file + ' matches the compressed size in the manifest');
      assert.ok(bytes > 0 && bytes <= STATIC_LIMIT, part.file + ' fits the 25 MiB file limit');
      const fd = fs.openSync(file, 'r');
      const magic = Buffer.alloc(2);
      try { fs.readSync(fd, magic, 0, 2, 0); } finally { fs.closeSync(fd); }
      assert.deepEqual([...magic], [0x1f, 0x8b], part.file + ' is a gzip file');
      size += part.size;
      totalParts++;
    }
    assert.equal(size, entry.size, name + ' parts add up to the size the page declares');
  }
  assert.equal(totalParts, 113, 'John Gleep ships as 113 gzip part files');
  // Build holds exactly the gzip parts the page lists, so no stale or unlisted part ships.
  const shipped = fs.readdirSync(new URL(john, root)).filter(name => /\.part-\d+$/.test(name)).sort();
  const listed = Object.values(manifest.files).flatMap(entry => entry.parts.map(part => part.file)).sort();
  assert.deepEqual(shipped, listed);
  for (const file of ['index.html', 'index.js', 'index.png', 'index.icon.png', 'index.apple-touch-icon.png', 'index.audio.worklet.js', 'index.audio.position.worklet.js']) {
    assert.ok(fs.existsSync(new URL(john + file, root)), 'missing ' + file);
  }
});

test('both new games have library cards, real covers, guide notes and added dates', () => {
  const library = text('games.html');
  assert.match(library, /<a href="games\/JohnGleep\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/john-gleep\.jpg" alt="John Gleep">\s*<\/div>\s*<div class="game-title">John Gleep<\/div>\s*<\/a>/);
  assert.match(library, /<a href="games\/DownhillBowling\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/downhill-bowling\.jpg" alt="Downhill Bowling">\s*<\/div>\s*<div class="game-title">Downhill Bowling<\/div>\s*<\/a>/);
  // The John Gleep cover is the official Steam header art; the Downhill Bowling cover is a capture of the running port's
  // level select screen (no generated images).
  const gleeep = read('assets/game-thumbnails/john-gleep.jpg');
  assert.deepEqual(jpegSize(gleeep), {width: 460, height: 215});
  assert.ok(gleeep.length > 40000, 'John Gleep cover exists');
  const bowling = read('assets/game-thumbnails/downhill-bowling.jpg');
  assert.deepEqual(jpegSize(bowling), {width: 460, height: 215});
  assert.ok(bowling.length > 20000, 'Downhill Bowling cover exists');
  const guides = text('vercel/game-guides.mjs');
  assert.match(guides, /'DownhillBowling': \['Sports', /);
  assert.match(guides, /'JohnGleep': \['Action', /);
  const added = JSON.parse(text('vercel/game-added.json'));
  assert.ok(added['games/DownhillBowling.html'], 'Downhill Bowling has an added date');
  assert.ok(added['games/JohnGleep.html'], 'John Gleep has an added date');
});

test('the live check proves John Gleep parts arrive raw with isolation headers', () => {
  const verify = text('cloudflare/verify-published.mjs');
  assert.match(verify, /ports\/john-gleep\/'\+file/);
  assert.match(verify, /'index\.pck\.part-0100','index\.wasm\.part-0000'/);
  assert.match(verify, /John Gleep part is sent with Content-Encoding/);
  assert.match(verify, /John Gleep part isolation headers are missing/);
});

test('the live check proves the removed Rocket routes redirect to the library on every origin', () => {
  const verify = text('cloudflare/verify-published.mjs');
  assert.match(verify, /\?removed-check='\+expected/);
  assert.match(verify, /Removed game route still answers/);
  // The check routes come from the same module the build uses, so a future removal cannot drift from its guard.
  assert.match(verify, /await import\('\.\/lib\/removed-games\.mjs'\)/);
  assert.match(verify, /const removedMainRoutes=rulePaths\(removedMainRedirects,removedMainPages\)/);
  assert.match(verify, /const removedPortRoutes=rulePaths\(removedRemoteRedirects,/);
  assert.match(verify, /checkRemovedRoute\(origin,route\)/);
  assert.match(verify, /checkRemovedRoute\(report\.extraPorts\.origin,route\)/);
  assert.match(verify, /checkRemovedRoute\(dataOrigin,route\)/);
  assert.match(verify, /Removed game redirect target is not available/);
  assert.match(verify, /target\.origin\+target\.pathname===libraryUrl/);
  assert.match(verify, /data-removed-game/);
});

test('removed Rocket URLs get redirect pages and 301 rules on every origin', async () => {
  const {removedMainRedirects, removedRemoteRedirects, removedMainPages, removedExtraPages, removedPageHtml} = await import('./lib/removed-games.mjs');
  for (const rule of [
    '/games/RocketLeague /games 301',
    '/games/RocketLeague-play.html /games 301',
    '/games/RocketSoccerDerby /games 301',
    '/game/RocketLeague /games 301',
    '/game/RocketSoccerDerby.html /games 301',
    '/ports/rocket-soccer-derby/ /games 301',
    '/ports/rocket-soccer-derby/* /games 301',
    '/ports/rocket-league/* /games 301',
  ]) assert.ok(removedMainRedirects.includes(rule), 'main redirect rule: ' + rule);
  for (const port of ['rocket-league', 'rocket-soccer-derby']) {
    const target = 'https://dilldoe-games.pages.dev/games';
    for (const source of [`/ports/${port}`, `/ports/${port}/`, `/ports/${port}/index.html`, `/ports/${port}/*`]) {
      assert.ok(removedRemoteRedirects.includes(`${source} ${target} 301`), 'game-file origin redirect: ' + source);
    }
  }
  // These are the files that still answered from the Pages cache after the games were removed. Deploying a
  // redirect page at the same path replaces the cached copy.
  for (const page of ['games/RocketLeague.html', 'games/RocketLeague-play.html', 'games/RocketSoccerDerby.html', 'games/RocketSoccerDerby-play.html', 'game/RocketLeague.html', 'game/RocketSoccerDerby.html', 'ports/rocket-soccer-derby/index.html', 'ports/rocket-soccer-derby/game.html.part0001', 'ports/rocket-soccer-derby/game.html.part0002']) {
    assert.ok(removedMainPages.includes(page), 'cached URL is redeployed with a redirect page: ' + page);
  }
  assert.deepEqual(removedExtraPages, ['ports/rocket-league/index.html']);
  const page = removedPageHtml();
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /<meta http-equiv="refresh" content="0; url=https:\/\/dilldoe-games\.pages\.dev\/games">/);
  assert.match(page, /<body data-removed-game>/);
  assert.match(page, /location\.replace\("https:\/\/dilldoe-games\.pages\.dev\/games"\)/);
  const build = text('cloudflare/build.mjs');
  assert.match(build, /await writeRemovedPages\(output,removedMainPages\)/);
  assert.match(build, /await writeRemovedPages\(extraOutput,removedExtraPages\)/);
  assert.match(build, /path\.join\(extraOutput,'_redirects'\),removedRemoteRedirects/);
  assert.match(build, /\.\.\.removedRemoteRedirects,\.\.\.extraPortNames\.flatMap/);
  assert.match(build, /\.\.\.removedMainRedirects,\.\.\.publicRedirects/);
  // A change to the removed-game rules has to rebuild the extra game-file origins, so the file is a static input.
  assert.match(text('cloudflare/lib/static-build-state.mjs'), /'lib\/removed-games\.mjs'/);
});

test('Rocket League and Rocket Soccer Derby are gone from the site', () => {
  const library = text('games.html');
  const guides = text('vercel/game-guides.mjs');
  const added = JSON.parse(text('vercel/game-added.json'));
  const catalog = JSON.parse(text('cloudflare/lib/game-catalog.json'));
  for (const name of ['RocketLeague', 'RocketSoccerDerby']) {
    assert.ok(!library.includes(name), 'no ' + name + ' library card');
    assert.ok(!fs.existsSync(new URL('games/' + name + '.html', root)), 'no ' + name + ' wrapper');
    assert.ok(!guides.includes("'" + name + "'"), 'no ' + name + ' guide note');
    assert.ok(!('games/' + name + '.html' in added), 'no ' + name + ' added date');
    assert.ok(!catalog.main.includes('games/' + name + '.html'), 'no ' + name + ' catalog entry');
  }
  assert.ok(!fs.existsSync(new URL('cloudflare/extra-game-ports/rocket-league', root)), 'the Rocket League port is gone');
  assert.ok(!fs.existsSync(new URL('cloudflare/public/ports/rocket-soccer-derby', root)), 'the Rocket Soccer Derby port is gone');
});
