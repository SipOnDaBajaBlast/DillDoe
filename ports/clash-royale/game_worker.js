// The game runs here, in a worker, so nothing it does can freeze the page: the page (index.html) only shows the
// canvas, forwards input and plays sound. This file gives the game's page scripts the few browser things they use
// (window, document, the canvas, the text field, localStorage, the log), backed by messages to the page.
'use strict';
const window = self;                 // lexical, so emscripten still knows it runs in a worker
const host = (t, m = {}, transfer) => postMessage(Object.assign({t}, m), transfer || []);

// ---------------------------------------------------------------- log, batched to the page
const LOG_MAX = 20000, lines = [];
let logQueue = [], logTimer = 0, lastFlush = 0;
function out(s, c) {
  s = String(s);
  lines.push(s); if (lines.length > LOG_MAX) lines.splice(0, lines.length - LOG_MAX);
  logQueue.push(c ? [s, c] : [s]);
  // sent at most every 100 ms; also from inside a long frame (a timer only runs between frames: a stuck frame hid its log)
  const now = performance.now();
  if (now - lastFlush > 100) { lastFlush = now; if (logTimer) { clearTimeout(logTimer); logTimer = 0; } host('log', {l: logQueue}); logQueue = []; return; }
  if (!logTimer) logTimer = setTimeout(() => { logTimer = 0; lastFlush = performance.now(); host('log', {l: logQueue}); logQueue = []; }, 100);
}
self.addEventListener('error', e => out('[worker error] ' + (e.error && e.error.stack || e.message), 'e'));
self.addEventListener('unhandledrejection', e => out('[worker rejection] ' + (e.reason && e.reason.stack || e.reason), 'e'));
self.out = out; self.hostPost = s => host('log', {l: [[s]]}); self.lines = lines; self.gameLog = lines;

const UI = {
  progress(f, text) { if (text) host('status', {text}); },
  ready() { host('ready'); },
  fail(msg) { host('fail', {text: msg}); },
};

// ---------------------------------------------------------------- page state mirrored here
let rect = {left: 0, top: 0, width: 1, height: 1};
const doc = new EventTarget(); doc.hidden = false; doc.activeElement = null;
const store = {};
// memory only: nothing the game does is stored on this device (its saves go to the cloud, java_world.js)
self.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
};
self.open = url => { host('open', {url: String(url)}); return null; };
self.hostClip = t => host('clip', {text: String(t)});
// the game's dialogs (runtime/java.c ShowDialog): the page shows them; the button picked comes back as 'dlg'
self.hostDialog = (id, title, text, buttons) => host('dialog', {id, title, text, buttons});
// music tracks (MP3) go to the page, which decodes and plays them (fmod.c calls this)
self.hostMusic = (op, id, bytes, vol, loop) => host('music', {op, id, bytes, vol, loop}, bytes ? [bytes.buffer] : []);
// FPS for the page's counter (top left): frames drawn in the last second, sent twice a second once the game draws
{ let last = 0, hist = []; setInterval(() => { const f = self.ttFrames || 0; if (!f) return; hist.push(f - last); last = f; if (hist.length > 2) hist.shift();
  host('fps', {fps: hist.reduce((a, b) => a + b, 0) * (2 / hist.length)}); }, 500); }              // clipboard writes go to the page

