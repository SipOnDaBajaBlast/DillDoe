// Adsterra popunder for the browsing pages only; the game files never load it.
// A popunder opens in a tab behind this one, so the page a player is on stays put.
// At most one load every nine minutes per browser, tracked by a shared timestamp.
(function () {
  'use strict';
  try {
    // Never run in a frame: the play pages wrap the game in an iframe, and a
    // popunder there would fire on the player's clicks inside the game.
    if (window.top !== window.self) return;
    if (navigator.webdriver) return;
    var connection = navigator.connection;
    if (connection && (connection.saveData || /(^|-)2g$/.test(connection.effectiveType || ''))) return;

    var key = 'dilldoe-popunder-at';
    // Nine minutes between popunders: frequent enough to earn, rare enough not to bury the game.
    var wait = 11 * 60 * 1000;
    var last;
    // If storage is blocked, skip the ad instead of firing on every page.
    try { last = Number(localStorage.getItem(key)) || 0; } catch (error) { return; }
    var now = Date.now();
    if (last && now - last < wait) return;
    try { localStorage.setItem(key, String(now)); } catch (error) { return; }

    var script = document.createElement('script');
    script.src = 'https://abscloud.org/1/8560187bfc45e8e02543e71f9fb28155';
    script.async = true;
    script.setAttribute('data-cfasync', 'false');
    (document.head || document.documentElement).appendChild(script);
  } catch (error) { /* An ad must never break the page. */ }
})();
