/* In-page ad slots: each [data-ad] slot loads a plain frame on this site and stays
   hidden until the frame reports that an ad has drawn. Used on the library and play pages. */
(function () {
  'use strict';
  var slots = [].slice.call(document.querySelectorAll('[data-ad]'));
  if (!slots.length) return;

  // Ads run in plain frames, so stop any script (an ad's included) from sending this page to another site
  // without a click; normal links are clicks and still work. Chrome and Edge support this.
  if (window.navigation && navigation.addEventListener) navigation.addEventListener('navigate', function (event) {
    try {
      if (!event.userInitiated && event.cancelable && new URL(event.destination.url).origin !== location.origin) event.preventDefault();
    } catch (e) {}
  });

  function load() {
    slots.forEach(function (slot) {
      if (slot.frame) return;
      var frame = document.createElement('iframe');
      frame.title = 'Advertisement';
      // Ad networks refuse sandboxed frames. On a game page that needs cross-origin
      // isolation the frame must be credentialless, or the browser blocks it.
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
