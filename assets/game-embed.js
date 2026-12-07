// Inside the play page (games/<Name>-play), a game page opened with ?embed=1 drops its own header and intro,
// fills the frame and starts at once, so the player is not asked to press Play twice.
(function () {
  if (window.top === window || !/[?&]embed=1\b/.test(location.search)) return;
  // Site controls that belong to the surrounding play page, not the game.
  var chrome = document.createElement('style');
  chrome.textContent = '#hud-bar,#dd-home,#btn-back,.dd-player-chip,.dd-player-gate,nav[aria-label="Game options"],' +
    'a[href="/games"],a[href="/games.html"]{display:none!important}';
  document.documentElement.appendChild(chrome);
  // Ports framed inside the game page (Persona 4's toolbar, for one) get the same rule when they load.
  function hideIn(frame) {
    try {
      var doc = frame.contentDocument;
      if (doc && doc.documentElement && !doc.getElementById('dd-embed-chrome')) {
        var copy = doc.createElement('style');
        copy.id = 'dd-embed-chrome';
        copy.textContent = chrome.textContent;
        doc.documentElement.appendChild(copy);
      }
    } catch (e) {}
  }
  function watch(frame) {
    if (frame.__ddEmbedWatched) return;
    frame.__ddEmbedWatched = true;
    frame.addEventListener('load', function () { hideIn(frame); });
    hideIn(frame);
  }
  new MutationObserver(function () { [].forEach.call(document.getElementsByTagName('iframe'), watch); })
    .observe(document.documentElement, { childList: true, subtree: true });
  var style = document.createElement('style');
  style.textContent = 'body>header,#intro,#status{display:none!important}' +
    'html,body{height:100%;min-height:0!important;overflow:hidden}' +
    'body>main{max-width:none!important;margin:0!important;padding:0!important;height:100%}' +
    '#stage{display:block!important;position:fixed!important;inset:0!important;width:100%!important;height:100%!important;' +
    'aspect-ratio:auto!important;border:0!important;border-radius:0!important;margin:0!important}';
  function start() {
    var play = document.getElementById('play');
    var stage = document.getElementById('stage');
    if (!play || !stage) return;
    document.head.appendChild(style);
    if (!stage.querySelector('iframe')) play.click();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
