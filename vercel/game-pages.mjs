import fs from 'node:fs/promises';
import path from 'node:path';
import notes from './game-guides.mjs';
import added from './game-added.json' with {type: 'json'};

const escape = text => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const publicOrigin = 'https://dilldoe-games.pages.dev';

export async function buildGamePages(output) {
    const libraryPath = path.join(output, 'games.html');
    let library = await fs.readFile(libraryPath, 'utf8');
    const games = [...library.matchAll(/<a href="(games\/[^"?#]+\.html)" class="game-card">([\s\S]*?)<\/a>/g)].map(match => {
        const file = decodeURIComponent(match[1]);
        const title = match[2].match(/<div class="game-title">([^<]+)<\/div>/)?.[1];
        const image = match[2].match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1] || '';
        return {file, sourceHref: match[1], title, image, slug: path.basename(file, '.html')};
    });
    if (!games.length) throw new Error('No library game links found; refusing to publish an empty guide catalog.');
    await fs.mkdir(path.join(output, 'game'), {recursive: true});
    const urls = ['/', '/games', '/privacy.html'];
    for (const game of games) {
        if (!game.title || game.file.includes('..') || game.slug.includes('/')) throw new Error('Invalid game entry');
        await fs.access(path.join(output, game.file));

        const note = notes[game.slug] || ['Casual', 'Play ' + game.title + ' in your browser.', 'Follow on-screen prompts and controls to play.'];
        const [category, description, tip, controls] = note;

        const guideRoute = '/game/' + encodeURIComponent(game.slug) + '.html';
        const playRoute = '/' + game.file.split('/').map(encodeURIComponent).join('/');
        // The play page sits beside the game as games/<Name>-play.html, so the game's own
        // /games/<Name>* header rule gives it the same cross-origin isolation the game needs.
        const playPageFile = game.file.replace(/\.html$/, '-play.html');
        const playPageRoute = '/' + playPageFile.split('/').map(encodeURIComponent).join('/');
        const related = games.filter(other => other !== game && notes[other.slug]?.[0] === category).slice(0, 3);
        const suggestions = related.length ? related : games.filter(other => other !== game).slice(0, 3);
        const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(game.title)} — Play &amp; Tips | DillDoe</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${publicOrigin}${guideRoute}">
