// BitLife ships as 39 parts (about 754 MB) that the page joins into one wasm file and one data pack. Its own
// loader keeps them only in memory: one dropped part loses the whole download, and a reload starts again from
// part 1. This replaces that loader with one that fetches the parts one at a time, retries a failed part, keeps
// the finished parts in the browser cache so a reload continues where it stopped, and shows a percent bar.
// It also hands the engine the 389 MB data pack as one buffer; the engine's own reader holds every chunk and
// then a second full copy of them, which cost about 778 MB at once and left a 4 GB device without room.
const BAR = `<style>
#dilldoe-dl{position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:30;width:min(440px,86vw);padding:14px 16px;border-radius:10px;background:rgba(12,14,18,.94);color:#e8eef7;font:15px/1.45 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.5);pointer-events:none;text-align:center}
#dilldoe-dl[hidden]{display:none}
#dilldoe-dl-note{margin-top:6px;font-size:12px;opacity:.75}
#dilldoe-dl-tip:not(:empty){margin-top:8px;font-size:12px;opacity:.9;color:#ffd58a}
#dilldoe-dl-track{height:12px;margin-top:10px;border-radius:6px;background:#2a323d;overflow:hidden}
#dilldoe-dl-fill{height:100%;width:0;background:linear-gradient(90deg,#4dabf7,#74c0fc)}
#dilldoe-dl-retry{margin-top:10px;padding:8px 14px;border:1px solid #74c0fc;border-radius:8px;background:#182430;color:#e8eef7;font:600 14px system-ui,sans-serif;cursor:pointer;pointer-events:auto}
#dilldoe-dl-retry[hidden]{display:none}
</style>
<div id="dilldoe-dl" hidden>
  <div id="dilldoe-dl-text">Downloading BitLife…</div>
  <div id="dilldoe-dl-track"><div id="dilldoe-dl-fill"></div></div>
  <div id="dilldoe-dl-note"></div>
  <div id="dilldoe-dl-tip"></div>
  <button id="dilldoe-dl-retry" type="button" hidden>Try again</button>
</div>`;

