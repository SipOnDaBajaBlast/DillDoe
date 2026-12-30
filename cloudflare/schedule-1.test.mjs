import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {needsGameIsolation} from './lib/isolation-page.mjs';
import {EXTRA_ORIGIN,STATIC_LIMIT} from './lib/static-plan.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root));
const text = file => read(file).toString('utf8');
const port = 'cloudflare/extra-game-ports/schedule-1/';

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

test('Schedule 1 is framed from the hand-built port origin', () => {
  const wrapper = text('games/Schedule1.html');
  const origin = `${EXTRA_ORIGIN}/ports/schedule-1/`;
  assert.ok(wrapper.includes(`src="${origin}"`), 'wrapper frames ' + origin);
  assert.ok(wrapper.includes('title="Schedule 1"'), 'wrapper names the frame');
  assert.ok(wrapper.includes('allow="cross-origin-isolated; fullscreen; autoplay; gamepad"'), 'wrapper allows isolation and fullscreen');
  assert.ok(wrapper.includes('allowfullscreen'), 'wrapper allows fullscreen');
  assert.ok(wrapper.includes('target="_blank"'), 'wrapper can open the port on its own');
  assert.equal(needsGameIsolation('games/Schedule1.html', wrapper), true, 'wrapper needs isolation headers');
});

test('the Schedule 1 port ships complete under the Pages file limits', () => {
  const directory = new URL(port, root).pathname;
  const files = walk(directory);
  assert.ok(files.length > 90, 'port has its files');
  for (const file of files) {
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile(), 'port contains only regular files: ' + path.relative(directory, file));
    assert.ok(stat.size > 0 && stat.size <= STATIC_LIMIT, 'port file is within 25 MiB: ' + path.basename(file));
  }
  const html = text(port + 'index.html');
  assert.ok(html.length > 1000, 'port has an index.html');
  assert.ok(!fs.existsSync(new URL(port + 'single.html', root)), 'the unrelated single-file page is not published');

  // The page names every gzip part of the 665 MB data file and the 78 MB WebAssembly file, and each part is gzip data.
  const manifest = JSON.parse(html.match(/var files = (\{.*?\});/s)[1]);
  assert.equal(manifest.version, '382fd9629149');
  for (const [name, count] of [['WebGL.data', 37], ['WebGL.wasm', 5]]) {
    const entry = manifest[name];
    assert.equal(entry.parts.length, count, name + ' ships as ' + count + ' gzip parts');
    let total = 0;
    for (const part of entry.parts) {
      const file = new URL(port + 'Build/' + part, root);
      assert.ok(fs.existsSync(file), 'missing ' + part);
      const size = fs.statSync(file).size;
      assert.ok(size > 0 && size <= entry.each, part + ' fits the 18 MB part size');
      const fd = fs.openSync(file, 'r');
      const magic = Buffer.alloc(2);
      try { fs.readSync(fd, magic, 0, 2, 0); } finally { fs.closeSync(fd); }
      assert.deepEqual([...magic], [0x1f, 0x8b], part + ' is a gzip file');
      total += size;
    }
    assert.equal(total, entry.bytes, name + ' part bytes add up to the size the page declares');
  }
  // Build holds exactly the gzip parts the page lists, so no stale or unlisted part ships.
  const buildParts = fs.readdirSync(new URL(port + 'Build/', root)).filter(name => name.endsWith('.gz')).sort();
  assert.deepEqual(buildParts, [...manifest['WebGL.data'].parts, ...manifest['WebGL.wasm'].parts].sort());
  for (const file of ['Build/WebGL.loader.js', 'Build/WebGL.framework.js', 'TemplateData/style.css', 'TemplateData/net.js', 'TemplateData/logo.png', 'TemplateData/favicon.png', 'StreamingAssets/aa/settings.json', 'StreamingAssets/aa/catalog.bin', 'StreamingAssets/UnityServicesProjectConfiguration.json']) {
    assert.ok(fs.existsSync(new URL(port + file, root)), 'missing ' + file);
  }
  // dist-games2 publishes every extra port, and Pages stops a deployment above 20,000 files.
  assert.ok(walk(new URL('cloudflare/extra-game-ports/', root).pathname).length <= 20000, 'extra ports fit one Pages deployment');
});

test('the Schedule 1 page unpacks its parts itself and keeps them in browser storage', () => {
  const page = text(port + 'index.html');
  assert.match(page, /<title>Schedule I<\/title>/);
  assert.match(page, /id="loading"/);
  assert.match(page, /id="bar-fill"/);
  assert.match(page, /id="status">Loading 0%</);
  assert.match(page, /id="graphics"/);
  assert.match(page, /thugalicious/);
  assert.match(page, /new DecompressionStream\("gzip"\)/);
  assert.match(page, /navigator\.storage\.getDirectory\(\)/);
  assert.match(page, /config\.dataUrl = "none";/);
  assert.match(page, /config\.autoSyncPersistentDataPath = true;/);
  // The parts download raw; the page inflates them, so the host must not add Content-Encoding.
  const verify = text('cloudflare/verify-published.mjs');
  assert.match(verify, /if\(name==='schedule-1'\)/);
  assert.match(verify, /'Build\/WebGL\.data\.00\.gz','Build\/WebGL\.wasm\.00\.gz'/);
  assert.match(verify, /Schedule 1 part is sent with Content-Encoding/);
});

test('Schedule 1 has a library card, real cover art, guide notes and an added date', () => {
  const library = text('games.html');
  assert.match(library, /<a href="games\/Schedule1\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/schedule-1\.jpg" alt="Schedule 1">\s*<\/div>\s*<div class="game-title">Schedule 1<\/div>\s*<\/a>/);
  // The cover is the official Steam header artwork for Schedule I, a real picture and not a generated image.
  const cover = read('assets/game-thumbnails/schedule-1.jpg');
  assert.deepEqual(jpegSize(cover), {width: 460, height: 215});
  assert.ok(cover.length > 30000, 'Schedule 1 cover exists');
  assert.match(text('vercel/game-guides.mjs'), /'Schedule1': \['Simulation', /);
  const added = JSON.parse(text('vercel/game-added.json'));
  assert.ok(added['games/Schedule1.html'], 'Schedule 1 has an added date');
});
