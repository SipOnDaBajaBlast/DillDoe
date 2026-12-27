#!/usr/bin/env node
// Weekly light health check for every game on the live site. It reads the published
// library, opens each game's play target (or launcher stub) and guide page, checks
// that the guide's Play link matches the game card target, follows same-site and
// DillDoe/author-hosted launcher targets (wrapper pages, iframes and redirects),
// verifies the local images those pages reference, and confirms unknown paths
// return a real 404. Exits non-zero when anything fails, and writes JSON +
// Markdown reports for CI.
import fs from 'node:fs/promises';

const DEFAULT_ORIGIN = process.env.SITE_ORIGIN || 'https://dilldoe-games.pages.dev';
let TIMEOUT = 20000;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const decodeEntities = text => String(text).replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (m, e) => ({amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' '}[e]));

function parseArgs(argv) {
  const options = {origin: DEFAULT_ORIGIN, json: 'game-health-report.json', summary: 'game-health-summary.md', concurrency: 6, timeout: 20000, only: ''};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--help') {
      console.log('Usage: node cloudflare/check-game-health.mjs [--origin URL] [--json FILE] [--summary FILE] [--concurrency N] [--timeout MS] [--only SLUG]');
      process.exit(0);
    }
    if (arg === '--origin' && value) { options.origin = value; i++; }
    else if (arg === '--json' && value) { options.json = value; i++; }
    else if (arg === '--summary' && value) { options.summary = value; i++; }
    else if (arg === '--concurrency' && value) { options.concurrency = Math.max(1, Math.min(12, Number(value) || 6)); i++; }
    else if (arg === '--timeout' && value) { options.timeout = Math.max(2000, Number(value) || 20000); i++; }
    else if (arg === '--only' && value) { options.only = value; i++; }
    else throw new Error('Unknown or incomplete option: ' + arg);
  }
  options.origin = options.origin.replace(/\/+$/, '');
  return options;
}

async function request(url, {method = 'GET', retries = 2} = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(TIMEOUT),
        headers: {'User-Agent': 'DillDoe-game-health/1.0'},
      });
      if (response.status >= 500 && attempt < retries) {
        lastError = new Error('HTTP ' + response.status);
        await sleep(800 * (attempt + 1));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(800 * (attempt + 1));
    }
  }
  throw lastError;
}

async function discard(response) {
  try { await response.body?.cancel(); } catch { /* nothing to release */ }
}

function parseCards(html, origin) {
  const base = origin + '/games.html';
  const allowedOrigin = new URL(origin).origin;
  const cards = [];
  const anchorRe = /<a\b([^>]*\bclass="[^"]*\bgame-card\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(html))) {
    const attrs = match[1];
    if (/\bdata-not-game\s*=\s*["']?true/i.test(attrs)) continue;
    const hrefMatch = attrs.match(/\bhref="([^"]+)"/i);
    if (!hrefMatch) continue;
    let target;
    try { target = new URL(decodeEntities(hrefMatch[1]), base); } catch { continue; }
    if (target.origin !== allowedOrigin) continue;
    const inner = match[2];
    const titleMatch = inner.match(/<div[^>]*class="[^"]*\bgame-title\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const imageMatch = inner.match(/<img\b[^>]*\bsrc="([^"]+)"/i);
    let image = null;
    if (imageMatch) {
      try { image = new URL(decodeEntities(imageMatch[1]), base); } catch { image = null; }
    }
    let slug = target.pathname.split('/').pop() || 'game';
    try { slug = decodeURIComponent(slug); } catch { /* keep the raw name */ }
    slug = slug.replace(/-play\.html$/i, '').replace(/\.html$/i, '');
    cards.push({
      slug,
      title: decodeEntities((titleMatch ? titleMatch[1] : slug).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) || slug,
      target: target.href,
      image: image ? image.href : null,
    });
  }
  return cards;
}

function localImages(html, baseUrl, origin) {
  const found = [];
  const imgRe = /<img\b[^>]*\bsrc="([^"]+)"/gi;
  let match;
  while ((match = imgRe.exec(html))) {
    const raw = decodeEntities(match[1]);
    if (!raw || /^data:/i.test(raw)) continue;
    let url;
    try { url = new URL(raw, baseUrl); } catch { continue; }
    if (url.origin === origin) found.push(url.href);
  }
  return found;
}

