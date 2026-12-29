// The game's display settings call Screen.SetResolution(monitor size) on startup. In the browser that
// resizes only the canvas buffer, while Unity keeps drawing at the size shown on the page, so the picture
// lands in a corner and the mouse is off. Keep the buffer equal to the shown size instead.
(function () {
  var canvas = document.getElementById('unity-canvas');
  [['width', 'clientWidth'], ['height', 'clientHeight']].forEach(function (d) {
    var native = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, d[0]);
    Object.defineProperty(canvas, d[0], {
      configurable: true,
      get: function () { return native.get.call(canvas); },
      set: function (v) {
        var shown = Math.round(canvas[d[1]] * (window.devicePixelRatio || 1));
        // A pixel or two is just rounding; leave that to Unity.
        native.set.call(canvas, shown && Math.abs(v - shown) > 2 ? shown : v);
      },
    });
  });
})();
