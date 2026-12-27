// Daily game pick and the "Surprise me" button. Both read the published game list so a
// pick always points at a real, playable game, and fall back to the library markup.
(function () {
  'use strict';

  var FALLBACK = [
    { slug: 'GTA5', title: 'Grand Theft Auto V', category: 'Action', image: '/assets/game-thumbnails/gta5.jpg', href: '/games/GTA5-play.html', guide: '/game/GTA5.html' },
    { slug: 'Superliminal', title: 'Superliminal', category: 'Puzzle', image: '/assets/game-thumbnails/superliminal.webp', href: '/games/Superliminal-play.html', guide: '/game/Superliminal.html' },
    { slug: 'Cuphead', title: 'Cuphead', category: 'Platformer', image: '/assets/game-thumbnails/cuphead.jpg', href: '/games/Cuphead-play.html', guide: '/game/Cuphead.html' },
    { slug: 'FnafIntoThePit', title: 'FNAF: Into the Pit', category: 'Horror', image: '/assets/game-thumbnails/fnaf-into-the-pit.webp', href: '/games/FnafIntoThePit-play.html', guide: '/game/FnafIntoThePit.html' },
    { slug: 'Persona4', title: 'Persona 4', category: 'Role-playing', image: '/assets/game-thumbnails/persona4.jpg', href: '/games/Persona4-play.html', guide: '/game/Persona4.html' },
    { slug: 'Webfishing', title: 'WEBFISHING', category: 'Casual', image: '/assets/game-thumbnails/webfishing.webp', href: '/games/Webfishing-play.html', guide: '/game/Webfishing.html' },
    { slug: 'PukeyGoddess', title: 'Drunken Goddess Reflux', category: 'Adventure', image: '/assets/game-thumbnails/pukey-goddess.jpg', href: '/games/PukeyGoddess.html', guide: '/game/PukeyGoddess.html' },
    { slug: 'StartupCompany', title: 'Startup Company', category: 'Simulation', image: '/assets/game-thumbnails/startup-company.jpg', href: '/games/StartupCompany-play.html', guide: '/game/StartupCompany.html' },
    { slug: 'AODDefense', title: 'Army of Darkness Defense', category: 'Action', image: '/assets/game-thumbnails/aod-defense.jpg', href: '/games/AODDefense-play.html', guide: '/game/AODDefense.html' }
  ];

  function absolute(path) {
    if (!path) return '/games.html';
    if (/^https?:\/\//i.test(path)) return path;
    return path.charAt(0) === '/' ? path : '/' + path;
  }

  function slugFromHref(href) {
    var clean = String(href || '').split(/[?#]/)[0].replace(/\/+$/, '');
    var file = clean.split('/').pop() || '';
    try { file = decodeURIComponent(file); } catch (error) { /* keep the raw name */ }
    return file.replace(/-play\.html$/i, '').replace(/\.html$/i, '');
  }

  function normalize(list) {
    return (Array.isArray(list) ? list : []).map(function (item) {
      if (!item || !item.href) return null;
      var slug = item.slug || slugFromHref(item.href);
      if (!slug) return null;
      return {
        slug: slug,
        title: item.title || slug,
        category: item.category || 'Game',
        image: absolute(item.image || ''),
        href: absolute(item.href),
        guide: absolute(item.guide || ('/game/' + encodeURIComponent(slug) + '.html'))
      };
    }).filter(Boolean);
  }

  async function fromLibraryMarkup() {
    var response = await fetch('/games.html', { cache: 'no-store' });
    if (!response.ok) return [];
    var doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    var cards = doc.querySelectorAll('#gamesGrid a.game-card');
    var base = location.origin + '/games.html';
    var list = [];
    Array.prototype.forEach.call(cards, function (card) {
      if (card.hasAttribute('data-not-game') || card.getAttribute('data-not-game') === 'true') return;
      var raw = card.getAttribute('href');
      if (!raw) return;
      var url = new URL(raw, base);
      var slug = slugFromHref(url.pathname);
      if (!slug) return;
      var titleNode = card.querySelector('.game-title');
      var imageNode = card.querySelector('img');
      list.push({
        slug: slug,
        title: (titleNode && titleNode.textContent.trim()) || slug,
        category: card.getAttribute('data-category') || 'Game',
        image: imageNode ? absolute(imageNode.getAttribute('src') || '') : '',
        href: url.pathname + url.search,
        guide: '/game/' + encodeURIComponent(slug) + '.html'
      });
    });
    return list;
  }

  var gamesPromise = null;
  function getGames() {
    if (!gamesPromise) {
      gamesPromise = (async function () {
        try {
          var response = await fetch('/game-list.json', { cache: 'no-store' });
          if (response.ok) {
            var data = await response.json();
            var list = normalize(data && data.games ? data.games : data);
            if (list.length) return list;
          }
        } catch (error) { /* fall back to the library page */ }
        try {
          var parsed = await fromLibraryMarkup();
          if (parsed.length) return parsed;
        } catch (error) { /* fall back to the built-in list */ }
        return FALLBACK.slice();
      })();
    }
    return gamesPromise;
  }

  function hashString(text) {
    var hash = 2166136261;
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function utcDateKey() {
    return new Date().toISOString().slice(0, 10);
  }

  async function fillDailyPick() {
    var panel = document.querySelector('[data-daily-pick]');
    if (!panel) return;
    var games = await getGames();
    if (!games.length) return;
    var game = games[hashString('dilldoe-daily:' + utcDateKey()) % games.length];
    var image = panel.querySelector('[data-daily-image]');
    var title = panel.querySelector('[data-daily-title]');
    var category = panel.querySelector('[data-daily-category]');
    var play = panel.querySelector('[data-daily-play]');
    var details = panel.querySelector('[data-daily-details]');
    if (image) {
      image.src = game.image;
      image.alt = game.title + ' cover art';
    }
    if (title) title.textContent = game.title;
    if (category) category.textContent = game.category;
    if (play) {
      play.href = game.href;
      play.setAttribute('aria-label', 'Play ' + game.title);
    }
    if (details) {
      details.href = game.guide;
      details.setAttribute('aria-label', 'Game details for ' + game.title);
    }
    panel.hidden = false;
  }

  var lastSurprise = '';
  async function surprise() {
    var buttons = document.querySelectorAll('[data-surprise-me]');
    var cards = [];
    var grid = document.getElementById('gamesGrid');
    if (grid && document.body && document.body.contains(grid)) {
      Array.prototype.forEach.call(grid.querySelectorAll('a.game-card'), function (card) {
        if (card.hasAttribute('data-not-game') || card.getAttribute('data-not-game') === 'true') return;
        if (card.hidden || card.offsetParent === null) return;
        var raw = card.getAttribute('href');
        if (!raw) return;
        var titleNode = card.querySelector('.game-title');
        cards.push({
          title: (titleNode && titleNode.textContent.trim()) || 'random game',
          href: new URL(raw, location.href).href
        });
      });
    }
    if (!cards.length) {
      Array.prototype.forEach.call(buttons, function (button) { button.disabled = true; });
      try {
        var games = await getGames();
        cards = games.map(function (game) {
          return { title: game.title, href: new URL(game.href, location.origin).href };
        });
      } finally {
        Array.prototype.forEach.call(buttons, function (button) { button.disabled = false; });
      }
    }
    if (!cards.length) {
      window.location.href = '/games.html';
      return;
    }
    var options = cards.length > 1 ? cards.filter(function (card) { return card.href !== lastSurprise; }) : cards;
    var choice = options[Math.floor(Math.random() * options.length)];
    lastSurprise = choice.href;
    window.location.href = choice.href;
  }

  document.addEventListener('click', function (event) {
    var button = event.target && event.target.closest ? event.target.closest('[data-surprise-me]') : null;
    if (!button) return;
    event.preventDefault();
    surprise();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fillDailyPick);
  else fillDailyPick();
})();