// the page's text field: the page owns it, this mirrors it
const kbd = new EventTarget();
{
  const st = {value: '', type: 'text', maxLength: -1, placeholder: '', display: 'none', selStart: 0, selEnd: 0};
  const send = () => host('kbd', {st});
  for (const k of ['type', 'maxLength', 'placeholder'])
    Object.defineProperty(kbd, k, {get: () => st[k], set: v => { st[k] = v; send(); }});
  Object.defineProperty(kbd, 'value', {get: () => st.value, set: v => { st.value = String(v); send(); }});
  Object.defineProperty(kbd, 'selectionStart', {get: () => st.selStart});
  Object.defineProperty(kbd, 'selectionEnd', {get: () => st.selEnd});
  kbd.style = {}; Object.defineProperty(kbd.style, 'display', {get: () => st.display, set: v => { st.display = v; send(); }});
  kbd.removeAttribute = n => { if (n === 'maxlength') { st.maxLength = -1; send(); } };
  kbd.focus = () => host('kbd', {st, focus: 1});
  kbd.blur = () => host('kbd', {st, blur: 1});
  kbd.setSelectionRange = (a, b) => { st.selStart = a; st.selEnd = b; host('kbd', {st, sel: 1}); };
  kbd.tagName = 'INPUT';
  kbd._from = m => { st.value = m.value; st.selStart = m.selStart; st.selEnd = m.selEnd; };
}
// the game's text input (runtime/java.c VirtualKeyboardHandler): shown in the page's text field; typing goes back as
// GameApp.inputTextChanged, Enter as inputOkPressed, Escape as inputKeyboardDismissed (runtime/main.c)
{
  const toGame = t => { const b = new TextEncoder().encode(t), p = M._malloc(b.length + 1), h = new Uint8Array(M.wasmMemory.buffer);
    h.set(b, p); h[p + b.length] = 0; M._web_kbd_text(p, b.length); M._free(p); };
  self.crKbdText = t => { kbd.value = t; };
  self.crKbdMax = n => { if (n > 0) kbd.maxLength = n; else kbd.removeAttribute('maxlength'); };
  self.crKbdShow = () => { kbd.style.display = 'block'; kbd.focus(); };
  self.crKbdHide = () => { kbd.style.display = 'none'; kbd.blur(); };
  kbd.addEventListener('input', () => { if (self.M && M._web_kbd_text) toGame(kbd.value); });
  kbd.addEventListener('keydown', e => {
    if (!self.M) return;
    if (e.key === 'Enter') { M._web_kbd_ok(); self.crKbdHide(); }
    else if (e.key === 'Escape') { M._web_kbd_dismiss(); self.crKbdHide(); }
  });
}
const splash = {classList: {add: () => host('splash')}, remove: () => {}};
const elements = {kbd, splash, tools: new EventTarget()};
self.document = Object.assign(doc, {getElementById: id => elements[id] || null, querySelector: q => (q === '#canvas' ? cfg.canvas : null)});

// ---------------------------------------------------------------- sound: the page plays, the game mixes into shared memory
let audioRate = null, audioWaiter = null;
self.AudioOut = {
  async start(Mod) {   // the game's FMOD replacement (runtime/fmod.c) mixes effects into a ring in its memory
    const r = audioRate || await new Promise(res => { audioWaiter = res; host('audio-want'); });
    const p = Mod._fmod_out_attach(r.rate) >>> 0;
    host('audio-attach', {mem: Mod.wasmMemory, ctlOff: p, ringOff: p + 16, frames: Mod._fmod_out_ring_frames()});
    Mod._fmod_out_started();
    const ctl = new Int32Array(r.ctl); let beat = 0;
    return {ctx: {sampleRate: r.rate}, pump() { Atomics.store(ctl, 2, ++beat); }, route() {},
            setMuted(m) { Atomics.store(ctl, 3, m ? 1 : 0); }, isMuted: () => Atomics.load(ctl, 3) === 1};
  },
};




// ---------------------------------------------------------------- the cloud: rankings and other players' profiles
// runtime/crserver.c posts the player's ranking stats after its saves (crStats), asks for the top players (crGetTop,
// answered with cr_top_result) and for another player's home+avatar (crGetPlayer, answered with cr_player_result)
const cloud = (p, o = {}) => { const a = self.crAccount;
  return fetch(a.api + p, Object.assign({cache: 'no-store'}, o, {headers: Object.assign({Authorization: 'Bearer ' + a.token, 'Content-Type': 'application/json'}, o.headers || {})})); };
const toC = (fn, text) => {                            // a UTF-8 string into the game's memory for one call
  const b = new TextEncoder().encode(text), p = M._malloc(b.length + 1), h = new Uint8Array(M.wasmMemory.buffer);
  h.set(b, p); h[p + b.length] = 0; M[fn](p, b.length); M._free(p); };
let lastStats = '';
self.crStats = s => { if (s === lastStats || !self.crAccount) return; lastStats = s; cloud('/stats', {method: 'POST', body: s}).catch(() => { lastStats = ''; }); };
self.crGetTop = () => cloud('/top').then(r => r.json()).then(j => { M._cr_top_last && toC('_cr_top_last', JSON.stringify(j.last || [])); toC('_cr_top_result', JSON.stringify(j.players || [])); })
  .catch(() => toC('_cr_top_result', '[]'));
self.crGetSeason = () => cloud('/top?season=1').then(r => r.json()).then(j => toC('_cr_season_result', JSON.stringify(j))).catch(() => toC('_cr_season_result', '{}'));
self.crGetPlayer = lo => cloud('/player/' + lo).then(r => r.ok ? r.json() : {}).catch(() => ({}))
  .then(j => toC('_cr_player_result', JSON.stringify({lo, stats: j.stats || null, clan: j.clan || null, account: j.account || null})));

