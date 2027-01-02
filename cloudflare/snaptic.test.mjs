import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {createHash} from 'node:crypto';
import {needsGameIsolation} from './lib/isolation-page.mjs';
import {EXTRA_ORIGIN,STATIC_LIMIT} from './lib/static-plan.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root));
const text = file => read(file).toString('utf8');
const snaptic = 'cloudflare/extra-game-ports/snaptic/';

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

test('Snaptic is framed from the hand-built port origin', () => {
  const wrapper = text('games/Snaptic.html');
  const origin = `${EXTRA_ORIGIN}/ports/snaptic/`;
  assert.ok(wrapper.includes(`src="${origin}"`), 'wrapper frames ' + origin);
  assert.ok(wrapper.includes('title="Snaptic"'), 'wrapper names the frame');
  assert.ok(wrapper.includes('allow="cross-origin-isolated; fullscreen; autoplay; gamepad"'), 'wrapper allows isolation and fullscreen');
  assert.ok(wrapper.includes('allowfullscreen'), 'wrapper allows fullscreen');
  assert.ok(wrapper.includes('target="_blank"'), 'wrapper can open the port on its own');
  assert.ok(wrapper.includes('href="/games"'), 'wrapper links back to the library');
  assert.equal(needsGameIsolation('games/Snaptic.html', wrapper), true, 'Snaptic needs isolation headers');
});

test('the Snaptic port ships complete under the Pages file limits', () => {
  const directory = new URL(snaptic, root).pathname;
  const files = walk(directory);
  assert.ok(files.length > 4, 'Snaptic has its files');
  for (const file of files) {
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile(), 'Snaptic contains only regular files: ' + path.relative(directory, file));
    assert.ok(stat.size > 0 && stat.size <= STATIC_LIMIT, 'Snaptic file is within 25 MiB: ' + path.basename(file));
  }
  assert.ok(text(snaptic + 'index.html').length > 1000, 'Snaptic has an index.html');
  // The unsplit release files are replaced by gzip parts, so the raw 25+ MiB files must not ship.
  assert.ok(!fs.existsSync(new URL(snaptic + 'index.pck', root)), 'raw index.pck is not shipped');
  assert.ok(!fs.existsSync(new URL(snaptic + 'index.wasm', root)), 'raw index.wasm is not shipped');
  // dist-games2 publishes every extra port, and Pages stops a deployment above 20,000 files.
  assert.ok(walk(new URL('cloudflare/extra-game-ports/', root).pathname).length <= 20000, 'extra ports fit one Pages deployment');
});

