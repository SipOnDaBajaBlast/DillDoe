import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./prepare-port.mjs', import.meta.url));

async function runPrepare(args, options = {}) {
  try {
    const { stdout, stderr } = await run(process.execPath, [script, ...args], options);
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout || '', stderr: error.stderr || '' };
  }
}

async function writeFiles(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  }
}

test('prepare-port builds the Army of Darkness Defense site and drops excluded files', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dd-prepare-aod-'));
  try {
    const source = path.join(tmp, 'port');
    const output = path.join(tmp, 'dist');
    await writeFiles(source, {
      'index.html': '<!doctype html><title>AOD</title><script src="rt.js"></script>',
      'rt.js': 'console.log("runtime");',
      'game.js': 'console.log("game");',
      'game.wasm.part1': 'part1',
      'game.wasm.part2': 'part2',
      'assets.pack.part1': 'p1',
      'assets.pack.part2': 'p2',
      'assets.pack.part3': 'p3',
      'image.bin.part1': 'image',
      'font.ttf': 'font',
      'single.html': 'spoof page',
      'raw/retina.mp4': 'video',
      '.nojekyll': '',
      '.git/config': 'secret',
      'nested/file.txt': 'nested',
    });
    const result = await runPrepare(['aod-defense', source, output]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Army of Darkness Defense: \d+ files/);
    const files = await fs.readdir(output);
    assert.ok(files.includes('index.html'));
    assert.ok(files.includes('rt.js'));
    assert.ok(files.includes('_headers'));
    assert.ok(!files.includes('single.html'));
    assert.ok(!files.includes('raw'));
    assert.ok(!files.includes('.git'));
    assert.ok(!files.includes('.nojekyll'));
    assert.equal(await fs.readFile(path.join(output, 'nested/file.txt'), 'utf8'), 'nested');
    const headers = await fs.readFile(path.join(output, '_headers'), 'utf8');
    assert.match(headers, /Cross-Origin-Opener-Policy: same-origin/);
    assert.match(headers, /Cross-Origin-Embedder-Policy: require-corp/);
    assert.match(headers, /Cross-Origin-Resource-Policy: cross-origin/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('prepare-port titles the Startup Company page and adds a viewport meta tag', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dd-prepare-startup-'));
  try {
    const source = path.join(tmp, 'port');
    const output = path.join(tmp, 'dist');
    await writeFiles(source, {
      'index.html': '<!doctype html><html><head><meta charset="utf-8"><title>Old title</title></head><body><script src="web-shim.js"></script></body></html>',
      'web-shim.js': 'console.log("shim");',
      'dest/game.min.js': 'console.log("game");',
      'images/logo.png': 'png',
      'single.html': 'spoof page',
      'raw/extract.bin': 'raw',
    });
    const result = await runPrepare(['startup-company', source, output]);
    assert.equal(result.code, 0, result.stderr);
    const html = await fs.readFile(path.join(output, 'index.html'), 'utf8');
    assert.match(html, /<title>Startup Company<\/title>/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1"\/>/);
    await assert.rejects(fs.access(path.join(output, 'single.html')));
    await assert.rejects(fs.access(path.join(output, 'raw')));
    const headers = await fs.readFile(path.join(output, '_headers'), 'utf8');
    assert.match(headers, /Cross-Origin-Embedder-Policy: require-corp/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('prepare-port refuses output folders that would delete its source or working directory', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dd-prepare-guard-'));
  try {
    const work = path.join(tmp, 'work');
    const source = path.join(work, 'port');
    await writeFiles(source, {
      'index.html': '<title>AOD</title>',
      'rt.js': '', 'game.js': '', 'game.wasm.part1': '', 'game.wasm.part2': '',
      'assets.pack.part1': '', 'assets.pack.part2': '', 'assets.pack.part3': '',
      'image.bin.part1': '', 'font.ttf': '',
    });
    const marker = path.join(work, 'keep-me.txt');
    await fs.writeFile(marker, 'do not delete');

    const parent = await runPrepare(['aod-defense', source, work]);
    assert.notEqual(parent.code, 0);
    assert.match(parent.stderr, /Unsafe output directory/);
    assert.equal(await fs.readFile(marker, 'utf8'), 'do not delete');
    assert.equal(await fs.readFile(path.join(source, 'rt.js'), 'utf8'), '');

    const dot = await runPrepare(['aod-defense', 'port', '.'], { cwd: work });
    assert.notEqual(dot.code, 0);
    assert.match(dot.stderr, /Unsafe output directory/);
    assert.equal(await fs.readFile(marker, 'utf8'), 'do not delete');

    const same = await runPrepare(['aod-defense', source, source]);
    assert.notEqual(same.code, 0);
    assert.match(same.stderr, /Unsafe output directory/);
    assert.equal(await fs.readFile(path.join(source, 'rt.js'), 'utf8'), '');

    const inside = await runPrepare(['aod-defense', source, path.join(source, 'dist')]);
    assert.notEqual(inside.code, 0);
    assert.match(inside.stderr, /Unsafe output directory/);
    assert.equal(await fs.readFile(path.join(source, 'rt.js'), 'utf8'), '');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
