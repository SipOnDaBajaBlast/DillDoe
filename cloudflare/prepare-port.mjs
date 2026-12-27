// Prepares a pinned web port for its own Cloudflare Pages project.
// Usage: node cloudflare/prepare-port.mjs <startup-company|aod-defense> <source-dir> <output-dir>
import fs from 'node:fs/promises';
import path from 'node:path';

const PORTS = {
  'startup-company': {
    title: 'Startup Company',
    background: '#151a22',
    exclude: [/^\.git(\/|$)/, /^\.nojekyll$/, /^single\.html$/, /^raw(\/|$)/],
    required: ['index.html', 'web-shim.js', 'dest/game.min.js', 'images/logo.png'],
  },
  'aod-defense': {
    title: 'Army of Darkness Defense',
    background: '#090604',
    exclude: [/^\.git(\/|$)/, /^\.nojekyll$/, /^\.gitattributes$/, /^single\.html$/, /^raw(\/|$)/],
    required: ['index.html', 'rt.js', 'game.js', 'game.wasm.part1', 'game.wasm.part2', 'assets.pack.part1', 'assets.pack.part2', 'assets.pack.part3', 'image.bin.part1', 'font.ttf'],
  },
};

const [name, sourceArg, outputArg] = process.argv.slice(2);
const port = PORTS[name];
if (!port || !sourceArg || !outputArg) {
  console.error('Usage: node cloudflare/prepare-port.mjs <startup-company|aod-defense> <source-dir> <output-dir>');
  process.exit(1);
}
const source = path.resolve(sourceArg);
const output = path.resolve(outputArg);
const cwd = process.cwd();
// The output directory is deleted before copying, so it must not be the source, contain the
// source, live inside the source, or be the working directory or any folder above it.
const overlaps = (left, right) => left === right || left.startsWith(right + path.sep) || right.startsWith(left + path.sep);
if (output === path.parse(output).root || overlaps(source, output) || output === cwd || cwd.startsWith(output + path.sep)) {
  throw new Error('Unsafe output directory: ' + output);
}

await fs.rm(output, {recursive: true, force: true});
await fs.mkdir(output, {recursive: true});

async function copy(relative = '') {
  const directory = path.join(source, relative);
  for (const entry of await fs.readdir(directory, {withFileTypes: true})) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (port.exclude.some(pattern => pattern.test(rel))) continue;
    const from = path.join(source, rel);
    const to = path.join(output, rel);
    if (entry.isDirectory()) {
      await fs.mkdir(to, {recursive: true});
      await copy(rel);
    } else if (entry.isFile()) {
      await fs.copyFile(from, to);
    }
  }
}
await copy();

for (const file of port.required) await fs.access(path.join(output, file));

if (name === 'startup-company') {
  const page = path.join(output, 'index.html');
  let html = await fs.readFile(page, 'utf8');
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${port.title}</title>`);
  if (!/<meta\s+name=["']viewport["']/i.test(html)) {
    html = html.replace(/<meta\s+charset=["']?utf-8["']?\s*\/?>/i, match => `${match}\n    <meta name="viewport" content="width=device-width, initial-scale=1"/>`);
  }
  if (!/<meta\s+name=["']viewport["']/i.test(html)) throw new Error('Could not add a viewport meta tag to the Startup Company page.');
  await fs.writeFile(page, html);
}

// The wrapper on the main site embeds the game in a cross-origin isolated frame.
// Pages on this port therefore send the isolation headers plus a cross-origin
// resource policy so the browser accepts the document inside that frame.
await fs.writeFile(path.join(output, '_headers'), [
  '/*',
  '  Cross-Origin-Opener-Policy: same-origin',
  '  Cross-Origin-Embedder-Policy: require-corp',
  '  Cross-Origin-Resource-Policy: cross-origin',
  '  X-Content-Type-Options: nosniff',
  '  Permissions-Policy: fullscreen=(self), gamepad=(self)',
  '',
].join('\n'));

let files = 0, total = 0, largest = ['', 0];
async function measure(directory) {
  for (const entry of await fs.readdir(directory, {withFileTypes: true})) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) await measure(full);
    else {
      const size = (await fs.stat(full)).size;
      files += 1;
      total += size;
      if (size > largest[1]) largest = [path.relative(output, full), size];
    }
  }
}
await measure(output);
console.log(`${port.title}: ${files} files, ${(total / 1024 / 1024).toFixed(0)} MB, largest ${largest[0]} ${(largest[1] / 1024 / 1024).toFixed(1)} MB`);
if (files > 20000) throw new Error('The port has more than 20000 files.');
if (largest[1] > 25 * 1024 * 1024) throw new Error('A port file is over the 25 MiB limit.');
