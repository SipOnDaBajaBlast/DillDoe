// Adsterra popunder for the home page and the game library only; the other
// pages and the game files never load it. A popunder opens in a tab behind
// this one, so the page a player is on stays put.
// It loads only after two clicks on the site, and at most once every 11
// minutes per browser, tracked by a shared timestamp.
(function () {
  'use strict';
  try {
    // Never run in a frame: a popunder there would fire on clicks inside a game.
    if (window.top !== window.self) return;
    // Home (/) and the game library (/games, served from games.html) only.
    var path = location.pathname;
    if (path !== '/' && path !== '/index.html' && path !== '/games' && path !== '/games.html') return;
    if (navigator.webdriver) return;
    var connection = navigator.connection;
    if (connection && (connection.saveData || /(^|-)2g$/.test(connection.effectiveType || ''))) return;

    var key = 'dilldoe-popunder-at';
    // Eleven minutes between popunders: frequent enough to earn, rare enough not to bury the game.
    var wait = 11 * 60 * 1000;
    // Two clicks on the site before the popunder script may load, so the first
    // clicks never open a popunder. The count lives in session storage so it
    // carries over from the home page to the library and back.
    var clicksKey = 'dilldoe-popunder-clicks';
    var needed = 2;
    var clicks = 0;
    // If storage is blocked, skip the ad instead of firing on every page.
    try { localStorage.getItem(key); } catch (error) { return; }
    try { clicks = Number(sessionStorage.getItem(clicksKey)) || 0; } catch (error) { clicks = 0; }

    function load() {
      var last;
      try { last = Number(localStorage.getItem(key)) || 0; } catch (error) { return; }
      var now = Date.now();
      if (last && now - last < wait) return;
      try { localStorage.setItem(key, String(now)); } catch (error) { return; }

      var script = document.createElement('script');
      script.src = 'https://abscloud.org/1/8560187bfc45e8e02543e71f9fb28155';
      script.async = true;
      script.setAttribute('data-cfasync', 'false');
      (document.head || document.documentElement).appendChild(script);
    }

    function onClick() {
      clicks += 1;
      try { sessionStorage.setItem(clicksKey, String(clicks)); } catch (error) { /* The count still stays in memory on this page. */ }
      if (clicks < needed) return;
      document.removeEventListener('click', onClick, true);
      load();
    }

    if (clicks >= needed) load();
    else document.addEventListener('click', onClick, true);
  } catch (error) { /* An ad must never break the page. */ }
})();
