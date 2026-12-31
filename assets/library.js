/* DillDoe library: card metadata, live search, genre filters and sorting. */
(function () {
  'use strict';

  var grid = document.getElementById('gamesGrid');
  if (!grid) return;

  var searchInputs = Array.prototype.slice.call(document.querySelectorAll('[data-game-search]'));
  var mainSearch = document.getElementById('searchInput');
  var sortSelect = document.getElementById('sortSelect');
  var gameCount = document.getElementById('gameCount');
  var searchCount = document.getElementById('searchCount');
  var noResults = document.getElementById('noResults');
  var libraryHeading = document.getElementById('libraryHeading');
  var genreList = document.getElementById('genreFilters');
  var SORT_KEY = 'dilldoe-library-sort';
  /* Most popular snaps these slugs to the top of the grid in this order. */
  var PIN_TOP = ['ProjectSekai'];
  /* These featured slugs sit right below the pinned games and the top two games by play count, so on a four-column desktop grid they open the second row. */
  var FEATURED_TOP = ['ClashRoyale', 'MinecraftRust', 'PixelGun3D'];
  var FEATURED_AFTER = 2;
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var cards = Array.prototype.slice.call(grid.querySelectorAll('.game-card'));
  var originalOrder = cards.slice();
  var isGame = function (card) { return card.getAttribute('data-not-game') !== 'true'; };
  var cardTitle = function (card) {
    var node = card.querySelector('.game-title');
    return (node ? node.textContent : '').trim();
  };
  var cardCategory = function (card) {
    if (!isGame(card)) return 'Community';
    var category = (card.getAttribute('data-category') || '').trim();
    return category || 'Casual';
  };

  /* Add category + play hint under every card. */
  cards.forEach(function (card) {
    if (card.querySelector('.game-meta')) return;
    var meta = document.createElement('div');
    meta.className = 'game-meta';
    meta.setAttribute('aria-hidden', 'true');
    var cat = document.createElement('span');
    cat.className = 'game-cat';
    cat.textContent = cardCategory(card);
    var play = document.createElement('span');
    play.className = 'game-play';
    play.textContent = isGame(card) ? 'Play free →' : 'Open';
    meta.appendChild(cat);
    meta.appendChild(play);
    card.appendChild(meta);
  });

  var gameCards = originalOrder.filter(isGame);
  var totalGames = gameCards.length;

  /* Totals shown in the banner, heading and search placeholder. */
  Array.prototype.forEach.call(document.querySelectorAll('[data-game-total]'), function (node) {
    node.textContent = totalGames.toLocaleString();
  });
  searchInputs.forEach(function (input) {
    if (input.matches('.nav-search input')) input.placeholder = 'Search games…';
    else input.placeholder = 'Search ' + totalGames.toLocaleString() + ' games…';
  });
  if (gameCount) gameCount.textContent = totalGames.toLocaleString();

  /* ---------- Genre sidebar ---------- */
  var counts = {};
  gameCards.forEach(function (card) {
    var category = cardCategory(card);
    counts[category] = (counts[category] || 0) + 1;
  });
  var categories = Object.keys(counts).sort(function (a, b) {
    return counts[b] - counts[a] || a.localeCompare(b);
  });
  var activeGenre = 'All';
  var genreButtons = [];
  var params = new URLSearchParams(window.location.search);
  var initialGenre = (params.get('category') || '').trim();
  var initialQuery = (params.get('q') || '').trim();

  function buildGenreList() {
    if (!genreList) return;
    genreList.textContent = '';
    genreButtons = [];
    var entries = [{ name: 'All', count: totalGames }].concat(categories.map(function (name) { return { name: name, count: counts[name] }; }));
    entries.forEach(function (entry) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'genre-btn';
      button.setAttribute('data-genre', entry.name);
      button.setAttribute('aria-pressed', entry.name === activeGenre ? 'true' : 'false');
      var label = document.createElement('span');
      label.textContent = entry.name;
      var count = document.createElement('span');
      count.className = 'genre-count';
      count.textContent = entry.count;
      button.appendChild(label);
      button.appendChild(count);
      if (entry.name === activeGenre) button.classList.add('is-active');
      button.addEventListener('click', function () {
        activeGenre = entry.name;
        genreButtons.forEach(function (btn) {
          var active = btn === button;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        applyFilters();
      });
      genreList.appendChild(button);
      genreButtons.push(button);
    });
  }

  if (initialGenre) {
    var canonical = categories.find(function (name) { return name.toLowerCase() === initialGenre.toLowerCase(); });
    if (canonical) activeGenre = canonical;
  }
  buildGenreList();

  /* ---------- Search + genre filter ---------- */
  var query = initialQuery;
  searchInputs.forEach(function (input) { input.value = initialQuery; });

  function applyFilters() {
    var needle = query.trim().toLowerCase();
    var matching = 0;
    cards.forEach(function (card) {
      var game = isGame(card);
      var category = cardCategory(card);
      var genreMatch = activeGenre === 'All' || category === activeGenre;
      var queryMatch = !needle || (cardTitle(card) + ' ' + category).toLowerCase().includes(needle);
      var visible = game ? (genreMatch && queryMatch) : (!needle && activeGenre === 'All');
      card.style.display = visible ? 'flex' : 'none';
      if (game && visible) matching++;
    });

    var filtered = !!needle || activeGenre !== 'All';
    if (gameCount) gameCount.textContent = totalGames.toLocaleString();
    if (searchCount) {
      searchCount.hidden = !filtered;
      if (needle && activeGenre !== 'All') searchCount.textContent = ' • ' + matching + ' in ' + activeGenre + ' matching “' + query.trim() + '”';
      else if (needle) searchCount.textContent = ' • ' + matching + ' matching “' + query.trim() + '”';
      else searchCount.textContent = ' • ' + matching + ' shown';
    }
    if (libraryHeading) {
      if (needle && activeGenre !== 'All') libraryHeading.textContent = activeGenre + ' · Search';
      else if (activeGenre !== 'All') libraryHeading.textContent = activeGenre;
      else if (needle) libraryHeading.textContent = 'Search results';
      else libraryHeading.textContent = 'All games';
    }
    if (noResults) noResults.hidden = matching > 0;
    document.title = filtered ? 'Browse games · DillDoe' : 'Games · DillDoe';
  }

  function setQuery(value, source) {
    query = value;
    searchInputs.forEach(function (input) { if (input !== source) input.value = value; });
    applyFilters();
  }

  searchInputs.forEach(function (input) {
    input.addEventListener('input', function () { setQuery(input.value, input); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && input.value) {
        event.preventDefault();
        setQuery('', input);
      }
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-library-search-form]'), function (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var input = form.querySelector('[data-game-search]');
      if (input) setQuery(input.value, input);
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-clear-filters]'), function (btn) {
    btn.addEventListener('click', function () {
      activeGenre = 'All';
      genreButtons.forEach(function (button) {
        var active = button.getAttribute('data-genre') === 'All';
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      setQuery('', null);
      if (mainSearch) mainSearch.focus();
    });
  });

  /* ---------- Sorting ---------- */
  function cardSlug(card) {
    var file = (card.getAttribute('href') || '').split(/[?#]/)[0].split('/').pop() || '';
    try { return decodeURIComponent(file).replace(/\.html$/, '').replace(/-play$/, ''); } catch (error) { return file; }
  }
  function addedTime(card) {
    var time = Date.parse(card.getAttribute('data-added') || '');
    return Number.isNaN(time) ? null : time;
  }
  var popularity = null;
  function sortGames() {
    if (!sortSelect) return;
    var mode = sortSelect.value;
    var fixed = originalOrder.filter(function (card) { return !isGame(card); });
    var games = originalOrder.filter(isGame);
    if (mode === 'newest' || mode === 'oldest') {
      var sign = mode === 'newest' ? -1 : 1;
      var entries = games.map(function (card, index) { return { card: card, index: index, time: addedTime(card) }; });
      var dated = entries.filter(function (entry) { return entry.time !== null; })
        .sort(function (a, b) { return (a.time === b.time ? a.index - b.index : (a.time < b.time ? -1 : 1) * sign); });
      // A card without a usable data-added date (vercel/game-added.json) is undated, so it goes after every dated card in both directions.
      var undated = entries.filter(function (entry) { return entry.time === null; });
      games = dated.concat(undated).map(function (entry) { return entry.card; });
    } else if (popularity) {
      var stats = function (card) { return popularity[cardSlug(card)] || { players: 0, seconds: 0 }; };
      games = games.map(function (card, index) { return { card: card, index: index, s: stats(card) }; })
        .sort(function (a, b) { return b.s.players - a.s.players || b.s.seconds - a.s.seconds || a.index - b.index; })
        .map(function (entry) { return entry.card; });
    }
    if (mode === 'popular') {
      var pick = function (slugs) {
        return slugs.map(function (slug) {
          return games.find(function (card) { return cardSlug(card) === slug; });
        }).filter(Boolean);
      };
      var isPinned = function (card) { return PIN_TOP.indexOf(cardSlug(card)) !== -1; };
      var isFeatured = function (card) { return FEATURED_TOP.indexOf(cardSlug(card)) !== -1; };
      var rest = games.filter(function (card) { return !isPinned(card) && !isFeatured(card); });
      games = pick(PIN_TOP).concat(rest.slice(0, FEATURED_AFTER), pick(FEATURED_TOP), rest.slice(FEATURED_AFTER));
    }
    var fragment = document.createDocumentFragment();
    fixed.concat(games).forEach(function (card) { fragment.appendChild(card); });
    grid.appendChild(fragment);
    cards = Array.prototype.slice.call(grid.querySelectorAll('.game-card'));
    applyFilters();
  }

  if (sortSelect) {
    try {
      var savedSort = localStorage.getItem(SORT_KEY);
      if (['popular', 'newest', 'oldest'].includes(savedSort)) sortSelect.value = savedSort;
    } catch (error) { /* Storage is optional. */ }
    sortSelect.addEventListener('change', function () {
      try { localStorage.setItem(SORT_KEY, sortSelect.value); } catch (error) { /* Storage is optional. */ }
      sortGames();
    });
    sortGames();
    if (typeof fetch === 'function') {
      fetch('/api/player/popular')
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (data) {
          if (!data || !data.games) return;
          popularity = data.games;
          if (sortSelect.value === 'popular') sortGames();
        })
        .catch(function () { /* Without play totals the library keeps its own order. */ });
    }
  }

  applyFilters();
})();