const LOADER = `<script>(function () {
  var box = document.getElementById('dilldoe-dl').parentNode ? document.getElementById('dilldoe-dl') : null;
  var text = document.getElementById('dilldoe-dl-text');
  var note = document.getElementById('dilldoe-dl-note');
  var tip = document.getElementById('dilldoe-dl-tip');
  var fill = document.getElementById('dilldoe-dl-fill');
  var track = document.getElementById('dilldoe-dl-track');
  var retry = document.getElementById('dilldoe-dl-retry');
  var CACHE_PREFIX = 'bitlife-parts-';
  var cache = null;
  function megabytes(bytes) { return Math.round(bytes / 1048576) + ' MB'; }
  function paint(got, total, label) {
    var percent = total ? Math.min(100, Math.floor(got * 100 / total)) : 0;
    fill.style.width = percent + '%';
    text.textContent = total ? 'Downloading BitLife… ' + percent + '%' : 'Downloading BitLife…';
    note.textContent = (label ? label + ' · ' : '') + megabytes(got) + (total ? ' of ' + megabytes(total) : '') +
      ' · the files stay in this browser, so a reload continues where it stopped';
  }
  function fail(message) {
    box.hidden = false;
    track.hidden = true;
    retry.hidden = false;
    text.textContent = 'BitLife did not finish downloading';
    note.textContent = message + '. Try again continues from the parts already saved.';
  }
  async function openCache(name) {
    if (typeof caches === 'undefined') return null;
    try {
      var names = await caches.keys();
      for (var i = 0; i < names.length; i++) {
        if (names[i].indexOf(CACHE_PREFIX) === 0 && names[i] !== name) await caches.delete(names[i]);
      }
      return await caches.open(name);
    } catch (error) {
      return null;
    }
  }
  async function getPart(url, want, label) {
    if (cache) {
      try {
        var hit = await cache.match(url);
        if (hit) {
          var saved = await hit.blob();
          if (saved.size === want) return saved;
          await cache.delete(url);
        }
      } catch (error) {}
    }
    for (var attempt = 1; ; attempt++) {
      try {
        var response = await fetch(url, {cache: 'no-store'});
        if (!response.ok) throw new Error('HTTP ' + response.status);
        var blob = await response.blob();
        if (blob.size !== want) throw new Error(blob.size + ' bytes instead of ' + want);
        if (cache) {
          try {
            await cache.put(url, new Response(blob, {headers: {'Content-Type': 'application/octet-stream'}}));
          } catch (error) {}
        }
        return blob;
      } catch (error) {
        if (attempt >= 4) throw new Error(label + ' failed: ' + error.message);
        note.textContent = 'Retrying ' + label + ' (try ' + (attempt + 1) + ' of 4)…';
        await new Promise(function (resolve) { setTimeout(resolve, 1500 * attempt); });
      }
    }
  }
  async function download() {
    retry.hidden = true;
    track.hidden = false;
    box.hidden = false;
    text.textContent = 'Checking the game files…';
    var response = await fetch('parts.json', {cache: 'no-store'});
    if (!response.ok) throw new Error('parts.json: HTTP ' + response.status);
    var manifest = await response.json();
    var sets = ['wasm', 'data'].map(function (key) {
      var entry = manifest[key] || {};
      if (!entry.base || !entry.count || !entry.chunk || !entry.size) throw new Error('parts.json: bad "' + key + '" entry');
      return {key: key, base: entry.base, count: Number(entry.count), chunk: Number(entry.chunk),
              size: Number(entry.size), ver: String(entry.md5 || '').slice(0, 12),
              type: key === 'wasm' ? 'application/wasm' : 'application/octet-stream'};
    });
    cache = await openCache(CACHE_PREFIX + sets[1].ver);
    var total = sets[0].size + sets[1].size;
    var got = 0;
    paint(0, total, '');
    var urls = {};
    var dataBlob = null;
    for (var s = 0; s < sets.length; s++) {
      var set = sets[s];
      var blobs = [];
      for (var i = 1; i <= set.count; i++) {
        var want = i < set.count ? set.chunk : set.size - set.chunk * (set.count - 1);
        var url = set.base + '.part' + i + (set.ver ? '?v=' + set.ver : '');
        var blob = await getPart(url, want, set.key + ' part ' + i + ' of ' + set.count);
        got += blob.size;
        blobs.push(blob);
        paint(got, total, set.key + ' part ' + i + ' of ' + set.count);
      }
      if (set.key === 'data') dataBlob = new Blob(blobs, {type: set.type});
      else urls[set.key] = URL.createObjectURL(new Blob(blobs, {type: set.type}));
    }
    text.textContent = 'Starting BitLife…';
    note.textContent = 'Joining the data pack once, so the game needs less memory.';
    /* index.js's own reader for the data pack keeps every chunk and then copies them all again, so the
     * 389 MB pack took about 778 MB at once. Read it here in one piece and hand it over as a buffer, so a
     * 4 GB device still fits the game. getPreloadedPackage must return the buffer itself, not a promise:
     * index.js passes the return value straight to its file unpacker. */
    var dataBuffer = await dataBlob.arrayBuffer();
    dataBlob = null;
    if (!window.Module) window.Module = {};
    Module.__parts = {wasm: urls.wasm};
    Module.getPreloadedPackage = function () { return dataBuffer; };
    note.textContent = 'Starting the engine. The files stay in this browser, so the next visit skips the download.';
    var script = document.createElement('script');
    script.async = true;
    script.src = 'index.js';
    script.onerror = function () { fail('The game engine file (index.js) did not load'); };
    document.body.appendChild(script);
    setTimeout(function () { box.hidden = true; }, 4000);
  }
  function start() { retry.hidden = true; download().catch(function (error) { fail(error.message); }); }
  retry.addEventListener('click', start);
  /* The game holds the whole pack in memory while it runs. It now starts on every device; on a small one the
   * biggest help is fewer other tabs, so say that instead of refusing to start. */
  var ram = navigator.deviceMemory || 8;
  if (ram <= 4) {
    tip.textContent = 'This device reports ' + ram + ' GB of memory. Close other tabs before you play: BitLife uses a lot of it.';
  }
  start();
})();</script>`;

export function patchBitLifeHtml(text){
 if(!text.includes('parts.json'))throw new Error('Recheck BitLife part loading; the percent bar needs its manifest');
 if(!/<body\b[^>]*>/i.test(text))throw new Error('Recheck BitLife page markup; the percent bar needs a body tag');
 const start=text.indexOf('/* The build ships split for hosting');
 if(start<0)throw new Error('Recheck BitLife part loading; its bootstrap comment moved');
 const open=text.lastIndexOf('<script',start);
 const close=text.indexOf('</script>',start);
 if(open<0||close<0)throw new Error('Recheck BitLife part loading; its bootstrap script moved');
 text=text.slice(0,open)+LOADER+text.slice(close+9);
 return text.replace(/<body\b[^>]*>/i,match=>match+BAR);
}