// clans (backend /clan/...): runtime/crserver.c asks with crClan(op, arg), the answer comes back as cr_clan_result
const logRid = new Map();                            // the Activity Log's battles: entry id -> replay (the game's share names the entry)
self.crClan = (op, arg) => {
  const J = () => { try { return JSON.parse(arg || '{}'); } catch (e) { return {}; } };
  const q = {create: ['/clan/create', 'POST', arg], list: ['/clan/list?q=', 'GET'], search: ['/clan/list?' + (() => { let f = {}; try { f = JSON.parse(arg || '{}'); } catch (e) {} return new URLSearchParams(Object.entries(f).map(([k, v]) => [k, String(v)])); })(), 'GET'],
             get: ['/clan/' + arg, 'GET'], join: ['/clan/' + arg + '/join', 'POST', '{}'], leave: ['/clan/leave', 'POST', '{}'],
             chat: ['/clan/chat', 'POST', JSON.stringify({text: arg})], mine: ['/clan/mine?since=' + (arg | 0), 'GET'],
             kick: ['/clan/kick', 'POST', arg], ask: ['/clan/' + (J().cid | 0) + '/ask', 'POST', arg], answer: ['/clan/answer', 'POST', arg],
             invite: ['/clan/invite', 'POST', JSON.stringify({lo: arg | 0})], invited: ['/clan/invited', 'POST', JSON.stringify({entry: arg | 0})],
             mail: ['/clan/mail', 'POST', arg], share: ['/clan/share', 'POST', JSON.stringify(Object.assign(J(), {rid: logRid.get(J().rid | 0) || J().rid | 0}))], clantop: ['/clan/top' + (arg === '1' ? '?local=1' : ''), 'GET'], role: ['/clan/role', 'POST', arg], request: ['/clan/request', 'POST', arg],
             challenge: ['/clan/challenge', 'POST', arg], unchallenge: ['/clan/challenge/cancel', 'POST', '{}'], started: ['/clan/challenge/started', 'POST', '{}'],
             accept: ['/clan/accept', 'POST', JSON.stringify({entry: arg | 0})], donate: ['/clan/donate', 'POST', arg], settings: ['/clan/settings', 'POST', arg]}[op];
  if (!q) return;
  // a friendly battle this account left open when its page was closed is taken back first
  const first = op === 'mine' && !self.crClanSeen ? cloud('/clan/challenge/cancel', {method: 'POST', body: '{}'}).catch(() => 0) : Promise.resolve();
  if (op === 'mine') self.crClanSeen = true;
  first.then(() => cloud(q[0], q[1] === 'POST' ? {method: 'POST', body: q[2]} : {}))
    .then(async r => ({status: r.status, body: await r.text()})).catch(() => ({status: 0, body: '{}'}))
    .then(x => toC('_cr_clan_result', JSON.stringify({op, status: x.status}).slice(0, -1) + ',"body":' + (x.body || '{}') + '}'));
};
// the Activity Log: inbox (since < 0: all of it) and the player's last battles
self.crGetInbox = since => cloud('/inbox?since=' + Math.max(0, since)).then(async r => { if (!r.ok) throw 0; const t = await r.text(), b = new TextEncoder().encode(t), p = M._malloc(b.length + 1), h = new Uint8Array(M.wasmMemory.buffer);
  h.set(b, p); h[p + b.length] = 0; M._cr_inbox_result(p, since < 0 ? 1 : 0); M._free(p); }).catch(() => 0);
self.crUnbox = id => cloud('/inbox/remove', {method: 'POST', body: JSON.stringify({id})}).catch(() => 0);
self.crGetLog = () => cloud('/log').then(r => r.json()).then(j => { (j.battles || []).forEach(x => logRid.set(x.n | 0, x.rid | 0)); return j; }).then(j => toC('_cr_log_result', (j.battles || []).map(x => `${x.rid | 0}\t${x.n}\t0\t${x.age | 0}\t${x.log}`).join('\n'))).catch(() => 0);
// the game's own name change (Settings): checked and done on the port account (backend /namecheck, /profile), so a
// taken name is refused like on the real servers; the page shows the new name too
self.crNameCheck = name => cloud('/namecheck/' + encodeURIComponent(name)).then(r => r.json()).catch(() => ({name, ok: false, error: 'net'}))
  .then(j => toC('_cr_namecheck_result', JSON.stringify(j)));
