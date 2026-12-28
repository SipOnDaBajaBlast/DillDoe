// Clash Royale browser services, running in the game worker (game_worker.js): fingers -> the game's touch list
// (runtime/main.c web_touch), Esc/Backspace -> Android back, sound start on the first tap or key.
cfg.game = {title: 'Clash Royale', pkg: 'com.supercell.clashroyale', aspect: [9, 16], icon: 'icon.png',
            dirs: ['files', 'cache', 'shared_prefs']};
const canvas = cfg.canvas;
window.Module = cfg;
canvas.width = 720; canvas.height = 1280;  // portrait, fixed backing size (the page scales it)

const pt = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
const down = new Map();
const T = (type, id, x, y) => { if (self.M && M._web_touch) M._web_touch(type, id, x, y); };
canvas.addEventListener('pointerdown', e => {
  startAudio();
  const used = new Set(down.values()); let id = 0; while (used.has(id)) id++;
  if (id >= 10) return;
  down.set(e.pointerId, id); const [x, y] = pt(e); T(0, id, x, y);
});
canvas.addEventListener('pointermove', e => { if (!down.has(e.pointerId)) return; const [x, y] = pt(e); T(1, down.get(e.pointerId), x, y); });
const up = e => { const id = down.get(e.pointerId); if (id === undefined) return; down.delete(e.pointerId); const [x, y] = pt(e); T(e.type === 'pointercancel' ? 3 : 2, id, x, y); };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
addEventListener('keydown', e => {
  startAudio();
  if ((e.code === 'Escape' || e.code === 'Backspace') && !e.repeat && self.M && M._web_key) M._web_key(4, 1);
});
addEventListener('blur', () => { for (const [, id] of down) T(3, id, 0, 0); down.clear(); });

// ---- sound: the page owns the AudioContext; FMOD's output thread (runtime/audio.c) fills a ring in shared memory
let audio = null, audioStarting = false;
function startAudio() {
  if (audio || audioStarting || !self.M || !M._fmod_out_attach) return;
  audioStarting = true;
  AudioOut.start(M).then(a => { audio = a; out('[audio] started at ' + a.ctx.sampleRate + ' Hz', 'o'); }, e => { audioStarting = false; out('[audio] ' + e, 'w'); });
}
self.onGameFrame = n => { self.ttFrames = n; if (audio) audio.pump(); if (n === 3) host('splash'); };

// ---- cloud save: this port's account (index.html signs in) keeps the game's files on nostaliga.fun, nothing stays only
// on this device. Before the game starts its files/ and shared_prefs/ come from the cloud (a new account starts empty);
// while it runs, every change is uploaded within a few seconds (the cloud refuses a write based on an older revision).
const SAVE_DIRS = ['files', 'shared_prefs'];
cfg.beforeMain = async M => {
  const acc = self.crAccount; if (!acc) return;
  const FS = M.FS, root = '/data/data/' + cfg.game.pkg + '/';
  const api = (p, o = {}) => fetch(acc.api + p, Object.assign({cache: 'no-store'}, o, {headers: Object.assign({Authorization: 'Bearer ' + acc.token}, o.headers || {})}));
  const walk = (dir, cb) => { let names = []; try { names = FS.readdir(dir); } catch (e) { return; }
    for (const n of names) { if (n === '.' || n === '..') continue; const p = dir + '/' + n; const st = FS.stat(p); if (FS.isDir(st.mode)) walk(p, cb); else cb(p); } };
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const snapshot = () => { const files = {}; for (const d of SAVE_DIRS) walk(root + d, p => { files[p.slice(root.length)] = b64(FS.readFile(p)); }); return files; };
  let rev = 0;
  try {
    UI.progress(.95, 'Loading your cloud save…');
    const r = await api('/save');
    const save = r.ok ? await r.json() : null;
    if (!r.ok && r.status !== 404) throw new Error('cloud save: HTTP ' + r.status);
    for (const d of SAVE_DIRS) walk(root + d, p => FS.unlink(p));      // this account's files only
    if (save) {
      rev = save.rev; if (save.trophies != null) M._cr_server_trophies(save.trophies | 0);
      if (save.season) M._cr_server_season(save.season.id | 0, save.season.t | 0, save.season.rank | 0, save.season.gain | 0);
      for (const [rel, data] of Object.entries(save.files)) {
        const p = root + rel; FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
        FS.writeFile(p, Uint8Array.from(atob(data), c => c.charCodeAt(0)));
      }
    }
    out('[cloud] save ' + (save ? 'loaded (revision ' + rev + ', ' + Object.keys(save.files).length + ' files)' : 'empty: new account'), 'o');
  } catch (e) { out('[cloud] could not load the save: ' + e.message, 'e'); UI.fail('Could not load your cloud save. Please reload the page.'); throw e; }
  let last = JSON.stringify(snapshot()), busy = false;
  const upload = async () => {
    if (busy) return; const files = snapshot(), text = JSON.stringify(files); if (text === last) return;
    busy = true;
    try {
      const r = await api('/save', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({rev, files})});
      const j = await r.json().catch(() => ({}));
      if (r.ok) { rev = j.rev; last = text; }
      else if (r.status === 409) { out('[cloud] the cloud save is newer (another tab or device); keeping this session\'s progress', 'w'); rev = j.rev; }
      else out('[cloud] upload failed: ' + (j.error || r.status), 'w');
    } catch (e) { out('[cloud] upload failed: ' + e.message, 'w'); }
    busy = false;
  };
  setInterval(upload, 3000);
  addEventListener('pagehide', upload);
};
