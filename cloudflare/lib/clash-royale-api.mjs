// Clash Royale web port accounts, taken from TS-DEV-DEBUG-V2/ClashRoyaleWebportServer- (src/api.js, released into the
// public domain). This file is the original handler; cloudflare/lib/clash-royale.mjs runs it on D1 (clash-royale-d1.mjs)
// and cloudflare/lib/clash-royale-relay.mjs answers its relay questions.
//
// These accounts exist ONLY for the Clash Royale web port; they are not
// Supercell accounts. Everything lives in the storage (BUCKET: an R2 bucket, or the data folder of node.js) under
// private/clashroyale/:
//   users/<lowercase username>.json   {id, username, salt, hash, iter, created}
//   ids/<id>.json                     {username}            (id -> current username, for renames)
//   sessions/<sha256(token)>.json     {id, exp}
//   saves/<id>.json                   the game's save {rev, files: {path: base64}}
//   stats/<id>.json                   {lo, name, trophies, best, level, arena, wins, losses, threeCrowns, updated}
//   players/<lo>.json                 {id}                  (the in-game player number -> account)
//   board.json                        [stats...]            (the top players by trophies, for the rankings)
//   clans/<cid>.json                  a clan {cid, name, desc, badge, type, required, region, members[], stream[], next}
//   clanidx/<cid % 16>.json           [header...]           (every clan: the joinable list and search; in 16 parts, a file
//                                                           takes about one write a second)
//   clanof/<lo>.json                  {cid}                 (the player's clan)
//   replays/<rid>.json                {rid, data (base64 replay), meta, cid?}   only battles on TV Royale or in a clan chat
//   tv.json                           {list: [meta...], old: [{rid, at}]}   the TV_SIZE best recent battles; those that
//                                                           dropped off can still be watched for TV_GRACE
//   log/<lo>.json                     {list: [{id, time, me, trophies.., rid?}]}   the player's last LOG_SIZE ranked battles (the Activity Log)
//   inbox/<lo>.json                   {next, list: [{id, time, type, ...}]}   clan invites, answers to join requests, clan mail,
//                                                           "kicked out": at most INBOX_SIZE, INBOX_DAYS old
//   seasons/<YYYYMM>.json             {id, top}    the rankings at the end of a season
//   rating/<lo>.json                  {t, a, w, l, c3, m, s, last}   (m: the last battles counted) trophies, arena, wins, losses, three crown wins: counted HERE from
//                                                           the relay's results (the game's own numbers are not believed)
//
// API (JSON; the session token goes in "Authorization: Bearer <token>"):
//   POST /api/clashroyale/signup    {username, password, confirm}         -> {token, user}
//   POST /api/clashroyale/login     {username, password}                 -> {token, user}
//   POST /api/clashroyale/logout
//   GET  /api/clashroyale/me                                             -> {user}
//   POST /api/clashroyale/profile   {username}                           -> {user}
//   POST /api/clashroyale/password  {current, password, confirm}
//   GET  /api/clashroyale/namecheck/<name>                               -> {name, ok, error?} (the game's name change)
//   GET  /api/clashroyale/save                                           -> {rev, files} | 404
//   PUT  /api/clashroyale/save      {rev, files}   (rev = the revision it replaces; 409 if the cloud has a newer one)
//   POST /api/clashroyale/stats     {trophies, best, level, arena, wins, losses, threeCrowns}   (the game, after its saves)
//   GET  /api/clashroyale/top                                            -> {players: [stats...]} (best first)
//   GET  /api/clashroyale/player/<lo>                                    -> {stats, account} (another player's home+avatar)
//   POST /api/clashroyale/clan/create  {name, desc, badge, type, required, region}  -> {clan}
//   GET  /api/clashroyale/clan/list?q=                                   -> {clans: [header...]}
//   GET  /api/clashroyale/clan/mine?since=<entry id>                     -> {clan, entries} (the player's clan and new chat)
//   GET  /api/clashroyale/clan/<cid>                                     -> {clan}
//   POST /api/clashroyale/clan/<cid>/join | /clan/leave | /clan/chat {text} | /clan/kick {lo} | /clan/role {lo, role}
//        /clan/challenge {text, tournament} -> {entry, room} | /clan/challenge/cancel | /clan/challenge/started | /clan/accept {entry} -> {room}
//        (a clan friendly battle: the room is where the relay pairs the two players; challenges/<cid>-<entry>.json keeps it)
//        /clan/<cid>/ask {text} | /clan/answer {entry, accept}   (a join request to an "invite only" clan, and the answer)
//        /clan/invite {lo} | /clan/invited {entry} -> {clan} | /clan/mail {title, text} | /clan/share {rid, text}
//        /clan/top -> {clans}
//   GET  /api/clashroyale/log -> {battles}   GET /inbox?since= -> {entries, next}   POST /inbox/remove {id}
//        /clan/settings {desc, badge, type, required} | /clan/request {spell, max, text} | /clan/donate {entry, spell}
//   POST /api/clashroyale/result  {match}                                -> {trophies, wanted} | 202 {wait}   (after a battle)
//   POST /api/clashroyale/replay  {match, data}                          -> {rid}  (only when the result said "wanted")
//   GET  /api/clashroyale/replay/<rid> -> {data, meta}   GET /tv -> {replays}

