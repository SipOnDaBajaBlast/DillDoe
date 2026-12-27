import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./check-game-health.mjs', import.meta.url));
const guide = (name, play = `/games/${name}-play.html`) => `<main class="app-page guide-page"><h1>${name}</h1><a class="btn guide-play" href="${play}">Play now</a></main>`;
const card = (href, title, image = '/assets/thumb.png') => `<a href="${href}" class="game-card"><div class="img-wrapper"><img src="${image}" alt=""></div><div class="game-title">${title}</div></a>`;

async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

async function runHealth(origin) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dd-health-test-'));
  const jsonFile = path.join(tmp, 'report.json');
  const summaryFile = path.join(tmp, 'summary.md');
  let code = 0, stdout = '', stderr = '';
  try {
    const result = await run(process.execPath, [script, '--origin', origin, '--timeout', '4000', '--concurrency', '4', '--json', jsonFile, '--summary', summaryFile]);
    stdout = result.stdout;
    stderr = result.stderr;
  } catch (error) {
    code = error.code;
    stdout = error.stdout || '';
    stderr = error.stderr || '';
  }
  const report = JSON.parse(await fs.readFile(jsonFile, 'utf8'));
  const summary = await fs.readFile(summaryFile, 'utf8');
  await fs.rm(tmp, { recursive: true, force: true });
  return { code, stdout, stderr, report, summary };
}

test('game health check passes with wrapper, iframe and redirect targets and skips third-party hosts', async () => {
  let thirdPartyRequests = 0;
  const thirdParty = await serve((req, res) => {
    thirdPartyRequests += 1;
    res.writeHead(500, { 'Content-Type': 'text/html' });
    res.end('third-party host should not be probed');
  });
  const main = await serve((req, res) => {
    const url = req.url.split('?')[0];
    const html = body => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body); };
    if (url === '/games.html') return html(card('/games/Good-play.html', 'Good') + card('/games/Stub.html', 'Stub'));
    if (url === '/games/Good-play.html') return html('<div class="play-stage" id="play-stage"></div><script>frame.src = "/games/Good.html?embed=1";</script>');
    if (url === '/games/Good.html') return html(`<iframe src="/ports/good/"></iframe><iframe src="${thirdParty.origin}/blocked/"></iframe>`);
    if (url === '/ports/good/') return html('<h1>Good game start page</h1>');
    if (url === '/games/Stub.html') return html('<meta http-equiv="refresh" content="0; url=/ports/stub/"><p>Opening…</p>');
    if (url === '/ports/stub/') return html('<h1>Stub game start page</h1>');
    if (url === '/game/Good.html') return html(guide('Good', '/games/Good-play.html'));
    if (url === '/game/Stub.html') return html(guide('Stub', '/games/Stub.html'));
    if (url === '/assets/thumb.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(Buffer.from('89504e470d0a1a0a', 'hex')); }
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('<main class="error-panel"><h1>Page not found</h1></main>');
  });
  try {
    const result = await runHealth(main.origin);
    assert.equal(result.code, 0, result.stderr || result.stdout);
    assert.equal(result.report.passed, true);
    assert.equal(result.report.games, 2);
    assert.equal(result.report.pagesChecked, 4);
    assert.equal(result.report.launchersChecked, 3);
    assert.equal(result.report.failures.length, 0);
    assert.equal(thirdPartyRequests, 0, 'third-party iframe hosts are not requested');
    assert.match(result.summary, /Launcher targets checked: 3/);
  } finally {
    main.server.close();
    thirdParty.server.close();
  }
});

test('game health check flags a guide Play link that differs from the game card target', async () => {
  const main = await serve((req, res) => {
    const url = req.url.split('?')[0];
    const html = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body); };
    if (url === '/games.html') return html(card('/games/Direct.html', 'Direct'));
    // The card opens the wrapper, but the guide still sends Play to the framed play page.
    if (url === '/games/Direct.html') return html('<meta http-equiv="refresh" content="0; url=/ports/direct/"><p>Opening…</p>');
    if (url === '/game/Direct.html') return html(guide('Direct', '/games/Direct-play.html'));
    if (url === '/ports/direct/') return html('<h1>Direct game</h1>');
    if (url === '/assets/thumb.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(Buffer.from('89504e470d0a1a0a', 'hex')); }
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('<main class="error-panel"><h1>Page not found</h1></main>');
  });
  try {
    const result = await runHealth(main.origin);
    assert.equal(result.code, 1);
    assert.equal(result.report.passed, false);
    assert.deepEqual(result.report.failures.map(failure => failure.check), ['guide-play']);
    assert.match(result.report.failures[0].error, /Guide Play link does not match the game card target/);
    assert.match(result.report.failures[0].url, /\/games\/Direct-play\.html$/);
  } finally {
    main.server.close();
  }
});

test('game health check flags a broken launcher target and a missing 404 handler', async () => {
  const main = await serve((req, res) => {
    const url = req.url.split('?')[0];
    const html = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body); };
    if (url === '/games.html') return html(card('/games/Broken-play.html', 'Broken', '/assets/missing.png'));
    if (url === '/games/Broken-play.html') return html('<div id="play-stage"></div><script>frame.src = "/games/MissingWrapper.html?embed=1";</script>');
    if (url === '/game/Broken.html') return html(guide('Broken', '/games/Broken-play.html'));
    if (url === '/games/MissingWrapper.html' || url === '/assets/missing.png') return html('Not found', 404);
    // Old single-page behaviour: unknown paths return the home page with HTTP 200.
    return html('<section class="hero-slide">Home page</section>');
  });
  try {
    const result = await runHealth(main.origin);
    assert.equal(result.code, 1);
    assert.equal(result.report.passed, false);
    const checks = result.report.failures.map(failure => failure.check).sort();
    assert.deepEqual(checks, ['404', 'asset', 'launcher']);
    const launcherFailure = result.report.failures.find(failure => failure.check === 'launcher');
    assert.match(launcherFailure.url, /\/games\/MissingWrapper\.html\?embed=1$/);
    assert.equal(launcherFailure.error, 'HTTP 404');
    const missingPage = result.report.failures.find(failure => failure.check === '404');
    assert.match(missingPage.error, /Expected HTTP 404/);
    assert.match(result.summary, /Launcher targets checked: 1/);
  } finally {
    main.server.close();
  }
});