const NON_PAGE_PATH = /\.(?:js|mjs|css|json|xml|txt|wasm|png|jpe?g|gif|webp|svg|ico|mp3|ogg|wav|m4a|mp4|webm|m3u8|zip|gz|br|bin|woff2?|ttf|otf|map|pdf)(?:$|\?)/i;

// Find the pages a launcher opens: direct iframe src attributes, meta refresh targets,
// frame.src / location / common frame URL literals in inline scripts.
function extractLaunchTargets(html, baseUrl) {
  const base = new URL(baseUrl);
  const found = new Set();
  const add = raw => {
    if (!raw) return;
    const clean = decodeEntities(String(raw)).trim();
    if (!clean || /^(?:#|javascript:|data:|mailto:|about:)/i.test(clean)) return;
    let url;
    try { url = new URL(clean, base); } catch { return; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    url.hash = '';
    if (url.href === base.href) return;
    if (NON_PAGE_PATH.test(url.pathname + url.search)) return;
    found.add(url.href);
  };
  for (const match of html.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) add(match[1]);
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/http-equiv\s*=\s*["']?refresh/i.test(tag)) continue;
    const content = tag.match(/content\s*=\s*["']([^"']+)["']/i);
    const target = content && content[1].match(/url\s*=\s*['"]?([^'";]+)/i);
    if (target) add(target[1]);
  }
  for (const match of html.matchAll(/(?:\.src|location\.replace|location\.href|location\.assign)\s*(?:=|\()\s*["']([^"']+)["']/g)) add(match[1]);
  for (const match of html.matchAll(/\b(?:frameSrc|frameURL|gameUrl|gameSrc|launchUrl)\s*=\s*["']([^"']+)["']/g)) add(match[1]);
  return [...found];
}

// The guide's main Play button must point at the same page as the game's library card.
function guidePlayLinks(html, baseUrl, origin) {
  const plays = [];
  for (const tag of html.match(/<a\b[^>]*>/gi) || []) {
    if (!/\bclass\s*=\s*["'][^"']*\bguide-play\b/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!href) continue;
    let url;
    try { url = new URL(decodeEntities(href[1]), baseUrl); } catch { continue; }
    if (url.origin !== origin) continue;
    url.hash = ''; url.search = '';
    if (!plays.includes(url.href)) plays.push(url.href);
  }
  return plays;
}

const pageKey = raw => { const url = new URL(raw); return url.origin + url.pathname; };

// Follow pages on the main site and on DillDoe/author-hosted game projects. Other hosts
// (old Vercel embeds, third-party game sites) are rewritten at build time or may refuse
// automated requests, so they are skipped to keep the weekly check reliable.
function followedLauncher(url, mainOrigin) {
  if (url.origin === mainOrigin) return true;
  const host = url.hostname.toLowerCase();
  return host.endsWith('.pages.dev') || host.endsWith('.workers.dev');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  TIMEOUT = options.timeout;
  const origin = new URL(options.origin).origin;
  const checkedAt = new Date().toISOString();
  const failures = [];
  const fail = (game, check, url, error) => failures.push({slug: game.slug, title: game.title, check, url, error: String(error)});

  let cards = [];
  let pagesChecked = 0;
  let launchersChecked = 0;
  let assetsChecked = 0;
  const assetOwners = new Map();
  const launcherQueue = [];
  const seenLaunchers = new Set();
  const queueLauncher = (rawUrl, game, depth, fromUrl) => {
    let target;
    try { target = new URL(rawUrl); } catch { return; }
    target.hash = '';
    if (!followedLauncher(target, origin)) return;
    if (fromUrl && target.href === fromUrl) return;
    if (seenLaunchers.has(target.href)) return;
    launcherQueue.push({url: target.href, game, depth});
  };

  try {
    const libraryRes = await request(origin + '/games.html');
    if (libraryRes.status !== 200) throw new Error('Game library returned HTTP ' + libraryRes.status);
    cards = parseCards(await libraryRes.text(), origin);
    if (!cards.length) throw new Error('No game cards found in games.html');
    if (options.only) cards = cards.filter(card => card.slug === options.only);
    if (!cards.length) throw new Error('No game matches --only ' + options.only);

    // Unknown paths must return a real 404 with the site's 404 page, not the home page with HTTP 200.
    try {
      const missingUrl = origin + '/__dd-health-missing-' + Date.now().toString(36);
      const missingRes = await request(missingUrl, {retries: 1});
      const body = await missingRes.text();
      const looksLike404 = /error-panel|Page not found|in the collection/i.test(body) && !/hero-slide/.test(body);
      if (missingRes.status !== 404 || !looksLike404) {
        failures.push({slug: '404', title: 'Missing-page handler', check: '404', url: missingUrl, error: 'Expected HTTP 404 with the 404 page, got HTTP ' + missingRes.status + (looksLike404 ? '' : ' and an unexpected page')});
      }
    } catch (error) {
      failures.push({slug: '404', title: 'Missing-page handler', check: '404', url: origin + '/__dd-health-missing', error: error.message || String(error)});
    }

    const queueAsset = (url, game) => { if (url && !assetOwners.has(url)) assetOwners.set(url, game); };

    async function checkGame(card) {
      let targetHtml = '';
      let targetFailed = false;
      try {
        const response = await request(card.target);
        const type = response.headers.get('content-type') || '';
        targetHtml = await response.text();
        pagesChecked += 1;
        if (response.status !== 200) { fail(card, 'page', card.target, 'HTTP ' + response.status); targetFailed = true; }
        else if (!/text\/html/i.test(type)) { fail(card, 'page', card.target, 'Unexpected content type: ' + (type || 'none')); targetFailed = true; }
        else if (/-play\.html$/i.test(new URL(card.target).pathname)) {
          if (!/id="play-stage"/.test(targetHtml)) { fail(card, 'page', card.target, 'Play page is missing the player stage'); targetFailed = true; }
        } else if (!/<iframe\b/i.test(targetHtml) && !/http-equiv=["']?refresh/i.test(targetHtml) && !/location\.replace/.test(targetHtml)) {
          fail(card, 'page', card.target, 'Game link is neither a play page nor a launcher'); targetFailed = true;
        }
        if (!targetFailed) {
          localImages(targetHtml, card.target, origin).forEach(url => queueAsset(url, card));
          for (const raw of extractLaunchTargets(targetHtml, card.target)) queueLauncher(raw, card, 1, card.target);
        }
      } catch (error) {
        pagesChecked += 1;
        fail(card, 'page', card.target, error.message || String(error));
        targetFailed = true;
      }
      if (card.image) {
        try {
          const imageUrl = new URL(card.image);
          if (imageUrl.origin === origin) queueAsset(imageUrl.href, card);
        } catch { /* ignore malformed card image URLs */ }
      }

      const guideUrl = origin + '/game/' + encodeURIComponent(card.slug) + '.html';
      try {
        const response = await request(guideUrl);
        const type = response.headers.get('content-type') || '';
        const html = await response.text();
        pagesChecked += 1;
        if (response.status !== 200) fail(card, 'guide', guideUrl, 'HTTP ' + response.status);
        else if (!/text\/html/i.test(type)) fail(card, 'guide', guideUrl, 'Unexpected content type: ' + (type || 'none'));
        else if (!/app-page guide-page/.test(html) || !/<h1[\s>]/i.test(html)) fail(card, 'guide', guideUrl, 'Guide page is missing its guide layout');
        else {
          localImages(html, guideUrl, origin).forEach(url => queueAsset(url, card));
          // A guide that sends Play to a framed play page for a top-level-only game is a dead end even when both
          // pages answer HTTP 200, so the guide and the card must use the same play target.
          const plays = guidePlayLinks(html, guideUrl, origin);
          if (!plays.length) fail(card, 'guide-play', guideUrl, 'Guide page has no Play link');
          else if (!plays.some(play => pageKey(play) === pageKey(card.target))) fail(card, 'guide-play', plays[0], 'Guide Play link does not match the game card target (' + card.target + ')');
        }
      } catch (error) {
        pagesChecked += 1;
        fail(card, 'guide', guideUrl, error.message || String(error));
      }
    }

    const queue = cards.slice();
    const workers = Array.from({length: Math.min(options.concurrency, queue.length)}, async () => {
      while (queue.length) {
        const card = queue.shift();
        await checkGame(card);
      }
    });
    await Promise.all(workers);

    // Follow launcher destinations up to two hops (play page -> wrapper -> game page) and
    // check each one, including DillDoe-hosted Pages projects and the author's Worker.
    async function checkLauncher(item) {
      if (seenLaunchers.has(item.url)) return;
      seenLaunchers.add(item.url);
      launchersChecked += 1;
      const check = new URL(item.url).origin === origin ? 'launcher' : 'target';
      try {
        const response = await request(item.url);
        const type = response.headers.get('content-type') || '';
        if (response.status < 200 || response.status >= 400) {
          await discard(response);
          fail(item.game, check, item.url, 'HTTP ' + response.status);
          return;
        }
        if (!/text\/html/i.test(type)) {
          await discard(response);
          fail(item.game, check, item.url, 'Unexpected content type: ' + (type || 'none'));
          return;
        }
        const html = await response.text();
        if (item.depth >= 2) return;
        for (const raw of extractLaunchTargets(html, item.url)) queueLauncher(raw, item.game, item.depth + 1, item.url);
      } catch (error) {
        fail(item.game, check, item.url, error.message || String(error));
      }
    }
    if (launcherQueue.length) {
      const launcherWorkers = Array.from({length: Math.min(options.concurrency, launcherQueue.length)}, async () => {
        while (launcherQueue.length) await checkLauncher(launcherQueue.shift());
      });
      await Promise.all(launcherWorkers);
    }

    const assetCheck = async url => {
      try {
        let response = await request(url, {method: 'HEAD', retries: 1});
        if (response.status === 405 || response.status === 501) {
          await discard(response);
          response = await request(url, {method: 'GET', retries: 1});
        }
        const type = response.headers.get('content-type') || '';
        await discard(response);
        if (response.status !== 200) return 'HTTP ' + response.status;
        if (/\.(webp|jpe?g|png|gif|svg|avif|ico)$/i.test(new URL(url).pathname) && type && !/^image\//i.test(type)) return 'Not an image (' + type + ')';
        return '';
      } catch (error) {
        return error.message || String(error);
      }
    };
    const assetEntries = [...assetOwners.entries()];
    await Promise.all(assetEntries.map(async ([url, game]) => {
      const error = await assetCheck(url);
      if (error) fail(game, 'asset', url, error);
    }));
    assetsChecked = assetEntries.length;
  } catch (error) {
    failures.push({slug: 'site', title: 'Game library', check: 'library', url: origin + '/games.html', error: error.message || String(error)});
  }

  const passed = failures.length === 0;
  const report = {origin, checkedAt, passed, games: cards.length, pagesChecked, launchersChecked, assetsChecked, failures};
  const summaryLines = [
    '## Game health check ' + (passed ? 'passed' : 'failed'),
    '',
    '- Origin: ' + origin,
    '- Checked at: ' + checkedAt,
    '- Games checked: ' + cards.length + (options.only ? ' (only `' + options.only + '`)' : ''),
    '- Pages checked: ' + pagesChecked,
    '- Launcher targets checked: ' + launchersChecked,
    '- Local assets checked: ' + assetsChecked,
    '- Failures: ' + failures.length,
    '',
  ];
  if (failures.length) {
    summaryLines.push('| Game | Check | URL | Error |', '| --- | --- | --- | --- |');
    for (const failure of failures.slice(0, 60)) {
      const cell = value => String(value).replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 260);
      summaryLines.push('| ' + cell(failure.title || failure.slug) + ' | ' + cell(failure.check) + ' | ' + cell(failure.url) + ' | ' + cell(failure.error) + ' |');
    }
    if (failures.length > 60) summaryLines.push('', '_Plus ' + (failures.length - 60) + ' more failures in the JSON report._');
    summaryLines.push('');
  } else {
    summaryLines.push('Every game page, launcher target, guide page, guide Play link, local image and the 404 handler passed the light health check.', '');
  }
  const summary = summaryLines.join('\n');

  await fs.writeFile(options.json, JSON.stringify(report, null, 2) + '\n');
  await fs.writeFile(options.summary, summary);
  if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');

  console.log('Checked ' + cards.length + ' games (' + pagesChecked + ' pages, ' + launchersChecked + ' launcher targets, ' + assetsChecked + ' local assets) on ' + origin + '.');
  if (failures.length) {
    console.error(failures.length + ' problem' + (failures.length === 1 ? '' : 's') + ' found:');
    for (const failure of failures.slice(0, 30)) console.error('- [' + failure.check + '] ' + (failure.title || failure.slug) + ': ' + failure.error + ' (' + failure.url + ')');
    if (failures.length > 30) console.error('...and ' + (failures.length - 30) + ' more in ' + options.json);
    process.exitCode = 1;
  } else {
    console.log('All game health checks passed.');
  }
}

main().catch(async error => {
  console.error('Game health check crashed:', error);
  try {
    await fs.writeFile('game-health-report.json', JSON.stringify({passed: false, failures: [{slug: 'site', title: 'Health check', check: 'run', error: String(error && error.message || error)}]}, null, 2) + '\n');
  } catch { /* nothing else to write */ }
  process.exitCode = 1;
});