const P = 'private/clashroyale/';
const ITER = 100000;                       // PBKDF2-SHA256 (the Workers maximum)
const SESSION_DAYS = 60;
const MAX_SAVE = 1024 * 1024, MAX_BODY = 64 * 1024, MAX_ACCOUNT = 24 * 1024;
const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const BOARD_SIZE = 100, TV_SIZE = 20, TV_DAYS = 3, TV_PER_PLAYER = 3, CLAN_RESULTS = 10, TV_GRACE = 3600000, CLAN_PARTS = 16, LOG_SIZE = 10, INBOX_SIZE = 30, INBOX_DAYS = 30;
// the player's number in the game (its account id, high word 0): the first 8 hex digits of the account id
const loOf = id => { const v = parseInt(String(id).replace(/-/g, '').slice(0, 8), 16) & 0x7fffffff; return v < 2 ? v + 2 : v; };
const int = (v, lo, hi) => { v = Math.trunc(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; };

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const fail = (error, status = 400) => json({ error }, status);
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function pbkdf2(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
function sameString(a, b) {                // constant-time comparison of two hashes
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function getJSON(bucket, key) { const o = await bucket.get(key); return o ? o.json() : null; }
const putJSON = (bucket, key, v, opts) => bucket.put(key, JSON.stringify(v), Object.assign({ httpMetadata: { contentType: 'application/json' } }, opts || {}));
const publicUser = u => ({ id: u.id, username: u.username, created: u.created });

function checkPassword(password, confirm) {
  if (typeof password !== 'string' || password.length < 6) return 'The password needs at least 6 characters.';
  if (password.length > 128) return 'The password is too long.';
  if (confirm !== undefined && password !== confirm) return 'The passwords do not match.';
  return null;
}

// the session token: "Authorization: Bearer" (the game) or the HttpOnly cookie the server sets at sign-in (the page,
// so a reload stays signed in without the page storing anything)
const COOKIE = 'crsess';
function tokenOf(request) {
  const h = request.headers.get('Authorization') || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  if (!ownPage(request)) return '';
  const m = /(?:^|;\s*)crsess=([0-9a-f]{64})/.exec(request.headers.get('Cookie') || '');
  return m ? m[1] : '';
}
function cookie(request, tok, maxAge) {
  const secure = new URL(request.url).protocol === 'https:';
  // Lax: other sites' requests never carry it (the game page is on the same site)
  return `${COOKIE}=${tok}; Path=/api/clashroyale; Max-Age=${maxAge}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Lax`;
}
const withCookie = (resp, c) => { const r = new Response(resp.body, resp); r.headers.append('Set-Cookie', c); return r; };
async function session(env, request) {
  const tok = tokenOf(request);
  if (!/^[0-9a-f]{64}$/.test(tok)) return null;
  const s = await getJSON(env.BUCKET, `${P}sessions/${await sha256(tok)}.json`);
  if (!s || s.exp < Date.now()) return null;
  const ref = await getJSON(env.BUCKET, `${P}ids/${s.id}.json`);
  if (!ref) return null;
  const user = await getJSON(env.BUCKET, `${P}users/${ref.username.toLowerCase()}.json`);
  if (!user || user.id !== s.id) return null;
  if (user.validFrom && (s.at || 0) < user.validFrom) return null;       // signed out everywhere by a password change
  return { user, tokenHash: await sha256(tok) };
}
async function newSession(env, id) {
  const tok = hex(crypto.getRandomValues(new Uint8Array(32)));
  await putJSON(env.BUCKET, `${P}sessions/${await sha256(tok)}.json`, { id, at: Date.now(), exp: Date.now() + SESSION_DAYS * 86400000 });
  return tok;
}
// the request's JSON (an object, at most MAX_BODY); read once, a retried clan request asks for it again
const BODIES = new WeakMap();
async function body(request) {
  if (BODIES.has(request)) return BODIES.get(request);
  let v = {};
  try {
    if (Number(request.headers.get('Content-Length') || 0) <= MAX_BODY) { const t = await request.text(); if (t.length <= MAX_BODY) v = JSON.parse(t); }
  } catch (e) { v = {}; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
  BODIES.set(request, v); return v;
}
// text other players see: no control characters, no direction overrides
const clean = (t, max) => String(t || '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, max);

// Many players read the same few things: a copy is kept for some seconds in this worker's memory (never for writing).
const MEM = new Map();
async function mem(key, ms, load) {
  const now = Date.now(), m = MEM.get(key); if (m && now - m.t < ms) return m.v;
  const v = await load(); if (MEM.size > 2000) MEM.clear();
  MEM.set(key, { t: now, v }); return v;
}
// Change a stored JSON value safely: written only if nobody else changed it meanwhile, else done again on the new value.
// fn returns false when there is nothing to write, or a new value to write instead of the changed one. A file that is
// written too often answers with an error: that is waited out like a conflict.
const nap = ms => new Promise(r => setTimeout(r, ms));
async function edit(B, key, def, fn) {
  for (let i = 0; i < 10; i++) {
    const o = await B.get(key), v = o ? await o.json() : def();
    const r = await fn(v); if (r === false) return v;
    const w = r && typeof r === 'object' ? r : v;
    if (await putJSON(B, key, w, { onlyIf: o ? { etagMatches: o.etag } : { etagDoesNotMatch: '*' } }).catch(() => null)) return w;
    await nap(20 + Math.random() * 80 * 2 ** Math.min(i, 5));
  }
  throw new Error('busy: ' + key);
}

// trophies: arenas.csv (reached at UP, left again below DOWN) and the ladder's change for one battle, as the game counts it
const UP = [0, 0, 400, 800, 1100, 1400, 1700, 3000], DOWN = [0, 0, 350, 750, 1050, 1350, 1650, 2950];
function arenaOf(t, a) { a = Math.min(7, Math.max(1, a | 0)); while (a < 7 && t >= UP[a + 1]) a++; while (a > 1 && t < DOWN[a]) a--; return a; }
const swing = (winner, loser) => Math.min(60, Math.max(1, 30 + Math.trunc((loser - winner) / 12)));
// Seasons: a season is a month (UTC, as 202612). When it ends, trophies above 3000 go back to 3000 (the game's Legendary
// Arena rule) and the player gets the results screen. Nothing runs at midnight: each rating is brought into the new season
// the first time it is touched, and seasons/<id>.json keeps the rankings as they stood (the first request makes it).
const LEGEND = 3000, SEASON0 = 202612;
const seasonNow = () => { const d = new Date(); return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1; };
const seasonBefore = s => s % 100 === 1 ? s - 89 : s - 1;
const boardRow = (x, cur) => (x.s || SEASON0) < cur && x.trophies > LEGEND ? Object.assign({}, x, { trophies: LEGEND, s: cur }) : x;
async function lastSeason(B) {                              // the rankings at the end of the last season: {id, top: [{lo, name, trophies}]}
  const id = seasonBefore(seasonNow()), key = `${P}seasons/${id}.json`;
  return mem('season:' + id, 3600000, async () => {
    const have = await getJSON(B, key); if (have) return have;
    const v = { id, top: ((await getJSON(B, `${P}board.json`)) || []).filter(x => (x.s || SEASON0) <= id).map(x => ({ lo: x.lo, name: x.name, trophies: x.trophies, level: x.level, clan: x.clan || undefined })) };
    return (await putJSON(B, key, v, { onlyIf: { etagDoesNotMatch: '*' } }).catch(() => null)) ? v : (await getJSON(B, key)) || v;
  });
}
async function rollSeason(B, lo, v) {                       // -> true when the rating moved into a new season
  const cur = seasonNow(), was = v.s || SEASON0; if (v.s === cur) return false;
  if (was < cur && v.t >= LEGEND) {
    const top = was === seasonBefore(cur) ? (await lastSeason(B)).top : ((await getJSON(B, `${P}seasons/${was}.json`)) || { top: [] }).top;
    v.last = { id: was, t: v.t, rank: top.findIndex(x => x.lo === lo) + 1, gain: v.t - LEGEND }; v.t = LEGEND; v.a = arenaOf(v.t, v.a);
  }
  v.s = Math.max(cur, was); return true;
}
// a player's rating; the first time from the stats the account had before ratings were kept here
async function editRating(B, lo, fn) {
  const m = await getJSON(B, `${P}players/${lo}.json`), st = m ? await getJSON(B, `${P}stats/${m.id}.json`) : null;
  return edit(B, `${P}rating/${lo}.json`, () => ({ t: st ? st.trophies | 0 : 0, a: arenaOf(st ? st.trophies | 0 : 0, 1), w: st ? st.wins | 0 : 0, l: st ? st.losses | 0 : 0, c3: st ? st.threeCrowns | 0 : 0, s: seasonNow() }),
    async v => { const rolled = await rollSeason(B, lo, v), r = await fn(v); return r === false && rolled ? undefined : r; });
}
// the rankings: only touched by a player who belongs on them and whose line changed
async function onBoard(B, st) {
  const co = await mem('of2:' + st.lo, 60000, () => getJSON(B, `${P}clanof/${st.lo}.json`)), h = co && (await clanList(B)).find(x => x.cid === co.cid);
  const cur = seasonNow(); await lastSeason(B);         // (the old rankings are kept before the first change of a season)
  const row = { s: cur, lo: st.lo, name: st.name, trophies: st.trophies, level: st.level, clan: h ? { cid: h.cid, name: h.name, badge: h.badge } : null };
  const same = b => { const i = b.findIndex(x => x.lo === st.lo); return i >= 0 ? (b[i].s || SEASON0) === cur && b[i].name === row.name && b[i].trophies === row.trophies && b[i].level === row.level && JSON.stringify(b[i].clan || null) === JSON.stringify(row.clan)
                                                                              : b.length >= BOARD_SIZE && b[b.length - 1].trophies >= row.trophies; };
  if (same(await mem('board', 15000, async () => (await getJSON(B, `${P}board.json`)) || []))) return;
  await edit(B, `${P}board.json`, () => [], b => {
    if (same(b)) return false;
    b.forEach((x, k) => { b[k] = boardRow(x, cur); });
    const i = b.findIndex(x => x.lo === st.lo); if (i >= 0) b.splice(i, 1);
    b.push(row); b.sort((x, y) => y.trophies - x.trophies); b.length = Math.min(b.length, BOARD_SIZE);
  }).catch(() => 0);                       // too busy: the player's next save brings it up to date
  MEM.delete('board');
}
// a match as the relay saw it (functions/clashroyale-relay): {players, crowns, friendly, ...} | {wait} | {void} | null
async function relayMatch(env, id, take) {
  if (!env.CR_RELAY_SVC || !/^(fight|room)-[0-9a-f]{32}\.[0-9a-f]{16}$/.test(String(id || ''))) return null;
  try { const r = await (await env.CR_RELAY_SVC.fetch(`https://relay/match/${id}${take ? '?take=' + take : ''}`)).json(); return r && !r.error ? r : null; } catch (e) { return null; }
}
// every clan's header, from its parts
const clanList = B => mem('clans', 30000, async () => (await Promise.all([...Array(CLAN_PARTS).keys()].map(i => getJSON(B, `${P}clanidx/${i}.json`)))).flatMap(x => x || []));
const tvFile = v => Array.isArray(v) ? { list: v, old: [] } : v || { list: [], old: [] };
const tvList = B => mem('tv', 15000, async () => tvFile(await getJSON(B, `${P}tv.json`)).list);
// views are counted in memory and written together every few seconds: a popular replay must not write a file per viewer
const VIEWS = new Map(); let viewsAt = 0;
async function flushViews(B) {
  viewsAt = Date.now(); const byKey = new Map();
  for (const [rid, x] of VIEWS) { if (!byKey.has(x.key)) byKey.set(x.key, []); byKey.get(x.key).push([rid, x.n]); }
  VIEWS.clear();
  for (const [key, list] of byKey) await edit(B, key, () => ({}), f => {
    let hit = false;
    for (const [rid, n] of list) { const e = (f.stream || tvFile(f).list || []).find(x => x.rid === rid); if (e) { e.views = (e.views | 0) + n; hit = true; if (f.stream) e.rev = ++f.next; } }
    return hit ? undefined : false;
  }).catch(() => 0);
}
// TV Royale keeps the TV_SIZE best battles of the last days, a few per player; everything else is not recorded at all
const tvScore = m => m.players[0].trophies + m.players[1].trophies;
function tvPlace(list, m) {                 // the list with m in it, or null when it does not make it
  const now = Date.now(); let l = list.filter(x => now - x.time < TV_DAYS * 86400000);
  for (const p of m.players) { const his = l.filter(x => x.players.some(q => q.lo === p.lo)).sort((a, b) => a.time - b.time);
    while (his.length >= TV_PER_PLAYER) { const old = his.shift(); l = l.filter(x => x !== old); } }
  l.push(m); l.sort((a, b) => tvScore(b) - tvScore(a) || b.time - a.time);
  l = l.slice(0, TV_SIZE); return l.includes(m) ? l : null;
}
// an uploaded replay is shown to other players' games: it must be the battle the relay ran, and nothing else
async function replayOk(b64text, r) {
  if (typeof b64text !== 'string' || b64text.length > 40000 || !/^[A-Za-z0-9+/]+=*$/.test(b64text)) return false;
  try {
    const raw = unb64(b64text), size = raw[0] | raw[1] << 8 | raw[2] << 16 | raw[3] << 24; if (size < 100 || size > 200000) return false;
    const rd = new Blob([raw.slice(4)]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > size) { rd.cancel(); return false; } parts.push(value); }
    if (n !== size) return false;
    const j = JSON.parse(await new Blob(parts).text()), bt = j.battle, los = r.players.map(p => p.id);
    if (j.rndSeed !== r.seed || !bt || !Array.isArray(j.cmd) || j.cmd.length > 600 || !Array.isArray(j.evt) || j.evt.length) return false;
    for (let i = 0; i < 2; i++) {
      const a = bt['avatar' + i], d = bt['deck' + i]; if (!a || a['accountID.lo'] !== los[i] || a.name !== r.players[i].name) return false;
      if (!Array.isArray(d) || d.length !== r.players[i].deck.length || d.some((c, k) => c.d !== r.players[i].deck[k][0] || c.l !== r.players[i].deck[k][1])) return false;
    }
    const ok = j.cmd.every(c => c && c.ct === 1 && c.c && [c.c.t, c.c.t2, c.c.idx, c.c.px, c.c.py].every(Number.isInteger) && c.c.t2 - c.c.t === 20 && c.c.t >= 0 && c.c.t < 9600
      && c.c.idx >= 0 && c.c.idx < 8 && c.c.px >= 0 && c.c.px <= 18000 && c.c.py >= 0 && c.c.py <= 32000 && c.c.idHi === 0 && los.includes(c.c.idLo));
    if (!ok) return false;
    // what is kept is written here from the relay's own record of the battle; only the card plays come from the upload
    const safe = new TextEncoder().encode(JSON.stringify(replayJson(r, j.cmd.map(({ c }) => ({ ct: 1, c: { t: c.t, t2: c.t2, idHi: 0, idLo: c.idLo, idx: c.idx, px: c.px, py: c.py } })))));
    const z = new Uint8Array(await new Response(new Blob([safe]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()), out = new Uint8Array(4 + z.length);
    new DataView(out.buffer).setUint32(0, safe.length, true); out.set(z, 4); return b64(out);
  } catch (e) { return false; }
}
// a battle as the game reads it (LogicBattle::loadReplay): the same as battleJson in the port's game_worker.js
const ARENA_LOC = [1, 2, 4, 3, 5, 7, 6, 8];                 // arenas.csv PvpLocation -> row of locations.csv
function replayJson(r, cmd) {
  const p = r.players, arena = Math.min(7, Math.max(p[0].arena | 0, p[1].arena | 0)), clan = q => q.clan && q.clan.cid ? q.clan : null, cname = c => String(c.name || '').slice(0, 30);
  const av = q => Object.assign({ 'accountID.hi': 0, 'accountID.lo': q.id | 0, name: String(q.name), expLevel: Math.max(1, q.level | 0), expPoints: 0, arena: 54000000 + (q.arena | 0) },
    clan(q) ? { clan_name: cname(q.clan), badge: 16000000 + (q.clan.badge | 0), 'clan_id.hi': 0, 'clan_id.lo': q.clan.cid | 0 } : {});
  const deck = q => q.deck.map(c => ({ d: c[0] | 0, l: c[1] | 0, c: 0 }));
  const o = { rndSeed: r.seed | 0, battle: { location: 15000000 + (ARENA_LOC[arena] || 2), NPC_f: 0, tournament: !!r.tournament, arena: 54000000 + arena, deck0: deck(p[0]), deck1: deck(p[1]), avatar0: av(p[0]), avatar1: av(p[1]) }, cmd, evt: [] };
  p.forEach((q, i) => { o['trophies' + i] = Math.max(0, q.trophies | 0); });
  p.forEach((q, i) => { if (clan(q)) o['clan' + i] = { cid: q.clan.cid | 0, name: cname(q.clan), badge: q.clan.badge | 0, role: q.clan.role | 0 }; });
  return o;
}

// a finished battle as the game's battle log JSON (LogicBattleLog 0xbdef0), for the friendly battle results in the clan chat
function battleLogJson(meta, ranked) {
  const pl = (q, i) => ({ 'acc.hi': 0, 'acc.lo': q.lo, name: q.name, alliance: q.clan ? q.clan.name : '', stars: meta.crowns[i] | 0, score: q.trophies + ((meta.change || [])[i] | 0),   // score: after the battle, score_p: before (the game shows the difference)
    arena: q.arena, score_p: q.trophies, highscore: 0, chest: 0, 'alli.hi': 0, 'alli.lo': q.clan ? q.clan.cid : 0, 'home.hi': 0, 'home.lo': q.lo,
    badge: q.clan ? 16000000 + q.clan.badge : 0, spells: q.deck.map(c => ({ d: c[0], l: c[1], c: 0 })) });
  return JSON.stringify({ player0: pl(meta.players[0], 0), player1: pl(meta.players[1], 1), arena: 54000000 + meta.arena, replayV: 0, tournament: false, challenge: !ranked });
}
// something for a player's inbox (the game's Activity Log). fn (optional) may refuse it by returning a reason
async function toInbox(B, lo, e, fn) {
  let why = '';
  await edit(B, `${P}inbox/${lo}.json`, () => ({ next: 0, list: [] }), v => {
    const now = Date.now(); v.list = v.list.filter(x => now - x.time < INBOX_DAYS * 86400000);
    why = fn ? fn(v) || '' : ''; if (why) return false;
    v.list.push(Object.assign({ id: ++v.next, time: now }, e)); while (v.list.length > INBOX_SIZE) v.list.shift();
  });
  return why;
}
// fuzzy clan search: case, spaces and symbols ignored; each query word may match a name word with typos (edit distance
// up to 1 per 4 letters), as a prefix, or anywhere inside; whole-name containment and order rank first. 0 = no match.
const norm = t => String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const words = t => norm(t).split(/[^a-z0-9]+/).filter(Boolean);
function typos(a, b) {                      // Damerau-Levenshtein: two swapped letters count as one typo
  const m = a.length, n = b.length; if (Math.abs(m - n) > 3) return 9;
  const d = Array.from({ length: m + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
function fuzzy(query, name) {
  const qs = words(query), ns = words(name); if (!qs.length) return 1;
  const flatQ = qs.join(''), flatN = ns.join('');
  let score = 0;
  if (flatN === flatQ) score += 100; else if (flatN.startsWith(flatQ)) score += 60; else if (flatN.includes(flatQ)) score += 40;
  for (const w of qs) {
    let best = 0;
    for (const nw of ns) {
      if (nw === w) best = Math.max(best, 30);
      else if (nw.startsWith(w)) best = Math.max(best, 22);
      else if (nw.includes(w)) best = Math.max(best, 15);
      else { const d = typos(w, nw.slice(0, Math.max(w.length, Math.min(nw.length, w.length + 1)))), allow = Math.max(1, Math.floor(w.length / 4));
             if (w.length >= 3 && d <= allow) best = Math.max(best, 12 - d * 3); }
    }
    if (!best && flatN.includes(w)) best = 10;
    if (!best) return score >= 40 ? score : 0;       // every word must match somewhere (unless the whole query is in the name)
    score += best;
  }
  return score;
}
// Which websites' pages may use this server: any (the game page can be hosted anywhere and pointed here with its
// `endpoint`), or only those in CR_ALLOWED_ORIGINS ("https://a.com, https://b.com"). A page of another website never gets
// to use the cookie (see tokenOf): it has to sign in itself, so it cannot act for a player who is signed in elsewhere.
function ownPage(request) {
  const o = request.headers.get('Origin'); if (!o) return true;
  try {
    const h = new URL(o).hostname, me = new URL(request.url).hostname, local = x => x === 'localhost' || x === '127.0.0.1';
    return h === me || (local(h) && local(me)) || ((h === 'nostaliga.fun' || h.endsWith('.nostaliga.fun')) && (me === 'nostaliga.fun' || me.endsWith('.nostaliga.fun')));
  } catch (e) { return false; }
}
function originOk(request, env) {
  const list = String(env.CR_ALLOWED_ORIGINS || '*').split(',').map(x => x.trim().replace(/\/+$/, ''));
  return ownPage(request) || list.includes('*') || list.includes(request.headers.get('Origin'));
}
const ETAG = Symbol('etag'), CHANGED = Symbol('changed');
const LOCK_FAILS = 10, LOCK_MS = 15 * 60000, SIGNUPS_PER_HOUR = 5;
export async function onRequest({ request, env, params, waitUntil }) {
  if (!originOk(request, env)) return fail('Not allowed from this site.', 403);
  if (!env.BUCKET) return fail('The Clash Royale account storage is not configured.', 503);
  const B = env.BUCKET;
  const path = [].concat(params.path || []);
  const route = path[0] || '', method = request.method;

  if (route === 'signup' && method === 'POST') {
    const ip = request.headers.get('CF-Connecting-IP') || 'local', hour = Math.floor(Date.now() / 3600000);
    const lk = `${P}limits/signup-${await sha256(ip)}-${hour}.json`, lim = (await getJSON(B, lk)) || { n: 0 };
    if (lim.n >= SIGNUPS_PER_HOUR) return fail('Too many new accounts from here. Try again later.', 429);
    await putJSON(B, lk, { n: lim.n + 1 });
    const b = await body(request);
    const username = String(b.username || '').trim();
    if (!NAME_RE.test(username)) return fail('The name needs 3 to 16 letters, digits or _.');
    const pe = checkPassword(b.password, b.confirm); if (pe) return fail(pe);
    const key = `${P}users/${username.toLowerCase()}.json`;
    if (await B.head(key)) return fail('That name is already taken.', 409);
    // the player number in the game comes from the id: one nobody has yet
    let id; do { id = crypto.randomUUID(); } while (await B.head(`${P}players/${loOf(id)}.json`));
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const user = { id, username, salt: b64(salt), iter: ITER, hash: await pbkdf2(b.password, salt, ITER), created: Date.now() };
    // create-only: a second sign-up racing for the same name loses here
    const put = await putJSON(B, key, user, { onlyIf: { etagDoesNotMatch: '*' } });
    if (!put) return fail('That name is already taken.', 409);
    await putJSON(B, `${P}ids/${id}.json`, { username });
    await putJSON(B, `${P}players/${loOf(id)}.json`, { id });
    const tok = await newSession(env, id);
    return withCookie(json({ token: tok, user: publicUser(user) }), cookie(request, tok, SESSION_DAYS * 86400));
  }

  if (route === 'login' && method === 'POST') {
    const b = await body(request);
    const username = String(b.username || '').trim();
    const user = NAME_RE.test(username) ? await getJSON(B, `${P}users/${username.toLowerCase()}.json`) : null;
    const wrong = () => fail('Wrong name or password.', 401);
    if (!user || typeof b.password !== 'string') return wrong();
    // wrong passwords lock this account for the place they come from only: a stranger cannot lock the owner out
    const fk = `${P}limits/login-${await sha256(user.id + '|' + (request.headers.get('CF-Connecting-IP') || 'local'))}.json`, bad = (await getJSON(B, fk)) || { n: 0 };
    if (bad.until && Date.now() < bad.until) return fail('Too many wrong passwords. Try again in a few minutes.', 429);
    if (!sameString(await pbkdf2(b.password, unb64(user.salt), user.iter), user.hash)) {
      bad.n++; if (bad.n >= LOCK_FAILS) { bad.until = Date.now() + LOCK_MS; bad.n = 0; }
      await putJSON(B, fk, bad);
      return wrong();
    }
    if (bad.n || bad.until) await B.delete(fk);
    const tok = await newSession(env, user.id);
    return withCookie(json({ token: tok, user: publicUser(user) }), cookie(request, tok, SESSION_DAYS * 86400));
  }


  // everything below needs a session
  // (what a running game asks all the time gets its session from memory for some seconds; account changes never do)
  const often = ['clan', 'tv', 'top', 'player', 'replay', 'stats', 'result', 'log', 'inbox'].includes(route), tk = tokenOf(request);
  const s = often && tk ? await mem('s:' + tk, 20000, () => session(env, request)) : await session(env, request);
  if (!s) return route === 'me' ? withCookie(fail('Please log in again.', 401), cookie(request, '', 0)) : fail('Please log in again.', 401);
  const user = s.user;

  if (route === 'me' && method === 'GET') return json({ token: tokenOf(request), user: publicUser(user) });

  if (route === 'logout' && method === 'POST') { await B.delete(`${P}sessions/${s.tokenHash}.json`); MEM.delete('s:' + tk); return withCookie(json({ ok: true }), cookie(request, '', 0)); }

  if (route === 'namecheck' && method === 'GET' && path[1]) {
    const name = decodeURIComponent(path[1]).trim();
    if (!NAME_RE.test(name)) return json({ name, ok: false, error: 'format' });
    if (name.toLowerCase() !== user.username.toLowerCase() && await B.head(`${P}users/${name.toLowerCase()}.json`)) return json({ name, ok: false, error: 'taken' });
    return json({ name, ok: true });
  }
  if (route === 'profile' && method === 'POST') {
    const b = await body(request);
    delete user.pfp;                                   // records from before pictures were removed
    let key = `${P}users/${user.username.toLowerCase()}.json`;
    if (b.username !== undefined && String(b.username).trim() !== user.username) {
      const name = String(b.username).trim();
      if (!NAME_RE.test(name)) return fail('The name needs 3 to 16 letters, digits or _.');
      const nkey = `${P}users/${name.toLowerCase()}.json`;
      if (nkey !== key && await B.head(nkey)) return fail('That name is already taken.', 409);
      const old = key; user.username = name; key = nkey;
      if (nkey !== old) {
        const put = await putJSON(B, nkey, user, { onlyIf: { etagDoesNotMatch: '*' } });
        if (!put) return fail('That name is already taken.', 409);
        await putJSON(B, `${P}ids/${user.id}.json`, { username: name });
        await B.delete(old);
        return json({ user: publicUser(user) });
      }
    }
    await putJSON(B, key, user);
    return json({ user: publicUser(user) });
  }

  if (route === 'password' && method === 'POST') {
    const b = await body(request);
    if (typeof b.current !== 'string' || !sameString(await pbkdf2(b.current, unb64(user.salt), user.iter), user.hash))
      return fail('The current password is wrong.', 401);
    const pe = checkPassword(b.password, b.confirm); if (pe) return fail(pe);
    if (b.password === b.current) return fail('The new password is the same as the current one.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    user.salt = b64(salt); user.iter = ITER; user.hash = await pbkdf2(b.password, salt, ITER);
    user.validFrom = Date.now();                       // every other session of this account ends now
    await putJSON(B, `${P}users/${user.username.toLowerCase()}.json`, user);
    await putJSON(B, `${P}sessions/${s.tokenHash}.json`, { id: user.id, at: user.validFrom, exp: Date.now() + SESSION_DAYS * 86400000 });
    return json({ ok: true });
  }

  if (route === 'stats' && method === 'POST') {
    // from the game: its level only. Trophies, arena, wins: this server's own count
    const b = await body(request), lo = loOf(user.id);
    if (!(await B.head(`${P}players/${lo}.json`))) await putJSON(B, `${P}players/${lo}.json`, { id: user.id });
    const rt = await editRating(B, lo, v => v.seen ? false : void (v.seen = 1)), old = (await getJSON(B, `${P}stats/${user.id}.json`)) || {};
    const st = { id: user.id, lo, name: user.username, trophies: rt.t, best: Math.max(old.best | 0, rt.t), level: int(b.level, 1, 13), arena: rt.a,
                 wins: rt.w, losses: rt.l, threeCrowns: rt.c3, updated: Date.now() };
    if (['name', 'trophies', 'best', 'level', 'wins', 'losses', 'threeCrowns'].some(k => old[k] !== st[k])) await putJSON(B, `${P}stats/${user.id}.json`, st);
    waitUntil(onBoard(B, st));
    return json({ ok: true });
  }
  // a multiplayer battle ended: how, says the relay. Counted once, for both players (also for one who left)
  if (route === 'result' && method === 'POST') {
    const id = (await body(request)).match, lo = loOf(user.id), look = await relayMatch(env, id);
    if (!look || !look.players.some(p => p.id === lo)) return fail('No such battle', 404);
    if (look.wait) return json({ wait: true }, 202);
    let mineNow = null;
    if (!look.void && !look.friendly) {
      // safe to do again: a rating remembers its last battles and counts each of them once, so whoever asks first, or
      // again after an error, both players end up with exactly this battle's trophies
      const [c0, c1] = look.crowns, t = look.players.map(p => p.trophies), d = c0 === c1 ? 0 : c0 > c1 ? swing(t[0], t[1]) : -swing(t[1], t[0]);
      const rts = await Promise.all(look.players.map((p, i) => editRating(B, p.id, v => {
        if ((v.m || []).includes(id)) return false;
        const mine = i ? c1 : c0, theirs = i ? c0 : c1;
        v.m = [...(v.m || []), id].slice(-8); v.t = Math.max(0, v.t + (i ? -d : d)); v.a = arenaOf(v.t, v.a);
        if (mine > theirs) { v.w++; if (mine === 3) v.c3++; } else if (mine < theirs) v.l++;
      })));
      // both players' battle logs (the Activity Log's "Battles")
      const lp = look.players.map(p => ({ lo: p.id, name: p.name, trophies: p.trophies, level: p.level, arena: p.arena, clan: p.clan ? { cid: p.clan.cid, name: p.clan.name, badge: p.clan.badge } : null, deck: p.deck }));
      const row = { id, time: Date.now(), players: lp, crowns: look.crowns, arena: Math.max(lp[0].arena, lp[1].arena), change: [Math.max(d, -t[0]), Math.max(-d, -t[1])] };
      await Promise.all(look.players.map(p => edit(B, `${P}log/${p.id}.json`, () => ({ list: [] }), v => {
        if (v.list.some(x => x.id === id)) return false;
        v.list.push(row); while (v.list.length > LOG_SIZE) v.list.shift();
      }).catch(() => 0)));
      mineNow = rts[look.players.findIndex(p => p.id === lo)].t;
      // profiles and rankings follow in the background: nobody waits for them
      waitUntil(Promise.all(look.players.map(async (p, i) => {
        const rt = rts[i], m = await getJSON(B, `${P}players/${p.id}.json`), st = m && await getJSON(B, `${P}stats/${m.id}.json`); if (!st) return;
        if (st.trophies === rt.t && st.wins === rt.w && st.losses === rt.l) return;
        Object.assign(st, { trophies: rt.t, best: Math.max(st.best | 0, rt.t), arena: rt.a, wins: rt.w, losses: rt.l, threeCrowns: rt.c3, updated: Date.now() });
        await putJSON(B, `${P}stats/${m.id}.json`, st); await onBoard(B, st);
      })).catch(() => 0));
    }
    let wanted = false;                                      // is this battle worth recording? Most are not
    if (!look.void && !look.taken.includes('replay')) {
      const m = { players: look.players.map(p => ({ lo: p.id, trophies: p.trophies })), time: Date.now() };
      wanted = look.friendly || (look.crowns[0] + look.crowns[1] > 0 && !!tvPlace(await tvList(B), m));
    }
    return json({ trophies: mineNow, wanted });
  }
  if (route === 'log' && method === 'GET') {
    // a battle can be watched as long as its replay is kept (TV Royale)
    const v = (await getJSON(B, `${P}log/${loOf(user.id)}.json`)) || { list: [] }, tv = v.list.some(x => x.rid) ? await tvList(B) : [], now = Date.now();
    return json({ battles: v.list.map((x, i) => ({ n: Math.floor((x.time - 1767225600000) / 100), age: Math.max(0, Math.floor((now - x.time) / 1000)), rid: x.rid && tv.some(r => r.rid === x.rid) ? x.rid : 0, log: battleLogJson(x, true) })).reverse() });
  }
  if (route === 'inbox') {
    const key = `${P}inbox/${loOf(user.id)}.json`;
    if (method === 'GET') {
      const v = (await getJSON(B, key)) || { next: 0, list: [] }, since = Number(new URL(request.url).searchParams.get('since') || 0), now = Date.now();
      return json({ next: v.next, entries: v.list.filter(x => x.id > since && now - x.time < INBOX_DAYS * 86400000) });
    }
    if (method === 'POST' && path[1] === 'remove') {
      const id = (await body(request)).id | 0;
      await edit(B, key, () => ({ next: 0, list: [] }), v => { const n = v.list.length; v.list = v.list.filter(x => x.id !== id); if (v.list.length === n) return false; });
      return json({ ok: true });
    }
  }
  if (route === 'top' && method === 'GET') {
    if (new URL(request.url).searchParams.get('season')) { const l = await lastSeason(B); return json({ id: l.id, players: l.top.filter(x => x.trophies >= LEGEND).slice(0, BOARD_SIZE) }); }   // the previous season's ranking
    const cur = seasonNow(), board = (await mem('board', 15000, async () => (await getJSON(B, `${P}board.json`)) || [])).map(x => boardRow(x, cur)).sort((a, b) => b.trophies - a.trophies);
    const last = (await lastSeason(B)).top.filter(x => x.trophies >= LEGEND).slice(0, 3);
    return json({ last, players: board.slice(0, BOARD_SIZE).map(x => ({ lo: x.lo, name: x.name, trophies: x.trophies, clan: x.clan || undefined })) });
  }
  if (route === 'player' && method === 'GET' && /^\d{1,10}$/.test(path[1] || '')) {
    return json(await mem('p:' + path[1], 10000, async () => {
      const m = await getJSON(B, `${P}players/${path[1]}.json`); if (!m) return { stats: null, account: null, clan: null };
      const [st, sv, co] = await Promise.all([getJSON(B, `${P}stats/${m.id}.json`), getJSON(B, `${P}saves/${m.id}.json`), getJSON(B, `${P}clanof/${path[1]}.json`)]);
      let account = null;                                  // only the game's account file (home + avatar), not the rest of the save
      if (sv && sv.files) for (const k of Object.keys(sv.files)) if (k.endsWith('/crs_account.bin') && String(sv.files[k]).length <= MAX_ACCOUNT) account = sv.files[k];
      let clan = null;                                     // the player's clan, for their profile (name, badge, role)
      if (co) { const c = await getJSON(B, `${P}clans/${co.cid}.json`), x = c && c.members.find(x => x.lo === Number(path[1]));
        if (x) clan = { cid: c.cid, name: c.name, badge: c.badge, role: x.role }; }
      return { stats: st ? Object.assign({}, st, { id: undefined }) : null, account, clan };
    }));
  }
  // ---- clans (the in-page game server, runtime/crserver.c, turns these into the game's clan messages)
  if (route === 'clan') {
    // two members changing the clan at once: the later one starts again on the new state (nothing gets lost)
    for (let i = 0; ; i++) {
      try { return await clanRoute(); }
      catch (e) { if (e !== CHANGED) throw e; if (i >= 13) return fail('The clan is busy. Try again.', 503); await nap(20 + Math.random() * 80 * 2 ** Math.min(i, 4)); }
    }
  }
  async function clanRoute() {
    const lo = loOf(user.id), sub = path[1] || '';
    const ROLE = { member: 1, leader: 2, elder: 3, coleader: 4 };
    const getClan = async cid => { const o = await B.get(`${P}clans/${cid}.json`); if (!o) return null; const c = await o.json(); c[ETAG] = o.etag; return c; };
    // what the game needs of a clan (not the bookkeeping: who was seen when, gifts, ...)
    const view = c => ({ cid: c.cid, name: c.name, desc: c.desc, badge: c.badge, type: c.type, required: c.required, region: c.region,
      members: c.members.map(m => ({ lo: m.lo, name: m.name, role: m.role, trophies: m.trophies, level: m.level, arena: m.arena, donations: m.donations, received: m.received, online: m.online })) });
    const full = c => Object.assign(view(c), { stream: c.stream });
    const header = c => ({ cid: c.cid, name: c.name, badge: c.badge, type: c.type, required: c.required, region: c.region,
                           members: c.members.length, score: clanScore(c), donations: c.members.reduce((a, m) => a + (m.donations | 0), 0) });
    const clanScore = c => { const t = c.members.map(m => m.trophies | 0).sort((a, b) => b - a); let s = 0;   // the real game: top members weigh more
      t.forEach((v, i) => { s += Math.round(v * (i < 10 ? 0.5 : i < 20 ? 0.25 : i < 30 ? 0.12 : i < 40 ? 0.1 : 0.05)); }); return s; };
    const saveClan = async c => {
      c.members.sort((a, b) => (b.trophies | 0) - (a.trophies | 0));   // the member list, best first (as the game shows it)
      c.stream = c.stream.filter(e => !(e.kind === 4 && e.ev === 7));      // (an event 1.1.0 does not know)
      const gone = [], results = c.stream.filter(e => e.kind === 11);
      while (results.length > CLAN_RESULTS) { const e = results.shift(); gone.push(e); c.stream.splice(c.stream.indexOf(e), 1); }
      while (c.stream.length > 60) gone.push(c.stream.shift());
      const shares = c.stream.filter(e => e.kind === 5); while (shares.length > CLAN_RESULTS) { const e = shares.shift(); gone.push(e); c.stream.splice(c.stream.indexOf(e), 1); }
      // the clan list (search, joinable clans) changes when the clan does, not with every chat line; its points now and then
      const h = header(c), what = 'v2' + JSON.stringify(Object.assign({}, h, { score: 0, donations: 0 }));
      const listed = c.listed || {}, due = listed.what !== what || (listed.score !== h.score && Date.now() - (listed.at || 0) > 1800000);
      if (due) c.listed = { what, score: h.score, at: Date.now() };
      const put = await putJSON(B, `${P}clans/${c.cid}.json`, c, { onlyIf: c[ETAG] ? { etagMatches: c[ETAG] } : { etagDoesNotMatch: '*' } }).catch(() => null);
      if (!put) throw CHANGED;
      c[ETAG] = put.etag; MEM.delete('c:' + c.cid);
      if (due) { await edit(B, `${P}clanidx/${c.cid % CLAN_PARTS}.json`, () => [], l => { const i = l.findIndex(x => x.cid === c.cid); if (i >= 0) l.splice(i, 1); if (c.members.length) l.push(h); }).catch(() => 0); MEM.delete('clans'); }
      for (const e of gone) if ((e.kind === 11 || e.kind === 5) && e.rid) await B.delete(`${P}replays/${e.rid}.json`);   // a result left the chat: its replay too
    };
    const me = async () => { const st = (await getJSON(B, `${P}stats/${user.id}.json`)) || {};
      return { lo, name: user.username, role: 1, trophies: st.trophies | 0, level: st.level || 1, arena: st.arena | 0, donations: 0, received: 0, joined: Date.now() }; };
    const post = (c, e) => { e.id = e.rev = ++c.next; e.time = Date.now(); c.stream.push(e); return e; };   // rev: changes since (polls)
    const myCid = async () => { const m = await getJSON(B, `${P}clanof/${lo}.json`); return m ? m.cid : 0; };
    // a player's friendly battle leaves the clan stream: the entry stays as a tombstone so that polls (rev) pass it on
    const dropChallenge = async (c, who) => {
      const mine = c.stream.filter(e => e.kind === 10 && e.lo === who && !e.removed);
      for (const e of mine) { await B.delete(`${P}challenges/${c.cid}-${e.id}.json`); e.removed = true; e.rev = ++c.next; }
      return mine.length > 0;
    };
    const leave = async (cid, kicked) => {
      const c = await getClan(cid); if (!c) return;
      await dropChallenge(c, lo);
      const m = c.members.find(x => x.lo === lo);
      c.members = c.members.filter(x => x.lo !== lo);
      if (m && m.role === 2 && c.members.length) {             // the leader left: the longest-standing co-leader / elder / member leads
        const next = c.members.slice().sort((a, b) => (b.role === 4) - (a.role === 4) || (b.role === 3) - (a.role === 3) || a.joined - b.joined)[0];
        next.role = 2;
      }
      post(c, { kind: 4, ev: kicked ? 1 : 4, lo, name: user.username, role: m ? m.role : 1 });   // event: kicked / left
      await saveClan(c); await B.delete(`${P}clanof/${lo}.json`); MEM.delete('of:' + lo);
    };
    if (sub === 'create' && method === 'POST') {
      const b = await body(request), name = clean(b.name, 15).trim();
      if (name.length < 2) return fail('The clan name is too short.');
      if (await myCid()) await leave(await myCid());
      let cid; do { cid = 1 + Math.floor(Math.random() * 0x7ffffffe); } while (await B.head(`${P}clans/${cid}.json`));
      const m = await me(); m.role = ROLE.leader;
      const c = { cid, name, desc: clean(b.desc, 255), badge: int(b.badge, 0, 200), type: int(b.type, 1, 3) || 1,
                  required: int(b.required, 0, 10000), region: int(b.region, 0, 400), members: [m], stream: [], next: 0, created: Date.now() };
      post(c, { kind: 4, ev: 3, lo, name: user.username, role: m.role });      // event: joined
      await saveClan(c); await putJSON(B, `${P}clanof/${lo}.json`, { cid });
      return json({ clan: full(c) });
    }
    // a player joins: by hand, by an invitation, or because a join request was accepted
    const RANK = { 1: 1, 3: 2, 4: 3, 2: 4 };                 // member < elder < co-leader < leader
    const enter = async (c, m) => {
      const old = await getJSON(B, `${P}clanof/${m.lo}.json`); if (old && old.cid !== c.cid && m.lo === lo) await leave(old.cid);
      for (const e of c.stream) if (e.kind === 3 && e.lo === m.lo && e.state === 1) { e.removed = true; e.rev = ++c.next; }
      c.members.push(m); post(c, { kind: 4, ev: 3, lo: m.lo, name: m.name, role: 1 });
      await saveClan(c); await putJSON(B, `${P}clanof/${m.lo}.json`, { cid: c.cid }); MEM.delete('of:' + m.lo);
    };
    if (sub === 'top' && method === 'GET') {                 // ?local=1: the clans of my clan's location (all, when it has none)
      const list = await clanList(B), cid = new URL(request.url).searchParams.get('local') === '1' ? await myCid() : 0, mine = cid && list.find(h => h.cid === cid);
      return json({ clans: list.filter(h => !mine || !mine.region || h.region === mine.region).sort((a, b) => b.score - a.score).slice(0, 100) });
    }
    if (sub === 'invite' && method === 'POST') {              // the game's 14322: codes as its 24321 shows them
      const cid = await myCid(), c = cid && await getClan(cid), m = c && c.members.find(x => x.lo === lo), to = (await body(request)).lo | 0;
      if (!m || (m.role !== 2 && m.role !== 4)) return json({ error: 'Not allowed', code: 2 }, 403);
      if (!to || !(await B.head(`${P}players/${to}.json`))) return json({ error: 'No such player', code: 1 }, 404);
      if (await B.head(`${P}clanof/${to}.json`)) return json({ error: 'Already in a clan', code: 4 }, 409);
      const code = await toInbox(B, to, { type: 4, lo, name: user.username, level: m.level, cid, clan: c.name, badge: c.badge }, v =>
        v.list.some(x => x.type === 4 && x.cid === cid) ? '5' : v.list.filter(x => x.type === 4).length >= 10 ? '6' : '');
      return code ? json({ error: 'Not sent', code: Number(code) }, 409) : json({ ok: true });
    }
    if (sub === 'invited' && method === 'POST') {             // the game's 14323: accept an invitation from the inbox
      const id = (await body(request)).entry | 0, key = `${P}inbox/${lo}.json`, box = await getJSON(B, key), e = box && box.list.find(x => x.id === id && x.type === 4);
      if (!e) return json({ error: 'The invitation is gone.', code: 0 }, 404);
      const c = await getClan(e.cid), here = c && c.members.some(x => x.lo === lo);
      if (c && !here) { if (c.members.length >= 50) return json({ error: 'The clan is full.', code: 1 }, 403); if (await myCid()) await leave(await myCid()); await enter(c, await me()); }
      await edit(B, key, () => ({ next: 0, list: [] }), v => { v.list = v.list.filter(x => x.id !== id); });
      return c && c.members.length ? json({ clan: full(c) }) : json({ error: 'The clan is gone.', code: 0 }, 404);
    }
    if (sub === 'answer' && method === 'POST') {              // the game's 14321: accept or reject a join request
      const b = await body(request), cid = await myCid(), c = cid && await getClan(cid), m = c && c.members.find(x => x.lo === lo);
      if (!m || RANK[m.role] < 2) return fail('Not allowed', 403);
      const e = c.stream.find(x => x.id === (b.entry | 0) && x.kind === 3 && x.state === 1 && !x.removed); if (!e) return fail('Already answered', 409);
      const pm = b.accept ? await getJSON(B, `${P}players/${e.lo}.json`) : null, st = pm && await getJSON(B, `${P}stats/${pm.id}.json`);
      if (b.accept && c.members.length >= 50) return fail('The clan is full.', 403);
      if (b.accept && (!st || await B.head(`${P}clanof/${e.lo}.json`))) { e.removed = true; e.rev = ++c.next; await saveClan(c); return fail('This player is in a clan now.', 409); }
      e.state = b.accept ? 2 : 3; e.by = user.username; e.rev = ++c.next;
      if (b.accept) await enter(c, { lo: e.lo, name: st.name, role: 1, trophies: st.trophies | 0, level: st.level || 1, arena: st.arena | 0, donations: 0, received: 0, joined: Date.now() });
      else await saveClan(c);
      await toInbox(B, e.lo, { type: 3, lo, name: user.username, level: m.level, cid, clan: c.name, badge: c.badge, accepted: b.accept ? 1 : 0 }).catch(() => 0);
      return json({ ok: true });
    }
    if (sub === 'mail' && method === 'POST') {                // the game's 533: leader and co-leaders write to every member
      const b = await body(request), cid = await myCid(), c = cid && await getClan(cid), m = c && c.members.find(x => x.lo === lo);
      if (!m || (m.role !== 2 && m.role !== 4)) return fail('Not allowed', 403);
      const text = clean(b.text, 500), title = clean(b.title, 60); if (!text.trim()) return fail('Empty');
      const e = { type: 6, lo, name: user.username, level: m.level, cid, clan: c.name, badge: c.badge, title, text };
      waitUntil(Promise.all(c.members.map(x => toInbox(B, x.lo, e, v => { const old = v.list.filter(q => q.type === 6 && q.cid === cid); if (old.length >= 10) v.list.splice(v.list.indexOf(old[0]), 1); }).catch(() => 0))));
      return json({ ok: true });
    }
    if (sub === 'share' && method === 'POST') {               // the game's 527: one of my battles for the clan chat
      const b = await body(request), cid = await myCid(), c = cid && await getClan(cid), m = c && c.members.find(x => x.lo === lo); if (!m) return fail('Not in a clan', 404);
      const r = await getJSON(B, `${P}replays/${b.rid | 0}.json`); if (!r || !r.meta || (r.cid && r.cid !== cid)) return fail('Replay no longer available', 404);
      if (!r.meta.players.some(p => p.lo === lo)) return fail('Not your battle', 403);
      if (c.stream.some(x => x.kind === 5 && x.from === r.rid && !x.removed)) return fail('Already shared', 409);
      let rid; do { rid = 1 + Math.floor(Math.random() * 0x7ffffffe); } while (await B.head(`${P}replays/${rid}.json`));
      await putJSON(B, `${P}replays/${rid}.json`, { rid, data: r.data, meta: r.meta, cid });      // the chat's own copy: TV Royale may drop the other one
      const e = post(c, { kind: 5, lo, name: user.username, role: m.role, level: m.level, rid, from: r.rid, views: 0, text: clean(b.text, 128), log: battleLogJson(r.meta, !r.cid) });
      try { await saveClan(c); } catch (x) { await B.delete(`${P}replays/${rid}.json`); throw x; }
      return json({ entry: e });
    }
    if (sub === 'list' && method === 'GET') {
      const sp = new URL(request.url).searchParams, q = (sp.get('q') || '').slice(0, 40);
      let list = (await clanList(B)).slice();
      // the game's advanced search: location (region row, -1 any), members min..max, minimum clan points, and only
      // clans I can join (open, not full, my trophies reach the required trophies)
      const num = (k, d) => { const v = parseInt(sp.get(k), 10); return Number.isFinite(v) ? v : d; };
      const loc = num('loc', -1), mn = num('min', 0), mx = num('max', 50), pts = num('score', 0), joinable = num('join', 0);
      if (sp.has('min') || sp.has('loc')) {
        const mine = joinable ? ((await getJSON(B, `${P}stats/${user.id}.json`)) || {}).trophies | 0 : 0;
        list = list.filter(h => (loc < 0 || (h.region | 0) === loc) && h.members >= mn && h.members <= (mx || 50) && (h.score | 0) >= pts
          && (!joinable || (h.type === 1 && h.members < 50 && mine >= (h.required | 0))));
      }
      if (q.trim()) {
        list = list.map(h => Object.assign({}, h, { m: fuzzy(q, h.name) })).filter(h => h.m > 0);
        list.sort((a, b) => b.m - a.m || b.score - a.score);
        list.forEach(h => { delete h.m; });
      } else list.sort((a, b) => b.score - a.score);
      return json({ clans: list.slice(0, 50) });
    }
    if (sub === 'mine' && method === 'GET') {
      // asked every few seconds by every member's game: when nothing happened since, the answer is a few bytes
      const since = Number(new URL(request.url).searchParams.get('since') || 0), now = Date.now();
      const cid = since ? await mem('of:' + lo, 10000, myCid) : await myCid(); if (!cid) return json({ clan: null, entries: [] });
      // "online" is written less often in a big clan: 50 members writing every minute would jam its file
      const every = c => Math.min(240000, Math.max(110000, c.members.length * 5000)), recent = c => every(c) * 2;
      const online = c => c.members.filter(x => (c.seen || {})[x.lo] && now - c.seen[x.lo] < recent(c)).length;
      if (since) {
        const c = await mem('c:' + cid, 2000, () => getClan(cid));
        if (c && c.next === since && c.members.some(x => x.lo === lo) && now - ((c.seen || {})[lo] || 0) < every(c) + 10000 && !(c.gifts || []).some(g => g.to === lo)) return json({ same: true, online: online(c) });
      }
      const c = await getClan(cid); if (!c || !c.members.some(x => x.lo === lo)) { MEM.delete('of:' + lo); return json({ clan: null, entries: [] }); }
      let dirty = false; c.seen = c.seen || {};
      if (now - (c.seen[lo] || 0) > every(c)) { c.seen[lo] = now; dirty = true; for (const k of Object.keys(c.seen)) if (!c.members.some(x => x.lo === Number(k))) delete c.seen[k]; }
      const st = (await getJSON(B, `${P}stats/${user.id}.json`)) || {}, m = c.members.find(x => x.lo === lo);   // keep the member's row current
      if (m.trophies !== (st.trophies | 0) || m.name !== user.username || (st.level && m.level !== st.level)) { m.trophies = st.trophies | 0; m.level = st.level || m.level; m.arena = st.arena | 0; m.name = user.username; dirty = true; }
      const gifts = (c.gifts || []).filter(g => g.to === lo);
      if (gifts.length) { c.gifts = c.gifts.filter(g => g.to !== lo); dirty = true; }
      if (dirty) await saveClan(c);
      for (const x of c.members) x.online = !!(c.seen[x.lo] && now - c.seen[x.lo] < recent(c));
      return json({ clan: view(c), entries: c.stream.filter(e => (e.rev || e.id) > since), gifts });
    }
    if (sub === 'leave' && method === 'POST') { const cid = await myCid(); if (cid) await leave(cid); return json({ ok: true }); }
    if (sub === 'chat' && method === 'POST') {
      const cid = await myCid(); if (!cid) return fail('Not in a clan', 404);
      const c = await getClan(cid); const m = c && c.members.find(x => x.lo === lo); if (!m) return fail('Not in a clan', 404);
      const text = clean((await body(request)).text, 128); if (!text.trim()) return fail('Empty');
      const e = post(c, { kind: 2, lo, name: user.username, role: m.role, level: m.level, text });
      await saveClan(c); return json({ entry: e });
    }
    if (sub === 'challenge' && method === 'POST') {           // a friendly battle (the game's 534 / 14123)
      const cid = await myCid(); const c = cid && await getClan(cid); const m = c && c.members.find(x => x.lo === lo); if (!m) return fail('Not in a clan', 404);
      if (path[2] === 'started') {                            // a clanmate is in: nobody else can accept it
        const e = c.stream.find(x => x.kind === 10 && x.lo === lo && !x.removed && !x.closed);
        if (e) { e.closed = true; e.rev = ++c.next; await B.delete(`${P}challenges/${cid}-${e.id}.json`); await saveClan(c); }
        return json({ ok: true });
      }
      const had = await dropChallenge(c, lo);                 // one open friendly battle per player
      if (path[2] === 'cancel') { if (had) await saveClan(c); return json({ ok: true }); }
      const b = await body(request), st = (await getJSON(B, `${P}stats/${user.id}.json`)) || {};
      const e = post(c, { kind: 10, lo, name: user.username, role: m.role, level: m.level, trophies: st.trophies | 0,
                          text: clean(b.text, 128), tournament: b.tournament ? 1 : 0 });
      const room = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
      await putJSON(B, `${P}challenges/${cid}-${e.id}.json`, { room });
      await saveClan(c); return json({ entry: e, room });
    }
    if (sub === 'accept' && method === 'POST') {              // the game's 14120: join a clanmate's friendly battle
      const cid = await myCid(); const c = cid && await getClan(cid); if (!c || !c.members.find(x => x.lo === lo)) return fail('Not in a clan', 404);
      const id = (await body(request)).entry | 0, e = c.stream.find(x => x.id === id && x.kind === 10);
      if (!e || e.removed || e.closed || e.lo === lo) return fail('Someone has already accepted this challenge', 409);
      const r = await getJSON(B, `${P}challenges/${cid}-${id}.json`);
      let open = !!r;                                          // the host may be gone (page closed): ask the relay
      if (r && env.CR_RELAY_SVC) { try { open = !!(await (await env.CR_RELAY_SVC.fetch(`https://relay/room/${r.room}`)).json()).open; } catch (x) { open = false; } }
      // (a new one gets a moment: its host is still connecting to the relay)
      if (!open) { if (Date.now() - e.time > 15000) { await dropChallenge(c, e.lo); await saveClan(c); } return fail('The challenge is gone', 409); }
      return json({ room: r.room });
    }
    if (sub === 'request' && method === 'POST') {             // a card request (the game's 524): shown to the clan
      const cid = await myCid(); const c = cid && await getClan(cid); const m = c && c.members.find(x => x.lo === lo); if (!m) return fail('Not in a clan', 404);
      // the game allows one request in 8 hours; so does this server
      const rk = `${P}requests/${lo}.json`, last = await getJSON(B, rk);
      if (last && Date.now() - last.t < 8 * 3600000 - 300000) return fail('You can request cards again later.', 409);
      const b = await body(request), sp = b.spell | 0; if (Math.floor(sp / 1000000) < 26 || Math.floor(sp / 1000000) > 28) return fail('No such card');
      c.stream = c.stream.filter(e => !(e.kind === 1 && e.lo === lo));   // one open request per player
      const e = post(c, { kind: 1, lo, name: user.username, role: m.role, level: m.level, spell: int(b.spell, 0, 99999999), max: 10,
                          got: 0, donors: [], text: clean(b.text, 128) });
      await saveClan(c); await putJSON(B, rk, { t: Date.now() }); return json({ entry: e });
    }
    if (sub === 'settings' && method === 'POST') {            // the game's ChangeAllianceSettings: leader / co-leader only
      const cid = await myCid(); const c = cid && await getClan(cid); const m = c && c.members.find(x => x.lo === lo);
      if (!m || (m.role !== 2 && m.role !== 4)) return fail('Not allowed', 403);
      const b = await body(request);
      c.desc = clean(b.desc, 255); c.badge = int(b.badge, 0, 200); c.type = int(b.type, 1, 3) || 1; c.required = int(b.required, 0, 10000); c.region = int(b.region, 0, 400);
      c.next++;                                               // for the polls; 1.1.0 has no chat line for changed settings
      await saveClan(c); return json({ ok: true });
    }
    if (sub === 'donate' && method === 'POST') {              // a donated card (the game's 14310): to the request's player
      const cid = await myCid(); const c = cid && await getClan(cid); const m = c && c.members.find(x => x.lo === lo); if (!m) return fail('Not in a clan', 404);
      const b = await body(request), e = c.stream.find(x => x.id === (b.entry | 0) && x.kind === 1);
      if (!e || e.lo === lo || (e.spell | 0) !== (b.spell | 0) || e.got >= e.max) return fail('The request is full or gone.', 409);
      const d = e.donors.find(x => x.lo === lo); if (d) d.count++; else e.donors.push({ lo, name: user.username, count: 1 });
      e.got++; m.donations = (m.donations | 0) + 1;
      const r = c.members.find(x => x.lo === e.lo); if (r) r.received = (r.received | 0) + 1;
      (c.gifts = c.gifts || []).push({ to: e.lo, spell: e.spell, from: user.username });
      e.rev = ++c.next;                                        // the same entry, changed: the next poll sends it again
      await saveClan(c); return json({ entry: e });
    }
    if ((sub === 'kick' || sub === 'role') && method === 'POST') {
      const b = await body(request), cid = await myCid(); const c = cid && await getClan(cid); if (!c) return fail('Not in a clan', 404);
      const meM = c.members.find(x => x.lo === lo), t = c.members.find(x => x.lo === (b.lo | 0));
      const rank = r => ({ 1: 1, 3: 2, 4: 3, 2: 4 })[r] || 0;           // member < elder < co-leader < leader
      if (!meM || !t || t === meM || rank(meM.role) < 2 || rank(t.role) >= rank(meM.role)) return fail('Not allowed', 403);
      if (sub === 'kick') {
        await dropChallenge(c, t.lo);
        c.members = c.members.filter(x => x !== t); await B.delete(`${P}clanof/${t.lo}.json`);
        post(c, { kind: 4, ev: 1, lo: t.lo, name: t.name, role: t.role, by: user.username }); MEM.delete('of:' + t.lo);
        waitUntil(toInbox(B, t.lo, { type: 5, lo, name: user.username, level: meM.level, cid, clan: c.name, badge: c.badge, text: clean(b.text, 200) }).catch(() => 0));
      } else {
        const role = int(b.role, 1, 4); if (rank(role) >= rank(meM.role) && meM.role !== 2) return fail('Not allowed', 403);
        if (role === 2) meM.role = 4;                                    // passing on the lead
        post(c, { kind: 4, ev: rank(role) > rank(t.role) ? 5 : 6, lo: t.lo, name: t.name, role, by: user.username });   // promoted / demoted
        t.role = role;
      }
      await saveClan(c); return json({ ok: true });
    }
    if (/^\d+$/.test(sub)) {
      const c = await getClan(sub); if (!c) return fail('No such clan', 404);
      if (path[2] === 'join' && method === 'POST') {
        if (c.members.find(x => x.lo === lo)) return json({ clan: full(c) });
        // code: the reason as the game's 24302 shows it (1 full, 2 closed, 4 not enough trophies)
        if (c.type !== 1) return json({ error: 'The clan is closed.', code: 2 }, 403);
        if (c.members.length >= 50) return json({ error: 'The clan is full.', code: 1 }, 403);
        const m = await me(); if (m.trophies < c.required) return json({ error: 'Not enough trophies.', code: 4 }, 403);
        await enter(c, m); return json({ clan: full(c) });
      }
      if (path[2] === 'ask' && method === 'POST') {           // the game's 14317: ask to join; 24320 shows 1 closed, 3 trophies
        const m = await me();
        if (c.type !== 2 || c.members.some(x => x.lo === lo)) return json({ error: 'The clan is closed.', code: 1 }, 403);
        if (m.trophies < c.required) return json({ error: 'Not enough trophies.', code: 3 }, 403);
        if (await myCid()) return json({ error: 'Leave your clan first.', code: 5 }, 409);
        if (c.stream.filter(e => e.kind === 3 && e.state === 1 && !e.removed).length >= 20) return json({ error: 'Too many requests.', code: 5 }, 409);
        if (c.stream.some(e => e.kind === 3 && e.lo === lo && e.state === 1 && !e.removed)) return json({ error: 'You have already asked.', code: 2 }, 409);
        post(c, { kind: 3, lo, name: user.username, role: 1, level: m.level, trophies: m.trophies, state: 1, text: clean((await body(request)).text, 128) });
        await saveClan(c); return json({ ok: true });
      }
      if (method === 'GET') return json({ clan: view(c) });
    }
    return fail('Not found', 404);
  }
  // ---- replays (TV Royale, friendly battle results in the clan chat): who played, how it ended: from the relay. The
  // uploaded data is checked against that battle before other players' games get to see it
  if (route === 'replay' && method === 'POST') {
    const b = await body(request), lo = loOf(user.id), look = await relayMatch(env, b.match);
    if (!look || look.wait || look.void || !look.players.some(p => p.id === lo)) return fail('No such battle', 404);
    if (look.taken.includes('replay')) return json({ ok: true });
    const data = await replayOk(b.data, look); if (!data) return fail('Bad replay');
    const r = await relayMatch(env, b.match, 'replay'); if (!r || !r.first) return json({ ok: true });       // the other player was faster
    const rid = 1 + Math.floor(Math.random() * 0x7ffffffe);
    const players = r.players.map(p => ({ lo: p.id, name: p.name, trophies: p.trophies, level: p.level, arena: p.arena, clan: p.clan ? { cid: p.clan.cid, name: p.clan.name, badge: p.clan.badge } : null, deck: p.deck }));
    const meta = { rid, time: Date.now(), players, crowns: r.crowns, arena: Math.max(players[0].arena, players[1].arena), views: 0 };
    if (r.friendly) {
      const co = await getJSON(B, `${P}clanof/${players[0].lo}.json`); if (!co) return json({ ok: true });
      await putJSON(B, `${P}replays/${rid}.json`, { rid, data, meta, cid: co.cid });
      const old = [];
      await edit(B, `${P}clans/${co.cid}.json`, () => ({ members: [] }), c => {
        old.length = 0; const host = c.members.find(x => x.lo === players[0].lo); if (!host) return false;
        for (const e of c.stream) if (e.kind === 10 && e.lo === host.lo && e.closed && !e.removed) { e.removed = true; e.rev = ++c.next; }
        const id = ++c.next;
        c.stream.push({ id, rev: id, time: Date.now(), kind: 11, lo: host.lo, name: host.name, role: host.role, level: host.level, rid, views: 0, tournament: r.tournament ? 1 : 0, log: battleLogJson(meta) });
        const res = c.stream.filter(e => e.kind === 11);
        while (res.length > CLAN_RESULTS) { const e = res.shift(); old.push(e); c.stream.splice(c.stream.indexOf(e), 1); }
        while (c.stream.length > 60) old.push(c.stream.shift());
      });
      for (const e of old) if (e.kind === 11) await B.delete(`${P}replays/${e.rid}.json`);
      MEM.delete('c:' + co.cid); return json({ rid });
    }
    await putJSON(B, `${P}replays/${rid}.json`, { rid, data, meta });
    await Promise.all(players.map(p => edit(B, `${P}log/${p.lo}.json`, () => ({ list: [] }), v => { const x = v.list.find(x => x.id === b.match); if (!x) return false; x.rid = rid; }).catch(() => 0)));
    let gone = [];
    try {
      await edit(B, `${P}tv.json`, () => ({ list: [], old: [] }), v => {
        const f = tvFile(v), next = tvPlace(f.list, meta), now = Date.now();
        if (!next) { gone = [rid]; return false; }
        // off the list: still there for players who have it open, deleted after TV_GRACE
        gone = f.old.filter(x => now - x.at > TV_GRACE).map(x => x.rid);
        return { list: next, old: f.old.filter(x => now - x.at <= TV_GRACE).concat(f.list.filter(x => !next.includes(x)).map(x => ({ rid: x.rid, at: now }))) };
      });
    } catch (e) { gone = [rid]; }                                              // too busy: this one is not recorded
    for (const x of gone) await B.delete(`${P}replays/${x}.json`);
    MEM.delete('tv'); return json({ rid });
  }
  if (route === 'replay' && method === 'GET' && /^\d{1,10}$/.test(path[1] || '')) {
    const r = await getJSON(B, `${P}replays/${path[1]}.json`); if (!r) return fail('Replay no longer available', 404);
    if (r.cid) { const co = await getJSON(B, `${P}clanof/${loOf(user.id)}.json`); if (!co || co.cid !== r.cid) return fail('Replay no longer available', 404); }   // a clan's own
    const x = VIEWS.get(r.rid) || { key: r.cid ? `${P}clans/${r.cid}.json` : `${P}tv.json`, n: 0 }, idle = !VIEWS.size; x.n++; VIEWS.set(r.rid, x);
    if (Date.now() - viewsAt > 5000) waitUntil(flushViews(B)); else if (idle) waitUntil(nap(5000).then(() => flushViews(B)));
    return json({ data: r.data });
  }
  if (route === 'tv' && method === 'GET') {
    // each player's place on the leaderboard now (the TV Royale list shows "Ranked #n"; 0 when not on it)
    return json(await mem('tvlist', 10000, async () => {
      const tv = await tvList(B), board = await mem('board', 15000, async () => (await getJSON(B, `${P}board.json`)) || []);
      const now = Date.now();
      return { replays: tv.filter(r => now - r.time < TV_DAYS * 86400000).slice(0, TV_SIZE).map(r => ({ rid: r.rid, time: r.time, views: r.views, crowns: r.crowns, arena: r.arena,
        players: r.players.map(p => Object.assign({}, p, { rank: board.findIndex(x => x.lo === p.lo) + 1 })) })) };
    }));
  }
  if (route === 'save') {
    const key = `${P}saves/${user.id}.json`;
    if (method === 'GET') {
      const o = await B.get(key);
      if (!o) return fail('No save yet', 404);
      // with the trophies as counted here: the game starts from those (a battle left early counts as lost)
      const v = await o.json(), slo = loOf(user.id), rt = (await B.head(`${P}rating/${slo}.json`)) ? await editRating(B, slo, () => false) : null;
      return json({ rev: v.rev, files: v.files, trophies: rt ? rt.t : null, season: rt && rt.last || undefined });
    }
    if (method === 'PUT') {
      if (Number(request.headers.get('Content-Length') || 0) > MAX_SAVE) return fail('The save is too large.', 413);
      const text = await request.text();
      if (text.length > MAX_SAVE) return fail('The save is too large.', 413);
      let save; try { save = JSON.parse(text); } catch (e) { return fail('Bad save'); }
      if (!save || typeof save.files !== 'object' || !Number.isInteger(save.rev)) return fail('Bad save');
      const files = Object.entries(save.files || {});
      if (Array.isArray(save.files) || files.length > 60 || files.some(([k, v]) => typeof v !== 'string' || k.length > 200 || !/^(files|shared_prefs)\/[\w./ -]+$/.test(k) || k.includes('..'))) return fail('Bad save');
      const cur = await B.head(key);
      const curRev = cur && cur.customMetadata ? Number(cur.customMetadata.rev) : 0;
      if (save.rev !== curRev) return json({ error: 'The cloud has a newer save.', rev: curRev }, 409);
      const rev = curRev + 1;
      await B.put(key, JSON.stringify({ rev, files: save.files }), { httpMetadata: { contentType: 'application/json' }, customMetadata: { rev: String(rev) } });
      return json({ rev });
    }
  }
  return fail('Not found', 404);
}
