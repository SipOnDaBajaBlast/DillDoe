var SPLIT_FILES = {"Build/GWYF-Web.data.unityweb": {"size": 147868308, "piece": 19000000, "version": "611fb19cc380349b"}, "Build/GWYF-Web.wasm.unityweb": {"size": 28147821, "piece": 19000000, "version": "df886b2117e12c7d"}, "StreamingAssets/Master.bank": {"size": 64151808, "piece": 19000000, "version": "c27dc44e50085832"}};
// Some hosts refuse files over ~20 MB, so the big ones are stored as numbered pieces (made by split_build.py).
// This answers the game's request for the whole file by downloading its pieces in order.
// Load it before the Unity loader.
(function () {
  var files = {}, realFetch = window.fetch;
  Object.keys(SPLIT_FILES).forEach(function (path) { files[new URL(path, document.baseURI).href] = SPLIT_FILES[path]; });

  // One piece as a stream of chunks. After a dropped connection it is requested again and the bytes already passed on are skipped.
  async function* piece(url, size, signal) {
    var sent = 0;
    for (var attempt = 1; ; attempt++) {
      try {
        var res = await realFetch(url, { signal: signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var reader = res.body.getReader(), at = 0, r;
        while (!(r = await reader.read()).done) {
          var fresh = r.value.subarray(Math.max(0, sent - at));
          at += r.value.length;
          if (at > size) throw new Error('wrong size');
          if (fresh.length) { sent += fresh.length; yield fresh; }
        }
        if (at !== size) throw new Error('got ' + at + ' of ' + size + ' bytes');
        return;
      } catch (e) {
        if ((signal && signal.aborted) || attempt === 4) throw new Error(url + ': ' + e.message);
        await new Promise(function (ok) { setTimeout(ok, 500 * attempt); });
      }
    }
  }

  async function* whole(url, file, signal) {
    for (var i = 0; i * file.piece < file.size; i++) {
      // The version in the address keeps an old cached piece from mixing with new ones.
      var name = url + '.part' + String(i + 1).padStart(4, '0') + '?v=' + file.version;
      yield* piece(name, Math.min(file.piece, file.size - i * file.piece), signal);
    }
  }

  window.fetch = function (input, init) {
    var req = input instanceof Request ? input : null;
    var url = new URL(req ? req.url : String(input), document.baseURI);
    url.search = url.hash = '';
    var file = files[url.href];
    if (!file) return realFetch.apply(this, arguments);

    var method = ((init && init.method) || (req && req.method) || 'GET').toUpperCase();
    var headers = new Headers((init && init.headers) || (req && req.headers) || {});
    var signal = (init && init.signal) || (req && req.signal);
    var etag = '"' + file.version + '"', status = 200, body = null;
    if (headers.get('If-None-Match') === etag) status = 304; // Unity's own cache already has this version
    else if (method !== 'HEAD') {
      var chunks = whole(url.href, file, signal);
      body = new ReadableStream({
        pull: async function (c) { var r = await chunks.next(); if (r.done) c.close(); else c.enqueue(r.value); },
        cancel: function () { return chunks.return(); },
      });
    }
    var res = new Response(body, { status: status, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': file.size, ETag: etag } });
    Object.defineProperty(res, 'url', { value: url.href }); // Unity's cache files it under this
    return Promise.resolve(res);
  };
})();