self.crRenameReq = name => cloud('/profile', {method: 'POST', body: JSON.stringify({username: name})})
  .then(async r => { const j = await r.json().catch(() => ({}));
    if (r.ok && j.user) { self.crAccount.user = j.user; host('acctUser', {user: j.user}); }
    toC('_cr_rename_result', JSON.stringify({ok: r.ok && !!j.user, name: j.user ? j.user.username : name, status: r.status})); })
  .catch(() => toC('_cr_rename_result', JSON.stringify({ok: false, name, status: 0})));

// ---------------------------------------------------------------- multiplayer: the relay on this site
// runtime/crserver.c asks for an opponent (crRelayQueue), then gets the match (cr_relay_match) and every turn
// (cr_relay_turn) from here; the player's deploys go out with crRelaySend. The relay checks the account's session
// (cookie, or the "crtoken." subprotocol when the page is on another site).
const ARENA_LOC = [1, 2, 4, 3, 5, 7, 6, 8];           // arenas.csv PvpLocation -> locations.csv row
let relay = null;
const b64e = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function battleJson(m) {                               // the battle both games build (crserver.c battle_from_json)
  // matchmaking pairs players of one arena; a clan friendly battle is played in the higher player's arena
  const p = m.players, arena = Math.max(p[0].arena | 0, p[1].arena | 0);
  const deck = d => '[' + d.map(c => `{"d":${c[0] | 0},"l":${c[1] | 0},"c":0}`).join(',') + ']';
  // the avatar (LogicClientAvatar JSON 0xba678): its clan too (clan_name, badge, clan_id), so replays show it
  const clanJs = q => q.clan && q.clan.cid ? `,"clan_name":${JSON.stringify(String(q.clan.name || '').slice(0, 30))},"badge":${16000000 + (q.clan.badge | 0)},"clan_id.hi":0,"clan_id.lo":${q.clan.cid | 0}` : '';
  const av = q => `{"accountID.hi":0,"accountID.lo":${q.id | 0},"name":${JSON.stringify(String(q.name))},"expLevel":${Math.max(1, q.level | 0)},"expPoints":0,"arena":${54000000 + (q.arena | 0)}${clanJs(q)}}`;
  return `{"rndSeed":${m.seed | 0},"battle":{"location":${15000000 + (ARENA_LOC[arena] || 2)},"NPC_f":0,"tournament":${!!m.tournament},` +   // (a JSON boolean: the game ignores 1)
         `"arena":${54000000 + arena},"deck0":${deck(p[0].deck)},"deck1":${deck(p[1].deck)},"avatar0":${av(p[0])},"avatar1":${av(p[1])}},"cmd":[],"evt":[]` +
         // the players' clans: runtime/crserver.c puts them on the battle's avatars (the battle and result screens)
         p.map((q, i) => `,"trophies${i}":${Math.max(0, q.trophies | 0)}`).join('') +   // shown on the battle screens
         p.map((q, i) => q.clan && q.clan.cid ? `,"clan${i}":${JSON.stringify({cid: q.clan.cid | 0, name: String(q.clan.name || '').slice(0, 30), badge: q.clan.badge | 0, role: q.clan.role | 0})}` : '').join('') + '}';
}
// a clan friendly battle: wait in its room (host) or accept it (join); crserver.c gets the match like any other, or
// cr_relay_noroom when it is taken, cancelled or the connection is lost while waiting
self.crRelayRoom = (room, playerJson, host, tournament) => relayOpen({t: host ? 'host' : 'join', room, tournament: !!tournament, player: JSON.parse(playerJson)});
self.crRelayQueue = playerJson => relayOpen({t: 'queue', player: JSON.parse(playerJson)});
// Multiplayer relay over plain HTTP: this site runs the relay inside its D1-backed Worker (api/clashroyale/relay), where
// a WebSocket cannot wait for the other player, so the same messages go over short polls. It behaves like the socket
// the game had: onopen, send(hello), onmessage per message, close() and onclose.
class RelaySocket {
  constructor(url, protos) {
    this.url = String(url);
    this.readyState = 0; this.onopen = this.onmessage = this.onclose = null;
    const http = this.url.replace(/^ws/, 'http');
    this._base = http.replace(/\/clashroyale-relay\/ws(?:[?#].*)?$/, '/api/clashroyale/relay');
    let q = {room: '', fight: ''}; try { const u = new URL(http); q = {room: u.searchParams.get('room') || '', fight: u.searchParams.get('fight') || ''}; } catch (e) {}
    this._hello = {room: /^[0-9a-f]{32}$/.test(q.room) ? q.room : '', fight: /^[0-9a-f]{32}$/.test(q.fight) ? q.fight : ''};
    const m = (protos || []).map(p => /^crtoken\.([0-9a-f]{64})$/.exec(p)).find(Boolean);
    this._token = m ? m[1] : '';
    this._sid = ''; this._q = []; this._dead = false; this._timer = 0; this._tries = 0; this._busy = false; this._matched = false;
    this._cur = {turnSeen: 0, cmdSeen: 0, evtSeen: 0, tkSeen: 0, goneSeen: false};
    this._open();
  }
  _fire(name, data) { const h = this[name]; if (!h) return; try { h.call(this, data === undefined ? {} : {data: JSON.stringify(data)}); } catch (e) { console.warn('[relay] handler: ' + e); } }
  async _post(path, body) {
    const r = await fetch(this._base + path, {method: 'POST', cache: 'no-store', headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + this._token}, body: JSON.stringify(body || {})});
    let j = null; try { j = await r.json(); } catch (e) {}
    return {status: r.status, ok: r.ok && !!j, j: j || {}};
  }
  async _open() {
    for (let i = 0; i < 3 && !this._dead; i++) {
      if (i) await new Promise(r => setTimeout(r, 500 * i));
      if (this._dead) return;
      try {
        const r = await this._post('/open', this._hello);
        if (r.ok && typeof r.j.sid === 'string') {
          if (this._dead || this.readyState !== 0) return;
          this._sid = r.j.sid; this.readyState = 1;
          this._fire('onopen');
          this._flush();                         // the hello sent from onopen
          this._schedule(120);
          return;
        }
        if (r.status === 401 || r.status === 403) break;
      } catch (e) {}
    }
    this._die();
  }
  _die() { if (this._dead) return; this._dead = true; this.readyState = 3; clearTimeout(this._timer); this._fire('onclose'); }
  _schedule(ms) { if (this._dead) return; clearTimeout(this._timer); this._timer = setTimeout(() => this._poll(), ms); }
  async _poll() {
    if (this._dead || this.readyState !== 1) return;
    try {
      const r = await this._post('/poll', Object.assign({sid: this._sid}, this._cur));
      if (r.status === 401 || r.status === 404 || r.status === 410) { this._die(); return; }
      if (!r.ok) { this._schedule(400 + 200 * Math.min(5, ++this._tries)); return; }
      this._tries = 0;
      for (const ev of r.j.events || []) { if (this._dead) return; this._deliver(ev); }
      this._schedule(Math.max(60, r.j.next || (r.j.matched ? 250 : 800)));
    } catch (e) {
      if (++this._tries > 8) { this._die(); return; }
      this._schedule(250 * Math.min(6, this._tries));
    }
  }
  _deliver(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.t === 'match') this._matched = true;
    else if (ev.t === 'turn') {
      if (ev.n > this._cur.turnSeen) this._cur.turnSeen = ev.n;
      for (const c of ev.cmds || []) if (c && c.s > this._cur.cmdSeen) this._cur.cmdSeen = c.s;
    } else if (ev.t === 'tk') { if (ev.n > this._cur.tkSeen) this._cur.tkSeen = ev.n; }
    else if (ev.t === 'evt') { if (ev.q > this._cur.evtSeen) this._cur.evtSeen = ev.q; }
    else if (ev.t === 'gone') this._cur.goneSeen = true;
    this._fire('onmessage', ev);
  }
  send(data) {
    if (this._dead || this.readyState >= 2) return;
    this._q.push(String(data));
    if (this.readyState === 1) this._flush();
  }
  async _flush() {
    if (this._busy) return; this._busy = true;
    try {
      while (this._q.length && !this._dead && this.readyState === 1) {
        const data = this._q.shift();
        let msg; try { msg = JSON.parse(data); } catch (e) { continue; }
        const r = await this._post('/send', {sid: this._sid, msg});
        if (r.status === 401 || r.status === 404 || r.status === 410) { this._die(); return; }
        for (const ev of (r.j && r.j.events) || []) { if (this._dead) return; this._deliver(ev); }
      }
    } catch (e) { /* the poll loop notices a relay that is gone */ }
    finally { this._busy = false; }
  }
  close() {
    if (this._dead || this.readyState >= 2) return;
    this.readyState = 2; clearTimeout(this._timer);
    const sid = this._sid, done = () => this._die();
    if (sid) this._post('/close', {sid}).then(done, done); else done();
  }
}
function relayOpen(hello) {
  const acc = self.crAccount; if (!acc) return;
  try { if (relay) relay.close(); } catch (e) {}
  const base = acc.api.replace(/\/api\/clashroyale$/, '') || location.origin;
  const url = base.replace(/^http/, 'ws') + '/clashroyale-relay/ws' + (hello.room ? '?room=' + hello.room : hello.fight ? '?fight=' + hello.fight : '');
  const ws = relay = new RelaySocket(url, ['crtoken.' + acc.token]);
  let waiting = !!hello.room, matched = false; self.crSearching = true;
  ws.onopen = () => ws.send(JSON.stringify(hello));
  // on the way to a battle that does not start: closing it searches again (onclose)
  if (hello.fight) setTimeout(() => { if (relay === ws && !matched) ws.close(); }, 20000);
  ws.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'match') {
      waiting = false; matched = true; self.crSearching = false;
      self.crLastMatch = m;                          // for the replay's summary (crReplayUpload)
      out('[relay] opponent: ' + m.players[1 - m.side].name, 'o');
      const js = battleJson(m), n = js.length * 3 + 1, p = M._malloc(n); M.stringToUTF8(js, p, n);
      M._cr_relay_match(m.side, m.seed, m.players[1 - m.side].trophies | 0, p, m.friendly ? 1 : 0); M._free(p);
    } else if (m.t === 'turn') {
      const parts = (m.cmds || []).map(c => b64d(c.b)), len = parts.reduce((a, b) => a + b.length, 0);
      const count = (m.cmds || []).reduce((a, c) => a + (c.n | 0), 0);
      const p = M._malloc(len || 1); let o = 0; for (const x of parts) { M.HEAPU8 ? M.HEAPU8.set(x, p + o) : new Uint8Array(M.wasmMemory.buffer).set(x, p + o); o += x.length; }
      M._cr_relay_turn(m.n, p, len, count); M._free(p);
    } else if (m.t === 'go') { relayOpen({t: 'fight', fight: m.fight, player: hello.player});    // paired: the battle has a place of its own
    } else if (m.t === 'again') { relayOpen({t: 'queue', player: hello.player});               // the opponent never came
    } else if (m.t === 'nojoin') { waiting = false; M._cr_relay_noroom();
    } else if (m.t === 'tk') { M._cr_relay_tick(m.n | 0);   // the opponent's battle tick (clock alignment)
    } else if (m.t === 'evt') {                        // the opponent's emote
      const x = b64d(m.b), p = M._malloc(x.length || 1); new Uint8Array(M.wasmMemory.buffer).set(x, p);
      M._cr_relay_event(p, x.length); M._free(p);
    } else if (m.t === 'gone') { out('[relay] the opponent left', 'w'); M._cr_relay_gone(); }
  };
  // the connection dropped while searching (or on the way to the battle): search again instead of waiting forever
  ws.onclose = () => { if (relay !== ws) return; relay = null; if (waiting) M._cr_relay_noroom();
    else if (!hello.room && !matched) setTimeout(() => { if (!relay && self.crSearching) relayOpen({t: 'queue', player: hello.player}); }, 1000 + Math.random() * 2000); };
}
// the player's deploys: each command separately (crserver.c batches them per frame)
self.crRelaySend = (ptr, len, count) => {             // count commands, concatenated
  if (!relay || relay.readyState !== 1) return;
  relay.send(JSON.stringify({t: 'cmd', b: b64e(new Uint8Array(M.wasmMemory.buffer, ptr, len).slice()), n: count}));
};
// TV Royale and replays: runtime/crserver.c asks (crGetTv / crGetReplay), the answers come back as cr_tv_result /
// cr_replay_result (the replay as its compressed bytes)
self.crGetTv = () => cloud('/tv').then(r => r.json()).catch(() => ({replays: []})).then(j => {
  // each replay as the game's battle log JSON (LogicBattleLog 0xbdef0: "player0"/"player1" with acc/name/alliance/
  // stars/score/arena/highscore/chest/alli/home/badge/spells, and the battle's arena): the TV Royale list shows it
  const now = Date.now(), lines = (j.replays || []).slice(0, 30).map(r => {
    const pl = (q, i) => ({'acc.hi': 0, 'acc.lo': q.lo | 0, name: String(q.name || ''), alliance: q.clan ? String(q.clan.name || '') : '',
      stars: (r.crowns || [])[i] | 0, score: q.trophies | 0, arena: q.arena | 0, score_p: 0, highscore: q.rank | 0, chest: 0,   // highscore: shown as "Ranked #" (battle log +0x58)
      'alli.hi': 0, 'alli.lo': q.clan ? q.clan.cid | 0 : 0, 'home.hi': 0, 'home.lo': q.lo | 0,
      badge: q.clan && q.clan.cid ? 16000000 + (q.clan.badge | 0) : 0,
      spells: (q.deck || []).map(c => ({d: c[0] | 0, l: c[1] | 0, c: 0}))});
    const log = {player0: pl(r.players[0], 0), player1: pl(r.players[1], 1), arena: 54000000 + (r.arena | 0), replayV: 0, tournament: false, challenge: false};
    // the entry id orders the list (highest first) and marks what is new: tenths of a second since 2026
    const id = Math.max(1, Math.floor((r.time - Date.UTC(2026, 0, 1)) / 100));
    return `${r.rid | 0}\t${id}\t${r.views | 0}\t${Math.max(0, ((now - r.time) / 1000) | 0)}\t${JSON.stringify(log)}`;
  });
  toC('_cr_tv_result', lines.join('\n'));
});
self.crGetReplay = rid => cloud('/replay/' + (rid >>> 0)).then(r => r.ok ? r.json() : null).catch(() => null).then(j => {
  const b = j && j.data ? b64d(j.data) : new Uint8Array(0), p = M._malloc(b.length || 1);
  new Uint8Array(M.wasmMemory.buffer).set(b, p); M._cr_replay_result(p, b.length); M._free(p); });
