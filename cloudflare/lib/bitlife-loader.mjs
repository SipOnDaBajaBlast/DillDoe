// BitLife downloads about 700 MB of game parts before it starts, and its own page only changes the
// document title while that runs. This adds a visible percentage bar that counts the part bytes.
const BAR = `<style>
#dilldoe-dl{position:fixed;left:50%;top:16%;transform:translateX(-50%);z-index:30;width:min(440px,82vw);padding:14px 16px;border-radius:10px;background:rgba(12,14,18,.92);color:#e8eef7;font:15px/1.45 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.5);pointer-events:none;text-align:center}
#dilldoe-dl[hidden]{display:none}
#dilldoe-dl-note{margin-top:6px;font-size:12px;opacity:.75}
#dilldoe-dl-track{height:12px;margin-top:10px;border-radius:6px;background:#2a323d;overflow:hidden}
#dilldoe-dl-fill{height:100%;width:0;background:linear-gradient(90deg,#4dabf7,#74c0fc)}
</style>
<div id="dilldoe-dl" hidden>
  <div id="dilldoe-dl-text">Downloading game files…</div>
  <div id="dilldoe-dl-track"><div id="dilldoe-dl-fill"></div></div>
  <div id="dilldoe-dl-note">The files are saved in this browser, so the next visit is fast.</div>
</div>
<script>(function () {
  var box = document.getElementById('dilldoe-dl');
  var text = document.getElementById('dilldoe-dl-text');
  var fill = document.getElementById('dilldoe-dl-fill');
  var total = 0, got = 0, shown = false, queued = false, closed = false;
  function paint() {
    queued = false;
    var pct = total ? Math.min(100, Math.floor(got * 100 / total)) : 0;
    fill.style.width = pct + '%';
    text.textContent = total ? 'Downloading game files… ' + pct + '%' : 'Downloading game files…';
  }
  function show() {
    if (shown) return;
    shown = true;
    box.hidden = false;
  }
  function count(bytes) {
    if (!bytes || closed) return;
    got += bytes;
    show();
    if (!queued) { queued = true; (window.requestAnimationFrame || setTimeout)(paint); }
  }
  function hide() {
    if (closed) return;
    closed = true;
    got = total || got;
    paint();
    box.hidden = true;
  }
  function track(body) {
    var reader = body.getReader();
    return new ReadableStream({
      pull: function (sink) {
        return reader.read().then(function (chunk) {
          if (chunk.done) { sink.close(); return; }
          count(chunk.value && (chunk.value.byteLength || chunk.value.length) || 0);
          sink.enqueue(chunk.value);
        });
      },
      cancel: function (reason) { return reader.cancel(reason); }
    });
  }
  var native = window.fetch;
  if (typeof native !== 'function' || typeof ReadableStream !== 'function') return;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var part = /index\.(?:wasm|data)\.part\d+(?:[?#]|$)/.test(url);
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var pending = native.call(this, input, init);
    if (!part || method !== 'GET') return pending;
    return pending.then(function (response) {
      if (!response.ok || !response.body || typeof response.body.getReader !== 'function') return response;
      return new Response(track(response.body), {status: response.status, statusText: response.statusText, headers: response.headers});
    });
  };
  // parts.json lists the finished size of each assembled file, so the bar can show a real percentage.
  native.call(window, 'parts.json', {cache: 'no-store'}).then(function (response) {
    return response.ok ? response.json() : null;
  }).then(function (manifest) {
    if (manifest && manifest.wasm && manifest.data) total = Number(manifest.wasm.size) + Number(manifest.data.size) || 0;
    if (!queued) { queued = true; paint(); }
  }).catch(function () {});
  // The loader clears Module.__parts once the engine has the files in memory.
  var watch = setInterval(function () {
    if (window.Module && Object.prototype.hasOwnProperty.call(window.Module, '__parts')) { clearInterval(watch); hide(); }
  }, 1000);
  setTimeout(function () { clearInterval(watch); hide(); }, 20 * 60 * 1000);
})();</script>`;

export function patchBitLifeHtml(text){
 if(!text.includes('parts.json'))throw new Error('Recheck BitLife part loading; the percent bar needs its manifest');
 if(!/<body\b[^>]*>/i.test(text))throw new Error('Recheck BitLife page markup; the percent bar needs a body tag');
 return text.replace(/<body\b[^>]*>/i,match=>match+BAR);
}
