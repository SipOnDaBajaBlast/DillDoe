// Inside the play page (games/<Name>-play), a game page opened with ?embed=1 drops its own header and intro,
// fills the frame and starts at once, so the player is not asked to press Play twice.
(function () {
  if (window.top === window || !/[?&]embed=1\b/.test(location.search)) return;
  // Site controls that belong to the surrounding play page, not the game.
  var chrome = document.createElement('style');
  chrome.textContent = '#hud-bar,#dd-home,#btn-back,.dd-player-chip,.dd-player-gate{display:none!important}';
  document.documentElement.appendChild(chrome);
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