// a finished multiplayer battle's replay (runtime/crserver.c upload_replay): compressed bytes + the match's players
// The server decides what counts: it asks the relay how the match ended, counts the trophies, and says whether the battle
// is worth keeping (a friendly battle for the clan chat, or good enough for TV Royale). Most are not, and are not sent.
let lastReplay = {data: null};                       // of the battle that just ended (its own object: a later battle has another)
self.crReplayUpload = (ptr, len) => { lastReplay.data = b64e(new Uint8Array(M.wasmMemory.buffer, ptr, len).slice()); };
async function battleResult(match, replay) {
  // the opponent's game may still be playing (a slow phone, a tab in the background): asked for about 3 minutes
  for (let i = 0; i < 18; i++) {
    await new Promise(r => setTimeout(r, !i ? 1200 : i < 8 ? 3000 : 15000));      // both games report the end, a moment apart
    let r, j; try { r = await cloud('/result', {method: 'POST', body: JSON.stringify({match})}); j = await r.json(); } catch (e) { continue; }
    if (r.status === 202) continue;
    if (!r.ok) { out('[result] ' + r.status, 'w'); return; }
    if (j.trophies != null) M._cr_server_trophies(j.trophies | 0);
    self.crGetLog();                                             // the Activity Log now has this battle
    if (j.wanted && replay.data) { const u = await cloud('/replay', {method: 'POST', body: JSON.stringify({match, data: replay.data})}).catch(() => null); out('[replay] uploaded: ' + (u ? u.status : 'failed')); self.crGetLog(); }
    else out('[replay] not kept');
    return;
  }
}
self.crRelayEvent = (ptr, len) => {                  // the player's emote, for the opponent
  if (relay && relay.readyState === 1) relay.send(JSON.stringify({t: 'evt', b: b64e(new Uint8Array(M.wasmMemory.buffer, ptr, len).slice())}));
};
self.crRelayTick = n => { if (relay && relay.readyState === 1) relay.send(JSON.stringify({t: 'tk', n})); };
self.crRelayReady = () => { if (relay && relay.readyState === 1) relay.send(JSON.stringify({t: 'ready'})); };
self.crRelayCancel = () => { self.crSearching = false; if (relay) { try { relay.send(JSON.stringify({t: 'cancel'})); relay.close(); } catch (e) {} relay = null; } };
self.crRelayEnd = (c0, c1) => { const replay = lastReplay = {data: null}; if (relay && relay.readyState === 1) relay.send(JSON.stringify({t: 'end', crowns: [c0, c1]}));
  if (self.crLastMatch && self.crLastMatch.id) battleResult(self.crLastMatch.id, replay).catch(e => out('[result] ' + e, 'w')); };

