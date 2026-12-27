import fs from 'node:fs/promises';
import path from 'node:path';
import notes from './game-guides.mjs';
import gameScreenshots from './game-media.mjs';
import added from './game-added.json' with {type: 'json'};

const escape = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const decodeEntities = text => String(text).replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (m, e) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",nbsp:' '}[e]));
const publicOrigin = 'https://dilldoe-games.pages.dev';
const BRAND_LOGO = `<img class="brand-logo" src="/assets/logo-natsuki.png" alt="" width="512" height="512" decoding="async">`;
const initial = title => (title.replace(/^\W+/, '').match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase();
// Games that only run as the top page of the tab (isolation requirements or an author-hosted page) open their
// wrapper directly from the library card and guide. Their old -play pages forward to the wrapper.
const directTopLevel = new Set(['BloonsTD6', 'MKSM', 'NoImNotAHuman', 'BeachBuggyRacing', 'NBALive2000', 'GarfieldKart', 'PukeyGoddess']);

const themeHead = () => `<script src="/assets/site-theme.js?v=3"></script>
<link rel="icon" type="image/png" href="/assets/logo-natsuki.png">
<link rel="apple-touch-icon" href="/assets/logo-natsuki.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700;800;900&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site-theme.css?v=6">
<link rel="stylesheet" href="/assets/store.css?v=3">
<link rel="stylesheet" href="/assets/game-guide.css?v=7">`;

function appHeader(active) {
    return `<header class="store-header app-header">
  <div class="store-nav">
    <div class="store-nav-inner">
      <a class="store-brand" href="/" aria-label="DillDoe home">
        <span class="brand-mark" aria-hidden="true">${BRAND_LOGO}</span>
        <span class="brand-copy"><span class="brand-name">DillDoe</span><span class="brand-sub">Unblocked Games</span></span>
      </a>
      <nav class="store-links" aria-label="Primary">
        <a class="store-link" href="/">Games</a>
        <a class="store-link${active === 'games' ? ' is-active' : ''}" href="/games.html"${active === 'games' ? ' aria-current="page"' : ''}>Library</a>
        <a class="store-link" href="/Tools.html">Fun Stuff</a>
      </nav>
    </div>
  </div>
</header>`;
}

const appFooter = () => `<footer class="site-footer app-footer">
  <div class="site-footer-bottom">
    <span>© 2026 DillDoe · Free browser games</span>
    <span><a href="/privacy.html">Privacy</a> · <a href="/games.html">All games</a> · <a href="/assets/theme-credits.txt">Image credits</a></span>
  </div>
</footer>`;

function infoPanel(category) {
    return `<section class="app-panel app-info panel">
      <h2>Game info</h2>
      <dl>
        <div><dt>Genre</dt><dd><a href="/games.html?category=${encodeURIComponent(category)}">${escape(category)}</a></dd></div>
        <div><dt>Play mode</dt><dd>In browser</dd></div>
        <div><dt>Price</dt><dd>Free</dd></div>
        <div><dt>Install</dt><dd>Not needed</dd></div>
      </dl>
    </section>`;
}

function shotGallery(game, titleHtml) {
    const shots = gameScreenshots[game.slug];
    if (!shots || !shots.files.length) return '';
    const links = shots.files.map((file, index) => `<a href="${file}" target="_blank" rel="noopener" aria-label="${titleHtml} screenshot ${index + 1}"><img loading="lazy" decoding="async" width="960" height="540" src="${file}" alt="${titleHtml} screenshot ${index + 1}"></a>`).join('');
    return `<section class="app-panel panel app-shots" aria-labelledby="screenshots-title">
          <div class="app-shots-head">
            <h2 id="screenshots-title">Screenshots</h2>
            <span>${escape(shots.label || 'Official Steam store screenshots · ' + shots.name)}</span>
          </div>
          <div class="shot-grid">${links}</div>
        </section>`;
}

const moreCard = other => `<a class="more-card" href="/game/${encodeURIComponent(other.slug)}.html">
        <span class="more-thumb" data-initial="${escape(initial(other.title))}">${other.image ? `<img loading="lazy" decoding="async" src="${escape(other.image)}" alt="" onerror="this.remove()">` : ''}</span>
        <span class="more-info"><strong>${escape(other.title)}</strong><small>${escape(other.category)}</small></span>
        <span class="more-play" aria-hidden="true">▶</span>
      </a>`;

export async function buildGamePages(output) {
    const libraryPath = path.join(output, 'games.html');
    let library = await fs.readFile(libraryPath, 'utf8');
    const games = [...library.matchAll(/<a href="(games\/[^"?#]+\.html)" class="game-card">([\s\S]*?)<\/a>/g)].map(match => {
        const file = decodeURIComponent(match[1]);
        const title = decodeEntities(match[2].match(/<div class="game-title">([^<]+)<\/div>/)?.[1] || '');
        const rawImage = match[2].match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1] || '';
        const image = rawImage ? decodeEntities(rawImage) : '';
        const slug = path.basename(file, '.html');
        return {file, sourceHref: match[1], title, image, slug, category: notes[slug]?.[0] || 'Casual'};
    });
    if (!games.length) throw new Error('No library game links found; refusing to publish an empty guide catalog.');
    await fs.mkdir(path.join(output, 'game'), {recursive: true});
    const urls = ['/', '/games', '/privacy.html', '/Tools.html'];
    const gameList = [];
    for (const game of games) {
        if (!game.title || game.file.includes('..') || game.slug.includes('/')) throw new Error('Invalid game entry');
        await fs.access(path.join(output, game.file));

        const note = notes[game.slug] || ['Casual', 'Play ' + game.title + ' in your browser.', 'Follow on-screen prompts and controls to play.'];
        const [category, description, tip, controls] = note;
        game.category = category;
        const title = escape(game.title);

        const guideRoute = '/game/' + encodeURIComponent(game.slug) + '.html';
        const playRoute = '/' + game.file.split('/').map(encodeURIComponent).join('/');
        // The play page sits beside the game as games/<Name>-play.html, so the game's own
        // /games/<Name>* header rule gives it the same cross-origin isolation the game needs.
        const playPageFile = game.file.replace(/\.html$/, '-play.html');
        const playPageRoute = '/' + playPageFile.split('/').map(encodeURIComponent).join('/');
        const direct = directTopLevel.has(game.slug);
        const playTargetRoute = direct ? playRoute : playPageRoute;
        const related = games.filter(other => other !== game && other.category === category).slice(0, 3);
        const suggestions = related.length ? related : games.filter(other => other !== game).slice(0, 3);
        const heroArt = game.image ? `<img class="app-hero-bg" src="${escape(game.image)}" alt="" aria-hidden="true" onerror="this.remove()">` : '';
        const coverArt = game.image ? `<img src="${escape(game.image)}" alt="${title} cover art" decoding="async" onerror="this.remove()">` : '';
        const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#075a8a">
<title>${title} — Play &amp; Tips | DillDoe</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${publicOrigin}${guideRoute}">
<meta property="og:title" content="${title} | DillDoe">
<meta property="og:description" content="${escape(description)}">
<meta property="og:type" content="website"><meta property="og:url" content="${publicOrigin}${guideRoute}">
${themeHead()}
<script src="/assets/popunder.js?v=1" defer></script>
</head>
<body class="store-body app-page guide-page">
<a class="skip-link" href="#main">Skip to content</a>
${appHeader('games')}
<main id="main" class="app-main">
  <section class="app-hero">
    ${heroArt}
    <div class="app-hero-inner shell">
      <nav class="app-crumbs" aria-label="Breadcrumb"><a href="/games.html">All games</a><span aria-hidden="true">/</span><a href="/games.html?category=${encodeURIComponent(category)}">${escape(category)}</a><span aria-hidden="true">/</span><span aria-current="page">${title}</span></nav>
      <div class="app-hero-grid">
        <div class="app-cover" data-initial="${escape(initial(game.title))}">${coverArt}</div>
        <div class="app-hero-info">
          <span class="app-category">${escape(category)}</span>
          <h1>${title}</h1>
          <p class="app-lede">${escape(description)}</p>
          <div class="app-actions">
            <a class="btn btn-primary btn-lg guide-play" href="${playTargetRoute}"><span class="guide-play-icon" aria-hidden="true">▶</span><span>Play now</span></a>
            <span class="app-free">Free to play</span>
          </div>
          <p class="app-hero-note">Opens in the browser · No download needed</p>
        </div>
      </div>
    </div>
  </section>

  <div class="app-body shell">
    <div class="app-columns">
      <div class="app-main-col">
        <section class="app-panel panel">
          <h2>Getting started</h2>
          <ol class="app-steps">
            <li>Choose <strong>Play now</strong> to open the game. The first load can take longer while game files download.</li>
            <li>Use the game’s title screen or settings to check its keyboard, touch, or controller support.</li>
            <li>For more room, use the game’s fullscreen control when available. Use your browser’s Back button to return here.</li>
          </ol>
        </section>
        <section class="app-panel panel">
          <h2>Playing tips</h2>
          <p>${escape(tip)}</p>
        </section>
        ${shotGallery(game, title)}
        <section class="app-panel panel">
          <h2>If the game does not load</h2>
          <p>Check your connection and wait for any download progress to finish. Some games need a recent browser and enough free device storage. If controls do not respond, give the game focus and review its settings. Avoid clearing browser site data if you want to keep locally stored saves.</p>
          <p class="guide-report-line"><button type="button" class="btn btn-ghost" data-game-report-open>Not loading? Report a problem</button></p>
        </section>
      </div>
      <aside class="app-side-col">
        ${infoPanel(category)}
        <section class="app-panel app-side-cta panel">
          <span class="kicker">Ready when you are</span>
          <h2>Jump straight in</h2>
          <p>No launcher and no install. Press play and the game opens in the player.</p>
          <a class="btn btn-primary" href="${playTargetRoute}">▶ Play ${title}</a>
        </section>
      </aside>
    </div>

    <section class="more-games panel" aria-labelledby="more-games-title">
      <div class="section-head">
        <div class="section-head-copy">
          <span class="kicker">Keep playing</span>
          <h2 class="section-title" id="more-games-title">More like this</h2>
          <p class="section-sub">More ${escape(category)} picks from the library.</p>
        </div>
        <a class="section-link" href="/games.html?category=${encodeURIComponent(category)}">View genre →</a>
      </div>
      <div class="more-grid">${suggestions.map(moreCard).join('')}</div>
    </section>
  </div>
</main>
${appFooter()}
<script src="/assets/game-report.js?v=1" data-game="${escape(game.slug)}" data-title="${title}" defer></script>
<script src="/assets/player-gate.js?v=7" defer></script>
</body>
</html>`;
        await fs.writeFile(path.join(output, 'game', game.slug + '.html'), html);

        if (await fs.access(path.join(output, playPageFile)).then(() => true, () => false)) throw new Error('Play page would replace ' + playPageFile);
        const more = [...suggestions, ...games.filter(other => other !== game && !suggestions.includes(other))].slice(0, 6);
        await fs.writeFile(path.join(output, playPageFile), direct ? forwardToWrapper({title, playRoute}) : playPage({game, category, description, tip, controls, guideRoute, playRoute, more}));
        // Each game has one play target: the framed play page, or the top-level wrapper for direct games. Cards,
        // guide buttons and the old -play pages all use it so the guide and library cannot disagree.
        // The library's Newest / Oldest sort reads when each card was first added (vercel/game-added.json),
        // and the genre sidebar reads data-category.
        const addedAttr = added[game.file] ? ` data-added="${escape(added[game.file])}"` : '';
        const cardHref = playTargetRoute;
        library = library.replace(`href="${game.sourceHref}" class="game-card"`, `href="${cardHref}" class="game-card" data-category="${escape(category)}"${addedAttr}`);
        gameList.push({
            slug: game.slug,
            title: game.title,
            category,
            image: game.image,
            href: cardHref.startsWith('/') ? cardHref : '/' + cardHref,
            guide: guideRoute,
        });
        urls.push(guideRoute);
    }
    // A card whose artwork cannot load shows the game's initial in the same frame instead of a broken image.
    const cardFallback = `<style>.game-card .img-wrapper.dd-thumb-missing{display:grid;place-items:center;background:linear-gradient(135deg,var(--st-accent,#7fd0f5),color-mix(in srgb,var(--st-accent,#1d6fa5) 62%,#000))}.game-card .img-wrapper.dd-thumb-missing::before{content:attr(data-initial);position:static;font:800 2.8rem/1 var(--st-font-title,'Trebuchet MS',sans-serif);color:var(--st-btn-color,#fff);text-shadow:0 2px 6px #0006}</style><script>document.addEventListener('error',function(e){var img=e.target,box=img&&img.closest&&img.closest('.game-card .img-wrapper');if(!box||img.tagName!=='IMG')return;var t=(box.parentNode.querySelector('.game-title')||{}).textContent||'?';box.setAttribute('data-initial',(t.replace(/^\\\\W+/,'').charAt(0)||'?').toUpperCase());box.classList.add('dd-thumb-missing');img.remove();},true);</script>`;
    if (!library.includes('dd-thumb-missing')) library = library.replace(/<\/head\s*>/i, cardFallback + '</head>');
    await fs.writeFile(libraryPath, library);
    await fs.writeFile(path.join(output, 'game-list.json'), JSON.stringify({updated: new Date().toISOString(), count: gameList.length, games: gameList}, null, 2) + '\n');
    await fs.writeFile(path.join(output, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map(url => `  <url><loc>${escape(publicOrigin + url)}</loc></url>`).join('\n') + '\n</urlset>\n');
    await fs.writeFile(path.join(output, 'robots.txt'), 'User-agent: *\nAllow: /\n\nSitemap: ' + publicOrigin + '/sitemap.xml\n');
    console.log('Prepared ' + games.length + ' game pages with direct Play links.');
}

// Old links and bookmarks may still point at a -play page for a game that only runs top-level. Forward those
// pages to the wrapper so the game opens as the top page instead of inside an isolated frame.
function forwardToWrapper({title, playRoute}) {
    const target = escape(playRoute);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Play ${title} | DillDoe</title>
<meta http-equiv="refresh" content="0; url=${target}">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1019;color:#e8eef7;font:16px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}a{color:#7fd0f5}</style>
<script>window.location.replace(${JSON.stringify(playRoute)});</script>
</head>
<body>
<p>Opening ${title}… <a href="${target}">Continue</a></p>
</body>
</html>`;
}

// Steam-style player: banner ad, game stage, native ad, more games. Each ad runs in its own frame outside the
// game, and its slot stays hidden until an ad fills it, so a missing ad leaves no gap.
function playPage({game, category, description, tip, controls, guideRoute, playRoute, more}) {
    // Optional fourth notes field: [keys, action] pairs shown as a Controls panel under the player.
    const controlsPanel = Array.isArray(controls) && controls.length ? `<section class="play-controls app-panel panel" aria-labelledby="play-controls-title"><h2 id="play-controls-title">Controls</h2><ul>${controls.map(([keys, action]) => `<li><span class="play-keys">${String(keys).split(' / ').map(key => `<kbd>${escape(key)}</kbd>`).join(' / ')}</span><span>${escape(action)}</span></li>`).join('')}</ul></section>` : '';
    const title = escape(game.title);
    // The initial behind each picture is what shows if the artwork cannot load.
    const cards = more.map(moreCard).join('');
    const heroArt = game.image ? `<img class="app-hero-bg" src="${escape(game.image)}" alt="" aria-hidden="true" onerror="this.remove()">` : '';
    const coverArt = game.image ? `<img src="${escape(game.image)}" alt="${title} cover art" decoding="async" onerror="this.remove()">` : '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#075a8a">
<title>Play ${title} | DillDoe</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${publicOrigin}${guideRoute}">
${themeHead()}
<script src="/assets/popunder.js?v=1" defer></script>
</head>
<body class="store-body app-page play-page">
<a class="skip-link" href="#main">Skip to content</a>
${appHeader('games')}
<main id="main" class="app-main play-main">
  <section class="play-hero">
    ${heroArt}
    <div class="play-hero-inner shell">
      <nav class="app-crumbs" aria-label="Breadcrumb"><a href="/games.html">All games</a><span aria-hidden="true">/</span><a href="/games.html?category=${encodeURIComponent(category)}">${escape(category)}</a><span aria-hidden="true">/</span><a href="${guideRoute}">${title}</a><span aria-hidden="true">/</span><span aria-current="page">Play</span></nav>
      <div class="play-head">
        <div class="app-cover play-cover" data-initial="${escape(initial(game.title))}">${coverArt}</div>
        <div class="play-title-wrap">
          <span class="app-category">${escape(category)}</span>
          <h1>${title}</h1>
          <p class="app-lede">${escape(description)}</p>
        </div>
        <a class="btn btn-ghost" href="${guideRoute}">Tips &amp; help</a>
      </div>
    </div>
  </section>

  <div class="play-body shell">
    <aside class="dd-ad dd-ad-waiting" data-ad="/ads/banner.html" aria-label="Advertisement"><span class="dd-ad-label">Advertisement</span></aside>

    <div class="play-layout">
      <div class="play-main-col">
        <section class="play-stage-panel panel">
          <div class="play-stage" id="play-stage"><button type="button" class="guide-play play-start" id="play-start"><span class="guide-play-icon" aria-hidden="true">▶</span><span>Play ${title}</span></button></div>
          <div class="play-under">
            <div class="play-tools"><button type="button" class="play-fullscreen" id="play-fullscreen"><span aria-hidden="true">⛶</span> Fullscreen</button><a href="${playRoute}">Open on its own page</a><button type="button" class="play-report" id="game-report-open" data-report-game="${escape(game.slug)}" data-report-title="${title}">Not loading?</button></div>
            <p class="play-note">${escape(tip)} The first load can take a while; later visits load from your browser.</p>
          </div>
        </section>
        ${controlsPanel}
      </div>
      <aside class="play-side-col">
        ${infoPanel(category)}
        <section class="app-panel app-side-cta panel">
          <span class="kicker">Stuck or curious?</span>
          <h2>Tips &amp; controls</h2>
          <p>Read the game guide for getting started, controls and fixes if a game will not load.</p>
          <a class="btn btn-ghost" href="${guideRoute}">Open game guide</a>
        </section>
      </aside>
    </div>

    <aside class="dd-ad dd-ad-waiting" data-ad="/ads/native.html" aria-label="Advertisement"><span class="dd-ad-label">Advertisement</span></aside>

    <section class="more-games panel" aria-labelledby="more-games-title">
      <div class="section-head">
        <div class="section-head-copy">
          <span class="kicker">Keep playing</span>
          <h2 class="section-title" id="more-games-title">More games you might like</h2>
          <p class="section-sub">Pick another game and jump straight in.</p>
        </div>
        <a class="section-link" href="/games.html">Browse all →</a>
      </div>
      <div class="more-grid">${cards}</div>
    </section>
  </div>
</main>
<dialog class="report-dialog" id="game-report-dialog" aria-labelledby="game-report-title">
  <form class="report-form" id="game-report-form">
    <h2 id="game-report-title">Game not loading?</h2>
    <p>Tell us what happened with ${title}. Your report goes straight to the site owner.</p>
    <fieldset>
      <legend>What went wrong?</legend>
      <label><input type="radio" name="problem" value="not-loading" checked> The game page or game did not load</label>
      <label><input type="radio" name="problem" value="stuck-loading"> It stuck on the loading screen</label>
      <label><input type="radio" name="problem" value="controls"> Controls, sound or fullscreen did not work</label>
      <label><input type="radio" name="problem" value="other"> Something else</label>
    </fieldset>
    <label class="report-details">Details (optional)
      <span>What happened? Up to 300 characters.</span>
      <textarea name="details" maxlength="300" rows="3" placeholder="For example: stuck at 40% for ten minutes"></textarea>
    </label>
    <p class="report-status" role="status" aria-live="polite" id="game-report-status"></p>
    <div class="report-actions">
      <button type="button" class="btn btn-ghost" id="game-report-cancel">Cancel</button>
      <button type="submit" class="btn btn-primary" id="game-report-send">Send report</button>
    </div>
  </form>
</dialog>
${appFooter()}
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
})();
</script>
<script>
(function () {
  var dialog = document.getElementById('game-report-dialog');
  var open = document.getElementById('game-report-open');
  if (!dialog || !open || typeof dialog.showModal !== 'function') return;
  var form = document.getElementById('game-report-form');
  var status = document.getElementById('game-report-status');
  var send = document.getElementById('game-report-send');
  var cancel = document.getElementById('game-report-cancel');
  var closeTimer = 0;
  function clearCloseTimer() { if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; } }
  function setStatus(text, kind) {
    status.textContent = text || '';
    status.classList.toggle('is-error', kind === 'error');
    status.classList.toggle('is-ok', kind === 'ok');
  }
  open.addEventListener('click', function () {
    clearCloseTimer();
    form.reset();
    setStatus('');
    dialog.showModal();
    var checked = form.querySelector('input[name="problem"]:checked');
    if (checked) checked.focus();
  });
  cancel.addEventListener('click', function () { clearCloseTimer(); dialog.close(); });
  dialog.addEventListener('click', function (event) { if (event.target === dialog) { clearCloseTimer(); dialog.close(); } });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (send.disabled) return;
    var data = new FormData(form);
    var payload = {
      game: open.getAttribute('data-report-game') || '',
      title: open.getAttribute('data-report-title') || '',
      problem: String(data.get('problem') || 'not-loading'),
      details: String(data.get('details') || '').trim().slice(0, 300)
    };
    send.disabled = true;
    setStatus('Sending report…');
    fetch('/api/player/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), credentials: 'same-origin' })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) { return { ok: response.ok, status: response.status, body: body }; });
      })
      .then(function (result) {
        if (!result.ok) throw new Error(result.body && result.body.error ? result.body.error : 'The report could not be sent.');
        setStatus('Thanks — your report was sent. We will take a look.', 'ok');
        form.reset();
        clearCloseTimer();
        closeTimer = setTimeout(function () { closeTimer = 0; if (dialog.open) dialog.close(); }, 1800);
      })
      .catch(function (error) {
        setStatus((error && error.message) || 'Could not send the report. Check your connection and try again.', 'error');
      })
      .finally(function () { send.disabled = false; });
  });
})();
</script>
<script src="/assets/ad-slots.js?v=2" defer></script>
<script src="/assets/player-gate.js?v=7" defer></script>
</body>
</html>`;
}