test('the Snaptic page joins and inflates its gzip parts itself', () => {
  const page = text(snaptic + 'index.html');
  assert.match(page, /<title>SNAPTIC<\/title>/);
  assert.match(page, /GODOT_THREADS_ENABLED = false/);
  assert.match(page, /new DecompressionStream\('gzip'\)/);
  assert.match(page, /navigator\.storage\?\.persist\?\.\(\)/);
  assert.match(page, /id="status-progress"/);
  assert.match(page, /globalThis\.loadGameFile = async function/);
  assert.match(page, /function mountPack\(node, pack\)/);
  assert.ok(!/https?:\/\//.test(page), 'the Snaptic page has no external URLs');

  // The page names every gzip part of the game pack and WebAssembly module, and each part is gzip data.
  const raw = page.match(/loadSplitPck\(engine, (\{.*?\})\);/s);
  assert.ok(raw, 'the page declares a split pack manifest');
  const manifest = JSON.parse(raw[1]);
  assert.equal(manifest.name, 'snaptic-web');
  assert.deepEqual(Object.keys(manifest.files).sort(), ['index.pck', 'index.wasm']);
  assert.equal(manifest.files['index.pck'].size, 207865300);
  assert.equal(manifest.files['index.pck'].parts.length, 25);
  assert.equal(manifest.files['index.wasm'].size, 39513091);
  assert.equal(manifest.files['index.wasm'].parts.length, 5);
  const expected = {
    'index.pck': 'e521baba1357f66db684e54189ccce6f5cfc2dc3a5ad86cb459e31a3451b6325',
    'index.wasm': '35116f68540ac41acf7d71ea457added91b5e960a9cca3e2acc72918eaf01277',
  };
  let totalParts = 0;
  for (const [name, entry] of Object.entries(manifest.files)) {
    assert.equal(entry.partSize, 8388608, name + ' uses 8 MiB raw chunks');
    const chunks = [];
    for (const part of entry.parts) {
      const file = new URL(snaptic + part.file, root);
      assert.ok(fs.existsSync(file), 'missing ' + part.file);
      const bytes = fs.readFileSync(file);
      assert.equal(bytes.length, part.zipped, part.file + ' matches the compressed size in the manifest');
      assert.ok(bytes.length > 0 && bytes.length <= STATIC_LIMIT, part.file + ' fits the 25 MiB file limit');
      assert.deepEqual([...bytes.subarray(0, 2)], [0x1f, 0x8b], part.file + ' is a gzip file');
      assert.equal(part.hash, createHash('md5').update(bytes).digest('hex').slice(0, 16), part.file + ' matches the manifest hash');
      const chunk = zlib.gunzipSync(bytes);
      assert.equal(chunk.length, part.size, part.file + ' inflates to the size the page declares');
      chunks.push(chunk);
      totalParts++;
    }
    const rebuilt = Buffer.concat(chunks);
    assert.equal(rebuilt.length, entry.size, name + ' parts add up to the size the page declares');
    assert.equal(createHash('sha256').update(rebuilt).digest('hex'), expected[name], name + ' parts rebuild the upstream file');
  }
  assert.equal(totalParts, 30, 'Snaptic ships as 30 gzip part files');
  // Build holds exactly the gzip parts the page lists, so no stale or unlisted part ships.
  const shipped = fs.readdirSync(new URL(snaptic, root)).filter(name => /\.part-\d+$/.test(name)).sort();
  const listed = Object.values(manifest.files).flatMap(entry => entry.parts.map(part => part.file)).sort();
  assert.deepEqual(shipped, listed);
  for (const file of ['index.html', 'index.js', 'index.png', 'index.icon.png', 'index.apple-touch-icon.png', 'index.audio.worklet.js', 'index.audio.position.worklet.js']) {
    assert.ok(fs.existsSync(new URL(snaptic + file, root)), 'missing ' + file);
  }
});

test('the Snaptic Godot loader reads the split files through loadGameFile and mountPack', () => {
  const js = text(snaptic + 'index.js');
  assert.ok(js.includes('readAsync=async url=>{var response=await loadGameFile(url);'), 'readAsync uses loadGameFile');
  assert.ok(js.includes('return loadGameFile(file).then(function (response) {'), 'loadFetch uses loadGameFile');
  assert.ok(js.includes('if(buffer.pack){mountPack(FS.lookupPath(path).node,buffer.pack)}'), 'copy_to_fs mounts the pack reader');
  assert.ok(!js.includes('return fetch(file).then(function (response) {'), 'loadFetch does not fetch the wasm directly');
  assert.ok(js.includes('function loadFetch(file, tracker, fileSize, raw)'), 'the preloader is present');
});

test('Snaptic has a library card, real cover, guide note and added date', () => {
  const library = text('games.html');
  assert.match(library, /<a href="games\/Snaptic\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/snaptic\.jpg" alt="Snaptic">\s*<\/div>\s*<div class="game-title">Snaptic<\/div>\s*<\/a>/);
  assert.match(library, /<strong id="gameCount">138<\/strong> games/);
  // The cover is the official Steam header art, not a generated image.
  const cover = read('assets/game-thumbnails/snaptic.jpg');
  assert.deepEqual(jpegSize(cover), {width: 460, height: 215});
  assert.ok(cover.length > 15000, 'Snaptic cover exists');
  const guides = text('vercel/game-guides.mjs');
  assert.match(guides, /'Snaptic': \['Platformer', /);
  const added = JSON.parse(text('vercel/game-added.json'));
  assert.ok(added['games/Snaptic.html'], 'Snaptic has an added date');
  assert.match(text('.gitattributes'), /cloudflare\/extra-game-ports\/snaptic\/\*\.part-\* binary/);
  assert.match(text('README-games.md'), /The 23 hand-built ports/);
  assert.match(text('README-games.md'), /SNAPTIC is a Godot 4 web build from \[degloved-net\/snaptic-web\]/);
});

test('the public game total matches the library cards on every page', () => {
  const library = text('games.html');
  const total = [...library.matchAll(/<a href="games\/[^"]+" class="game-card">/g)].length;
  assert.equal(total, 138, 'the library has 138 game cards');
  assert.match(library, new RegExp(`Browse all ${total} free browser games`));
  assert.match(library, new RegExp(`placeholder="Search ${total} games…"`));
  assert.match(library, new RegExp(`<strong data-game-total>${total}</strong> games`));
  assert.match(library, new RegExp(`<strong id="gameCount">${total}</strong> games`));
  assert.match(text('index.html'), new RegExp(`Play ${total} free browser games`));
  assert.match(text('index.html'), new RegExp(`placeholder="Search ${total} games…"`));
  assert.match(text('index.html'), new RegExp(`Browse all ${total} games`));
  assert.match(text('index.html'), new RegExp(`<strong>${total} games</strong>`));
  assert.match(text('Tools.html'), new RegExp(`placeholder="Search ${total} games…"`));
  assert.match(text('privacy.html'), new RegExp(`placeholder="Search ${total} games…"`));
  assert.match(text('privacy.html'), new RegExp(`All games <span>${total}</span>`));
});

test('the live check proves Snaptic parts arrive raw with isolation headers', () => {
  const verify = text('cloudflare/verify-published.mjs');
  assert.match(verify, /ports\/snaptic\/'\+file/);
  assert.match(verify, /'index\.pck\.part-0024','index\.wasm\.part-0004'/);
  assert.match(verify, /Snaptic game part check failed/);
  assert.match(verify, /Snaptic part is sent with Content-Encoding/);
  assert.match(verify, /Snaptic part isolation headers are missing/);
});
