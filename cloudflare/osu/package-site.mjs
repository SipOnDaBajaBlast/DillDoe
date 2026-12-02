// Packages the osu! web AOT publish output as a static folder any host can serve.
// Mirrors the upstream tools/package-site.ps1: copies only the _framework files the current dotnet.js
// references, splits files over CHUNK_MB into <name>.partN (main.js joins them in the browser) and writes
// split-manifest.json, then adds index.html, main.js, osu-web.js, the shader cache and hosting headers.
import fs from 'node:fs';
import path from 'node:path';

const CHUNK_MB = 20;
const PAGES_FILE_LIMIT = 25 * 1024 * 1024;
const PAGES_FILE_COUNT = 20000;

const root = process.cwd();
const publish = path.join(root, 'src/osu.Web/bin/publish-aot/wwwroot');
const framework = path.join(publish, '_framework');
const out = path.join(root, 'dist-osu');

if (!fs.existsSync(path.join(framework, 'dotnet.js'))) {
  throw new Error(`No AOT publish at ${publish}; run dotnet publish first.`);
}

fs.rmSync(out, {recursive: true, force: true});
const outFramework = path.join(out, '_framework');
fs.mkdirSync(outFramework, {recursive: true});

const dotnetJs = fs.readFileSync(path.join(framework, 'dotnet.js'), 'utf8');
const files = fs.readdirSync(framework, {withFileTypes: true})
  .filter(entry => entry.isFile())
  .map(entry => entry.name)
  .filter(name => !name.endsWith('.gz') && !name.endsWith('.br') && !name.endsWith('.symbols'))
  .filter(name => name === 'dotnet.js' || dotnetJs.includes(name))
  .sort();

const chunk = CHUNK_MB * 1024 * 1024;
const split = {};
for (const name of files) {
  const source = path.join(framework, name);
  const size = fs.statSync(source).size;
  if (size <= chunk) {
    fs.copyFileSync(source, path.join(outFramework, name));
    continue;
  }
  const buffer = fs.readFileSync(source);
  const parts = [];
  for (let offset = 0, index = 0; offset < buffer.length; offset += chunk, index++) {
    const part = `${name}.part${index}`;
    fs.writeFileSync(path.join(outFramework, part), buffer.subarray(offset, Math.min(offset + chunk, buffer.length)));
    parts.push(part);
  }
  split[name] = parts;
  console.log(`Split ${name} (${(size / 1024 / 1024).toFixed(1)} MB) into ${parts.length} parts.`);
}

fs.writeFileSync(path.join(out, 'split-manifest.json'), JSON.stringify(split));
fs.copyFileSync(path.join(root, 'src/osu.Web/wwwroot/index.html'), path.join(out, 'index.html'));
fs.copyFileSync(path.join(root, 'src/osu.Web/wwwroot/main.js'), path.join(out, 'main.js'));
fs.copyFileSync(path.join(root, 'src/web/osu-web.js'), path.join(out, 'osu-web.js'));

const shaderOut = path.join(out, 'shader-cache');
fs.mkdirSync(shaderOut, {recursive: true});
const shaderDir = path.join(root, 'assets/shader-cache');
const shaders = fs.readdirSync(shaderDir).filter(name => name.endsWith('.b64'));
for (const name of shaders) fs.copyFileSync(path.join(shaderDir, name), path.join(shaderOut, name));

fs.writeFileSync(path.join(out, '_headers'), [
  '/*',
  '  Cross-Origin-Resource-Policy: cross-origin',
  '  X-Content-Type-Options: nosniff',
  '  Permissions-Policy: fullscreen=(self), gamepad=(self)',
  '  Cache-Control: public, max-age=0, must-revalidate',
  '',
  '/_framework/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
  '/_framework/dotnet.js',
  '  Cache-Control: public, max-age=0, must-revalidate',
  '',
  '/shader-cache/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
  ''
].join('\n'));

const walk = (dir) => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
});
const all = walk(out);
let total = 0;
let largest = {name: '', size: 0};
for (const file of all) {
  const size = fs.statSync(file).size;
  total += size;
  if (size > largest.size) largest = {name: path.relative(out, file), size};
  if (size > PAGES_FILE_LIMIT) throw new Error(`${path.relative(out, file)} is over the 25 MiB site file limit.`);
}
if (all.length > PAGES_FILE_COUNT) throw new Error(`The site has ${all.length} files, over the ${PAGES_FILE_COUNT} file limit.`);
if (!shaders.length) throw new Error('No shader cache files were copied.');

console.log(`Packaged ${files.length} framework files (${Object.keys(split).length} split), ${shaders.length} shaders.`);
console.log(`Total: ${all.length} files, ${(total / 1024 / 1024).toFixed(1)} MB, largest ${largest.name} ${(largest.size / 1024 / 1024).toFixed(1)} MB.`);