<meta property="og:title" content="${escape(game.title)} | DillDoe">
<meta property="og:description" content="${escape(description)}">
<meta property="og:type" content="website"><meta property="og:url" content="${publicOrigin}${guideRoute}">
<link rel="stylesheet" href="/assets/game-guide.css?v=3"><link rel="stylesheet" href="/assets/site-theme.css?v=3"><script src="/assets/site-theme.js?v=2"></script>
<script src="/assets/popunder.js?v=1"></script>
</head><body>
<nav class="guide-nav" aria-label="Main navigation"><a href="/games">← Game library</a><a href="/index.html">Home</a></nav>
<main class="game-guide">
<div class="guide-titlebar"><span class="guide-app-icon" aria-hidden="true">▶</span><span>DillDoe_Unblocked_v2.0.exe</span><span class="guide-window-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>
<div class="guide-content">
<div class="guide-category">${escape(category)}</div>
<h1>${escape(game.title)}</h1>
<div class="guide-intro"><div><p>${escape(description)}</p>
<a class="guide-play" href="${playPageRoute}"><span class="guide-play-icon" aria-hidden="true">▶</span><span>Play ${escape(game.title)}</span></a>
<p class="guide-note">Opens the game player.</p></div>
</div>
<div class="guide-details"><section class="guide-panel guide-panel-wide"><h2>Getting started</h2>
<ol class="guide-instructions"><li>Choose Play to open the game. The first load can take longer while game files download.</li><li>Use the game’s title screen or settings to check its keyboard, touch, or controller support.</li><li>For more room, use the game’s fullscreen control when available. Use your browser’s Back button to return here.</li></ol>
</section><section class="guide-panel"><h2>Playing tips</h2><p>${escape(tip)}</p></section>
<section class="guide-panel"><h2>If the game does not load</h2><p>Check your connection and wait for any download progress to finish. Some games need a recent browser and enough free device storage. If controls do not respond, give the game focus and review its settings. Avoid clearing browser site data if you want to keep locally stored saves.</p></section>
<section class="guide-panel guide-panel-wide"><h2>More to explore</h2><ul class="guide-related">${suggestions.map(other => `<li><a href="/game/${encodeURIComponent(other.slug)}.html">${escape(other.title)}</a></li>`).join('')}</ul></section></div>
</div></main><footer class="guide-footer"><span><a href="/privacy.html">Privacy</a> · <a href="/games">All games</a></span></footer>
</body></html>`;
        const gatedHtml = html.replace('</body>', '<script src="/assets/player-gate.js?v=6" defer></script></body>');
        await fs.writeFile(path.join(output, 'game', game.slug + '.html'), gatedHtml);
        if (await fs.access(path.join(output, playPageFile)).then(() => true, () => false)) throw new Error('Play page would replace ' + playPageFile);
        const more = [...suggestions, ...games.filter(other => other !== game && !suggestions.includes(other))].slice(0, 6);
        await fs.writeFile(path.join(output, playPageFile), playPage({game, category, description, tip, controls, guideRoute, playRoute, more}));
        // MKSM, No I'm Not a Human and Beach Buggy Racing run only as top-level isolated pages, so their
        // cards open the wrapper that sends the player there instead of the play page, which would frame them.
        // The library's Newest / Oldest sort reads when each card was first added (vercel/game-added.json).
        const addedAttr = added[game.file] ? ` data-added="${escape(added[game.file])}"` : '';
        const cardHref = ['BloonsTD6', 'MKSM', 'NoImNotAHuman', 'BeachBuggyRacing', 'NBALive2000', 'GarfieldKart'].includes(game.slug) ? game.sourceHref : playPageRoute;
        library = library.replace(`href="${game.sourceHref}" class="game-card"`, `href="${cardHref}" class="game-card"${addedAttr}`);
        urls.push(guideRoute);
    }
    // A card whose artwork cannot load shows the game's initial in the same frame instead of a broken image.
    const cardFallback = `<style>.game-card .img-wrapper.dd-thumb-missing{display:grid;place-items:center;background:linear-gradient(135deg,#7fd0f5,#1d6fa5)}.game-card .img-wrapper.dd-thumb-missing::before{content:attr(data-initial);position:static;font:bold 2.6rem/1 'Trebuchet MS',sans-serif;color:#fff;text-shadow:0 2px 6px #0006}</style><script>document.addEventListener('error',function(e){var img=e.target,box=img&&img.closest&&img.closest('.game-card .img-wrapper');if(!box||img.tagName!=='IMG')return;var t=(box.parentNode.querySelector('.game-title')||{}).textContent||'?';box.setAttribute('data-initial',(t.replace(/^\\W+/,'').charAt(0)||'?').toUpperCase());box.classList.add('dd-thumb-missing');img.remove();},true);</script>`;
    if (!library.includes('dd-thumb-missing')) library = library.replace(/<\/head\s*>/i, cardFallback + '</head>');
    await fs.writeFile(libraryPath, library);
    await fs.writeFile(path.join(output, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map(url => `  <url><loc>${escape(publicOrigin + url)}</loc></url>`).join('\n') + '\n</urlset>\n');
    await fs.writeFile(path.join(output, 'robots.txt'), 'User-agent: *\nAllow: /\n\nSitemap: ' + publicOrigin + '/sitemap.xml\n');
    console.log('Prepared ' + games.length + ' game pages with direct Play links.');
}

const initial = title => (title.replace(/^\W+/, '').match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase();
const playPageHref = other => '/' + other.file.replace(/\.html$/, '-play.html').split('/').map(encodeURIComponent).join('/');

// Header, ad, title and description, the game, ad, more games. Each ad runs in its own frame outside the
// game, and its slot stays hidden until an ad fills it, so a missing ad leaves no gap.
function playPage({game, category, description, tip, controls, guideRoute, playRoute, more}) {
    // Optional fourth notes field: [keys, action] pairs shown as a Controls panel under the player.
    const controlsPanel = Array.isArray(controls) && controls.length ? `<section class="play-controls" aria-labelledby="play-controls-title"><h2 id="play-controls-title">Controls</h2><ul>${controls.map(([keys, action]) => `<li><span class="play-keys">${String(keys).split(' / ').map(key => `<kbd>${escape(key)}</kbd>`).join(' / ')}</span><span>${escape(action)}</span></li>`).join('')}</ul></section>` : '';
    const title = escape(game.title);
    // The initial behind each picture is what shows if the artwork cannot load.
    const cards = more.map(other => `<a class="more-card" href="${playPageHref(other)}"><span class="more-thumb" data-initial="${escape(initial(other.title))}">${other.image ? `<img loading="lazy" decoding="async" src="${escape(other.image)}" alt="" onerror="this.remove()">` : ''}</span><span>${escape(other.title)}</span></a>`).join('');
    return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Play ${title} | DillDoe</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${publicOrigin}${guideRoute}">
<link rel="stylesheet" href="/assets/game-guide.css?v=3">
<link rel="stylesheet" href="/assets/site-theme.css?v=3">
<script src="/assets/site-theme.js?v=2"></script>
<script src="/assets/popunder.js?v=1"></script>
</head><body class="play-page">
<nav class="guide-nav" aria-label="Main navigation"><a href="/games">← Game library</a><a href="/index.html">Home</a><a href="${guideRoute}">Tips &amp; help</a></nav>
<aside class="dd-ad dd-ad-waiting" data-ad="/ads/banner.html" aria-label="Advertisement"><span class="dd-ad-label">Advertisement</span></aside>
<main class="game-guide">
<div class="guide-titlebar"><span class="guide-app-icon" aria-hidden="true">▶</span><span>${title}</span><span class="guide-window-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>
<div class="guide-content">
<div class="guide-category">${escape(category)}</div>
<h1>${title}</h1>
<p>${escape(description)}</p>
<div class="play-stage" id="play-stage"><button type="button" class="guide-play play-start" id="play-start"><span class="guide-play-icon" aria-hidden="true">▶</span><span>Play ${title}</span></button></div>
<div class="play-tools"><button type="button" class="play-fullscreen" id="play-fullscreen"><span aria-hidden="true">⛶</span> Fullscreen</button><a href="${playRoute}">Open the game on its own page</a></div>
${controlsPanel}
<p class="guide-note">${escape(tip)} The first load can take a while; later visits load from your browser.</p>
</div></main>
<aside class="dd-ad dd-ad-waiting" data-ad="/ads/native.html" aria-label="Advertisement"><span class="dd-ad-label">Advertisement</span></aside>
<section class="more-games" aria-labelledby="more-games-title"><h2 id="more-games-title">More Games You Might Like</h2><div class="more-grid">${cards}</div></section>
<footer class="guide-footer"><span><a href="/privacy.html">Privacy</a> · <a href="/games">All games</a></span></footer>
<script>
(function () {
  var stage = document.getElementById('play-stage'), fullscreen = document.getElementById('play-fullscreen');
  function startGame() {
    if (stage.classList.contains('playing')) return;
    var frame = document.createElement('iframe');
    frame.src = ${JSON.stringify(playRoute + '?embed=1')};
    frame.title = ${JSON.stringify(game.title)};
    frame.allow = 'cross-origin-isolated; fullscreen; autoplay; gamepad; clipboard-read; clipboard-write';
    frame.allowFullscreen = true;
    stage.textContent = '';
    stage.appendChild(frame);
    stage.classList.add('playing');
    stage.scrollIntoView({block: 'center'});
    frame.focus();
  }
  document.getElementById('play-start').addEventListener('click', startGame);
  // Fullscreen used to stretch the game frame to the screen, so games laid themselves out again inside the new
  // shape and looked zoomed in and clipped. Keep the frame at the size it has on the page and scale it to fit.
  var baseW = 0, baseH = 0, fsFrame = null;
  // Only this stage's own fullscreen needs the fallback fit below. Game pages have
  // their own Fullscreen button, and that makes the game frame itself the fullscreen
  // element; scaling it then put the game in the wrong place with its clicks landing
  // somewhere else, which looked like a game that would not respond.
  function isFullscreen() {
    var el = document.fullscreenElement || document.webkitFullscreenElement;
    return el === stage;
  }
  function fitFullscreen() {
    var frame = stage.querySelector('iframe');
    if (!frame) return;
    if (!isFullscreen()) {
      if (frame.getAttribute('style')) frame.removeAttribute('style');
      fsFrame = null;
      return;
    }
    fsFrame = frame;
    if (!baseW || !baseH) return;
    var scale = Math.min(stage.clientWidth / baseW, stage.clientHeight / baseH);
    if (!(scale > 0) || !isFinite(scale)) return;
    frame.style.inset = 'auto';
    frame.style.left = '50%';
    frame.style.top = '50%';
    frame.style.width = baseW + 'px';
    frame.style.height = baseH + 'px';
    frame.style.transform = 'translate(-50%, -50%) scale(' + scale + ')';
  }
  function rememberStageSize() {
    if (isFullscreen()) return;
    baseW = stage.clientWidth; baseH = stage.clientHeight;
  }
  if (window.ResizeObserver) new ResizeObserver(rememberStageSize).observe(stage);
  window.addEventListener('resize', rememberStageSize);
  rememberStageSize();
  document.addEventListener('fullscreenchange', fitFullscreen);
  document.addEventListener('webkitfullscreenchange', fitFullscreen);
  window.addEventListener('resize', fitFullscreen);
  fullscreen.addEventListener('click', function () {
    startGame();
    var go = stage.requestFullscreen || stage.webkitRequestFullscreen;
    if (go) Promise.resolve(go.call(stage)).catch(function () {});
    var frame = stage.querySelector('iframe'); if (frame) frame.focus();
  });
  // Ads run in plain frames, so stop any script (an ad's included) from sending this page to another site
  // without a click; the player's own links are clicks and still work. Chrome and Edge support this.
  if (window.navigation && navigation.addEventListener) navigation.addEventListener('navigate', function (event) {
    try {
      if (!event.userInitiated && event.cancelable && new URL(event.destination.url).origin !== location.origin) event.preventDefault();
    } catch (e) {}
  });
  var slots = [].slice.call(document.querySelectorAll('[data-ad]'));
  function load() {
    slots.forEach(function (slot) {
      var frame = document.createElement('iframe');
      frame.title = 'Advertisement';
      // A plain frame on this site, as on the home page: ad networks refuse sandboxed frames. On a game page that
      // needs cross-origin isolation the frame must be credentialless, or the browser blocks it.
      if (window.crossOriginIsolated) frame.setAttribute('credentialless', '');
      frame.setAttribute('scrolling', 'no');
      frame.src = slot.getAttribute('data-ad');
      slot.appendChild(frame);
      slot.frame = frame;
    });
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.ddAd !== 1) return;
    slots.forEach(function (slot) {
      if (!slot.frame || slot.frame.contentWindow !== event.source) return;
      var height = Math.min(Number(data.h) || 0, 420);
      slot.frame.style.height = height + 'px';
      slot.classList.toggle('dd-ad-waiting', !height);
    });
  });
  if (document.readyState === 'complete') load(); else window.addEventListener('load', load);
})();
</script>
<script src="/assets/player-gate.js?v=6" defer></script>
</body></html>`;
}