// ---------------------------------------------------------------- messages from the page
let cfg = null;
const evt = (type, props) => Object.assign(new Event(type, {cancelable: true}), props);
onmessage = e => {
  const m = e.data;
  switch (m.t) {
    case 'acct': {                     // the account changed on the page (Account panel): the new name now
      const before = self.crAccount && self.crAccount.user && self.crAccount.user.username;
      self.crAccount = m.account;
      const name = m.account && m.account.user && m.account.user.username;
      if (name && name !== before && self.M && M._cr_rename) {
        const p = M._malloc(32); M.stringToUTF8(name, p, 32); M._cr_rename(p); M._free(p);
      }
      break;
    }
    case 'init': {
      Object.assign(store, m.ls); rect = m.rect; doc.hidden = m.hidden; self.hostPC = m.pc;
      self.crAccount = m.account;      // this port's account (signed in on the page): cloud save + player name
      const canvas = m.canvas;
      canvas.getBoundingClientRect = () => rect;
      canvas.setPointerCapture = () => {};
      canvas.focus = () => {};
      cfg = self.cfg = {
        canvas, mainScriptUrlOrBlob: 'game.js', locateFile: p => p,
        print: s => out(s), printErr: s => out(s),
        onMissingFunction: a => out('missing fn 0x' + (a >>> 0).toString(16), 'e'),
        onGuestTrap: (pc, what) => out('guest trap ' + what + ' @0x' + (pc >>> 0).toString(16), 'e'),
      };
      self.UI = UI;
      { // startup diagnostics: the game's thread workers must each report "loaded" before the game can start
        const W = self.Worker; let made = 0, loaded = 0, failed = 0;
        self.Worker = function (url, opts) {
          const w = new W(url, opts); made++;
          w.addEventListener('message', e => { if (e.data && e.data.cmd === 'loaded') loaded++; });
          w.addEventListener('error', e => { failed++; out('[threads] worker error: ' + (e.message || e), 'e'); });
          return w;
        };
        const t0 = performance.now();
        const t = setInterval(() => {
          if (self.M) { clearInterval(t); return; }
          out('[threads] ' + made + ' created, ' + loaded + ' loaded, ' + failed + ' failed');
          // a start-up that stalls with thread workers that never load (seen after reloads): let the page reload once
          if (performance.now() - t0 > 25000 && made && loaded < made) { clearInterval(t); host('stalled'); }
        }, 5000);
      }
      // one dropped connection must not end the game: a script that did not arrive is asked for again
      for (const f of ['game.js', 'java_world.js', 'assets_store.js', 'boot.js']) {
        for (let i = 0; ; i++) {
          try { importScripts(f); break; }
          catch (e) {
            if (e.name !== 'NetworkError' || i >= 4) throw e;
            out('[load] ' + f + ' did not arrive, trying again', 'w');
            const until = performance.now() + 300 * (i + 1); while (performance.now() < until);   // (importScripts must stay synchronous here)
          }
        }
      }
      break;
    }
    case 'ev': {                                    // input: canvas events go to the canvas, the rest to the global scope
      const target = m.on === 'canvas' ? cfg && cfg.canvas : m.on === 'document' ? doc : self;
      if (target) target.dispatchEvent(evt(m.type, m.p));
      break;
    }
    case 'rect': rect = m.rect; break;
    case 'paste': doc.dispatchEvent(Object.assign(new Event('paste'), {clipboardData: {getData: () => m.text}})); break;
    case 'vis': try { self.M && self.M._rt_set_hidden(m.hidden ? 1 : 0); } catch (x) {} doc.hidden = m.hidden; doc.dispatchEvent(new Event('visibilitychange')); self.dispatchEvent(new Event('visibilitychange')); if (m.hidden) self.dispatchEvent(new Event('blur')); break;
    case 'kbd': kbd._from(m); kbd.dispatchEvent(evt(m.type, Object.assign({stopPropagation() {}}, m.p))); break;
    case 'dlg': try { self.M && self.M._web_dialog(m.id, m.btn); } catch (x) {} break;
    case 'audio': audioRate = m; if (audioWaiter) { audioWaiter(m); audioWaiter = null; } break;
    case 'eval': {                                  // debugging from the page, on localhost only: wx('code')
      if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) break;
      Promise.resolve().then(() => (0, eval)(m.code)).then(v => host('eval-r', {id: m.id, v: safe(v)}), err => host('eval-r', {id: m.id, v: 'ERR ' + (err && err.stack || err)}));
      break;
    }
  }
};
const safe = v => { try { return JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'bigint' ? String(x) : x)); } catch (e) { return String(v); } };
