import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { handleClashRoyale } from './lib/clash-royale.mjs';
import { d1Bucket } from './lib/clash-royale-d1.mjs';
import { relayService } from './lib/clash-royale-relay.mjs';
import { needsGameIsolation } from './lib/isolation-page.mjs';

// A D1 stand-in built on node:sqlite: prepare/bind/first/all/run with meta.changes, the calls the worker makes.
function mockD1() {
  const db = new DatabaseSync(':memory:');
  class Statement {
    constructor(sql) { this.sql = sql; this.args = []; }
    bind(...args) { this.args = args; return this; }
    async first() { return db.prepare(this.sql).get(...this.args) ?? null; }
    async all() { return { results: db.prepare(this.sql).all(...this.args) }; }
    async run() {
      const info = db.prepare(this.sql).run(...this.args);
      return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    }
  }
  return { db, env: { PLAYER_DB: { prepare: sql => new Statement(sql) }, CR_ALLOWED_ORIGINS: '' } };
}

const ORIGIN = 'https://dilldoe-games.pages.dev';
const nap = ms => new Promise(r => setTimeout(r, ms));
const hexOf = s => crypto.createHash('sha256').update(s).digest('hex');

function caller(env) {
  const pending = [];
  const ctx = { waitUntil: p => { pending.push(Promise.resolve(p).catch(() => {})); } };
  return async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = 'Bearer ' + token;
    let payload;
    if (body !== undefined) { payload = typeof body === 'string' ? body : JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const res = await handleClashRoyale(new Request(ORIGIN + '/api/clashroyale/' + path, { method, headers: h, body: payload }), env, ctx);
    let json = null; try { json = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, body: json };
  };
}
const flush = () => nap(30);
const loOf = id => { let lo = parseInt(id.replace(/-/g, '').slice(0, 8), 16) & 0x7fffffff; if (lo < 2) lo += 2; return lo; };

// unsigned LEB-style number as the relay's cardsOk/emoteOk read it (first byte: 6 bits + sign + continuation)
function vint(v, neg) {
  const out = [];
  let first = v & 0x3f; v = Math.floor(v / 64);
  if (neg) first |= 0x40;
  if (v > 0) {
    first |= 0x80; out.push(first);
    while (v > 0) { let b = v & 0x7f; v = Math.floor(v / 128); if (v > 0) b |= 0x80; out.push(b); }
  } else out.push(first);
  return out;
}
function cardCmd(lo, tick) {
  const bytes = [...vint(1), ...vint(tick), ...vint(tick + 20), ...vint(0), ...vint(lo), ...vint(2), 0, ...vint(9000), ...vint(16000)];
  return Buffer.from(bytes).toString('base64');
}
function emote(lo) {
  const bytes = [3, 0, ...vint(lo), 0, 0, 0];
  return Buffer.from(bytes).toString('base64');
}
const DECK = [0, 1, 2, 3, 4, 5, 6, 7].map(i => [26000000 + i, 1]);

test('D1 bucket: get, head, conditional put, metadata, delete', async () => {
  const { env } = mockD1();
  const B = d1Bucket(env.PLAYER_DB);
  assert.equal(await B.get('a'), null);
  const first = await B.put('a', JSON.stringify({ n: 1 }), { customMetadata: { rev: '1' } });
  const got = await B.get('a');
  assert.deepEqual(await got.json(), { n: 1 });
  assert.equal(got.etag, first.etag);
  assert.equal(got.customMetadata.rev, '1');
  assert.equal((await B.head('a')).etag, first.etag);
  // insert-only fails when the key exists
  await assert.rejects(B.put('a', '{}', { onlyIf: { etagDoesNotMatch: '*' } }), /PreconditionFailed/);
  // etagMatches needs the current tag
  await assert.rejects(B.put('a', '{}', { onlyIf: { etagMatches: 'nope' } }), /PreconditionFailed/);
  const second = await B.put('a', JSON.stringify({ n: 2 }), { onlyIf: { etagMatches: first.etag }, customMetadata: { rev: '2' } });
  assert.notEqual(second.etag, first.etag);
  await assert.rejects(B.put('a', '{}', { onlyIf: { etagMatches: first.etag } }), /PreconditionFailed/);
  assert.deepEqual(await (await B.get('a')).json(), { n: 2 });
  assert.equal((await B.head('a')).customMetadata.rev, '2');
  await B.put('new', '{}', { onlyIf: { etagDoesNotMatch: '*' } });
  assert.ok(await B.head('new'));
  await B.delete('a');
  assert.equal(await B.head('a'), null);
});

test('Clash Royale account API runs on D1: signup, login, me, saves with revision, stats, origin limit', async () => {
  const { env } = mockD1();
  const call = caller(env);
  let r = await call('signup', { method: 'POST', body: { username: 'Ana_One', password: 'secret-a', confirm: 'secret-a' }, headers: { 'CF-Connecting-IP': '198.51.100.1' } });
  assert.equal(r.status, 200); assert.match(r.body.token, /^[0-9a-f]{64}$/); assert.equal(r.body.user.username, 'Ana_One');
  const tok = r.body.token;
  r = await call('me', { token: tok });
  assert.equal(r.status, 200); assert.equal(r.body.user.username, 'Ana_One');
  // same name in other case is taken; wrong password and missing session are refused
  r = await call('signup', { method: 'POST', body: { username: 'ana_one', password: 'secret-b' }, headers: { 'CF-Connecting-IP': '198.51.100.2' } });
  assert.equal(r.status, 409);
  r = await call('login', { method: 'POST', body: { username: 'Ana_One', password: 'wrong-pass' } });
  assert.equal(r.status, 401);
  r = await call('me', { token: '0'.repeat(64) });
  assert.equal(r.status, 401);
  r = await call('login', { method: 'POST', body: { username: 'ana_one', password: 'secret-a' } });
  assert.equal(r.status, 200); assert.match(r.body.token, /^[0-9a-f]{64}$/);
  // save revisions: create, read, replace, refuse an outdated revision
  r = await call('save', { method: 'PUT', token: tok, body: { rev: 0, files: { 'files/x': 'AA==' } } });
  assert.equal(r.status, 200); assert.equal(r.body.rev, 1);
  r = await call('save', { token: tok });
  assert.equal(r.status, 200); assert.equal(r.body.rev, 1); assert.equal(r.body.files['files/x'], 'AA==');
  r = await call('save', { method: 'PUT', token: tok, body: { rev: 0, files: {} } });
  assert.equal(r.status, 409); assert.equal(r.body.rev, 1);
  r = await call('save', { method: 'PUT', token: tok, body: { rev: 1, files: { 'files/x': 'BB==' } } });
  assert.equal(r.status, 200); assert.equal(r.body.rev, 2);
  // stats and leaderboard
  r = await call('stats', { method: 'POST', token: tok, body: { trophies: 412, best: 412, level: 3, arena: 2, wins: 4, losses: 1, threeCrowns: 1 } });
  assert.equal(r.status, 200);
  await flush();                                   // the leaderboard follows in the background
  r = await call('top', { token: tok });
  assert.equal(r.status, 200); assert.equal(r.body.players[0].name, 'Ana_One'); assert.equal(r.body.players[0].trophies, 0, 'trophies are counted by the server, not taken from the game');
  // a page on another website may not use this server
  r = await call('login', { method: 'POST', body: { username: 'Ana_One', password: 'secret-a' }, headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  r = await call('login', { method: 'POST', body: { username: 'Ana_One', password: 'secret-a' }, headers: { Origin: ORIGIN } });
  assert.equal(r.status, 200);
  // unknown routes need a session first (as in the original server), then answer 404
  r = await call('nothing-here');
  assert.equal(r.status, 401);
  r = await call('nothing-here', { token: tok });
  assert.equal(r.status, 404);
  await flush();
});

test('relay: two players are paired, get a match, turns, commands, ticks, emotes, and a counted result', async () => {
  const { env } = mockD1();
  const call = caller(env);
  const B = d1Bucket(env.PLAYER_DB);
  const signup = async (name, ip) => {
    const r = await call('signup', { method: 'POST', body: { username: name, password: 'secret-pass' }, headers: { 'CF-Connecting-IP': ip } });
    assert.equal(r.status, 200);
    return { token: r.body.token, id: r.body.user.id, lo: loOf(r.body.user.id), name };
  };
  const A = await signup('Relay_A', '198.51.100.11'), C = await signup('Relay_B', '198.51.100.12');
  // the relay wants a signed-in account
  let r = await call('relay/open', { method: 'POST', body: {} });
  assert.equal(r.status, 401);
  r = await call('relay/poll', { method: 'POST', body: { sid: 'f'.repeat(48) } });
  assert.equal(r.status, 404);

  const open = async p => { const x = await call('relay/open', { method: 'POST', token: p.token, body: {} }); assert.equal(x.status, 200); return x.body.sid; };
  const send = async (sid, msg) => { const x = await call('relay/send', { method: 'POST', body: { sid, msg } }); assert.equal(x.status, 200); return x.body; };
  const poll = async (sid, cur = {}) => { const x = await call('relay/poll', { method: 'POST', body: Object.assign({ sid }, cur) }); assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };
  const sa = await open(A), sc = await open(C);
  await send(sa, { t: 'queue', player: { level: 2, deck: DECK } });
  await send(sc, { t: 'queue', player: { level: 2, deck: DECK } });
  // A polls: pairs with C (already waiting); the match arrives on the polls right after
  let pa = await poll(sa); assert.equal(pa.events.length, 0); assert.equal(pa.matched, true);
  pa = await poll(sa);
  const ma = pa.events.find(e => e.t === 'match');
  assert.ok(ma, 'the first player gets the match');
  assert.match(ma.id, /^fight-[0-9a-f]{32}\.[0-9a-f]{16}$/);
  assert.equal(ma.players.length, 2); assert.ok(ma.players.every(p => p.deck.length === 8));
  let pc = await poll(sc);
  const mc = pc.events.find(e => e.t === 'match');
  assert.ok(mc, 'the second player gets the same match'); assert.equal(ma.id, mc.id);
  assert.deepEqual([ma.side, mc.side].sort(), [0, 1]);
  assert.equal(ma.friendly, undefined);
  // the same match is never handed out twice
  const again = await poll(sa, { turnSeen: 0 });
  assert.equal(again.events.filter(e => e.t === 'match').length, 0);
  const sideA = ma.side, sideC = mc.side;
  const sidA = sideA === 0 ? 'A' : 'C';
  // no result before the end
  r = await call('relay/poll', { method: 'POST', body: { sid: sa, turnSeen: 0 } });
  assert.equal(r.status, 200);
  // ready: the turn clock starts once both games have loaded the battle
  await send(sa, { t: 'ready' }); await send(sc, { t: 'ready' });
  await nap(650);
  pa = await poll(sa, { turnSeen: 0, cmdSeen: 0 });
  const turns = pa.events.filter(e => e.t === 'turn');
  assert.ok(turns.length >= 1, 'turn ticks arrive'); assert.ok(turns[turns.length - 1].n >= 1);
  const seenTurn = turns[turns.length - 1].n;
  // a card command from A reaches both games, stamped with a turn, and only once
  const cmd = cardCmd(A.lo, 60);
  await send(sa, { t: 'cmd', b: cmd, n: 1 });
  pc = await poll(sc, { turnSeen: 99, cmdSeen: 0 });
  const mine = pc.events.find(e => e.t === 'turn' && e.cmds.length);
  assert.ok(mine, 'opponent receives the command'); assert.equal(mine.cmds[0].b, cmd); assert.equal(mine.cmds[0].n, 1); assert.equal(mine.cmds[0].s, 1);
  pc = await poll(sc, { turnSeen: 99, cmdSeen: 1 });
  assert.equal(pc.events.filter(e => e.t === 'turn' && e.cmds.length).length, 0, 'a command is delivered once');
  pa = await poll(sa, { turnSeen: 0, cmdSeen: 0 });
  assert.ok(pa.events.some(e => e.t === 'turn' && e.cmds.length && e.cmds[0].b === cmd), 'sender gets its own command back');
  // a command in another player's name is refused
  await send(sa, { t: 'cmd', b: cardCmd(C.lo, 80), n: 1 });
  pc = await poll(sc, { turnSeen: 99, cmdSeen: 1 });
  assert.equal(pc.events.filter(e => e.t === 'turn' && e.cmds.length).length, 0, 'foreign command refused');
  // battle tick and emote
  await send(sa, { t: 'tk', n: 300 });
  pc = await poll(sc, { turnSeen: 99, cmdSeen: 9, tkSeen: 0 });
  assert.ok(pc.events.some(e => e.t === 'tk' && e.n === 300), 'opponent tick is forwarded');
  const em = emote(A.lo);
  await send(sa, { t: 'evt', b: em });
  pc = await poll(sc, { turnSeen: 99, cmdSeen: 9, tkSeen: 300, evtSeen: 0, goneSeen: true });
  const ev = pc.events.find(e => e.t === 'evt'); assert.ok(ev && ev.b === em, 'emote reaches the opponent');
  pa = await poll(sa, { turnSeen: 99, cmdSeen: 9, tkSeen: 0, evtSeen: 0, goneSeen: true });
  assert.equal(pa.events.filter(e => e.t === 'evt').length, 0, 'own emote is not echoed');
  // the result waits until both games report the same crowns
  r = await call('result', { method: 'POST', token: A.token, body: { match: mc.id } });
  assert.equal(r.status, 202); assert.equal(r.body.wait, true);
  // both games report the same crowns: [side 0, side 1]
  const crowns = [2, 1];
  await send(sa, { t: 'end', crowns });
  r = await call('result', { method: 'POST', token: A.token, body: { match: mc.id } });
  assert.equal(r.status, 202, 'the other game is still playing');
  await send(sc, { t: 'end', crowns });
  const winner = sideA === 0 ? A : C, loser = sideA === 0 ? C : A;
  r = await call('result', { method: 'POST', token: winner.token, body: { match: mc.id } });
  assert.equal(r.status, 200); assert.equal(r.body.trophies, 30); assert.equal(r.body.wanted, true, 'the best battle so far is asked for as a replay');
  r = await call('result', { method: 'POST', token: loser.token, body: { match: mc.id } });
  assert.equal(r.status, 200); assert.equal(r.body.trophies, 0);
  // the battle is over: asking again counts nothing twice
  r = await call('result', { method: 'POST', token: winner.token, body: { match: mc.id } });
  assert.equal(r.status, 200); assert.equal(r.body.trophies, 30);
  r = await call('login', { method: 'POST', body: { username: 'Relay_A', password: 'secret-pass' } });
  assert.equal(r.status, 200);
  r = await call('me', { token: r.body.token });
  assert.equal(r.status, 200);
  // closing ends the connection; a poll after that is refused
  r = await call('relay/close', { method: 'POST', body: { sid: sa } });
  assert.equal(r.status, 200);
  r = await call('relay/poll', { method: 'POST', body: { sid: sa } });
  assert.equal(r.status, 404);
  await call('relay/close', { method: 'POST', body: { sid: sc } });
  await flush();
});

test('relay: clan friendly room, nojoin for a missing room, gone when the opponent leaves', async () => {
  const { env } = mockD1();
  const call = caller(env);
  const B = d1Bucket(env.PLAYER_DB);
  const signup = async (name, ip) => {
    const r = await call('signup', { method: 'POST', body: { username: name, password: 'secret-pass' }, headers: { 'CF-Connecting-IP': ip } });
    assert.equal(r.status, 200);
    return { token: r.body.token, id: r.body.user.id, lo: loOf(r.body.user.id), name };
  };
  const H = await signup('Host_One', '198.51.100.21'), J = await signup('Guest_One', '198.51.100.22');
  const open = async p => (await call('relay/open', { method: 'POST', token: p.token, body: {} })).body.sid;
  const send = async (sid, msg) => (await call('relay/send', { method: 'POST', body: { sid, msg } })).body;
  const poll = async (sid, cur = {}) => (await call('relay/poll', { method: 'POST', body: Object.assign({ sid }, cur) })).body;
  const sh = await open(H), sj = await open(J);
  const room = crypto.randomBytes(16).toString('hex');
  // joining a room nobody hosts is refused with nojoin
  let res = await send(sj, { t: 'join', room, player: { level: 1, deck: DECK } });
  assert.deepEqual(res.events, [{ t: 'nojoin' }]);
  // the host waits; the account API can see the room is open
  await send(sh, { t: 'host', room, tournament: true, player: { level: 1, deck: DECK } });
  let open1 = await (await relayService(env, 'https://relay/room/' + room, B)).json();
  assert.equal(open1.open, true);
  let ph = await poll(sh); assert.equal(ph.events.length, 0);
  // the guest joins: both get a friendly match, host is side 0
  res = await send(sj, { t: 'join', room, player: { level: 1, deck: DECK } });
  assert.equal(res.events, undefined);
  const findMatch = async sid => { for (let i = 0; i < 4; i++) { const e = (await poll(sid)).events.find(x => x.t === 'match'); if (e) return e; } return null; };
  const mj = await findMatch(sj);
  const mh = await findMatch(sh);
  assert.ok(mj && mh && mj.id === mh.id);
  assert.match(mj.id, /^room-[0-9a-f]{32}\.[0-9a-f]{16}$/);
  assert.equal(mh.side, 0); assert.equal(mj.side, 1); assert.equal(mh.friendly, true); assert.equal(mh.tournament, true);
  open1 = await (await relayService(env, 'https://relay/room/' + room, B)).json();
  assert.equal(open1.open, false, 'a room with a battle is not open any more');
  // the guest leaves: the host's next poll says gone, and the host's own report of the end counts
  await call('relay/close', { method: 'POST', body: { sid: sj } });
  ph = await poll(sh, { turnSeen: 0, cmdSeen: 0, goneSeen: false });
  assert.ok(ph.events.some(e => e.t === 'gone'), 'opponent leaving is reported');
  ph = await poll(sh, { turnSeen: 0, cmdSeen: 0, goneSeen: true });
  assert.equal(ph.events.filter(e => e.t === 'gone').length, 0, 'gone is reported once');
  await send(sh, { t: 'end', crowns: [1, 0] });
  let r = await call('result', { method: 'POST', token: H.token, body: { match: mh.id } });
  assert.equal(r.status, 200); assert.equal(r.body.trophies, null, 'friendly battles give no trophies'); assert.equal(r.body.wanted, true);
  await call('relay/close', { method: 'POST', body: { sid: sh } });
  await flush();
});

test('relay: an opponent that stops sending battle traffic is reported gone; one that never sent any is not', async () => {
  const { env } = mockD1();
  const call = caller(env);
  const signup = async (name, ip) => {
    const r = await call('signup', { method: 'POST', body: { username: name, password: 'secret-pass' }, headers: { 'CF-Connecting-IP': ip } });
    assert.equal(r.status, 200);
    return { token: r.body.token, id: r.body.user.id, lo: loOf(r.body.user.id), name };
  };
  const open = async p => (await call('relay/open', { method: 'POST', token: p.token, body: {} })).body.sid;
  const send = async (sid, msg) => { const r = await call('relay/send', { method: 'POST', body: { sid, msg } }); assert.equal(r.status, 200); return r.body; };
  const poll = async (sid, cur = {}) => { const r = await call('relay/poll', { method: 'POST', body: Object.assign({ sid }, cur) }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const findMatch = async sid => {
    for (let i = 0; i < 4; i++) { const e = (await poll(sid)).events.find(x => x.t === 'match'); if (e) return e; }
    throw new Error('no match');
  };
  const paired = async (a, b) => {
    const sa = await open(a), sb = await open(b);
    await send(sa, { t: 'queue', player: { level: 1, deck: DECK } }); await send(sb, { t: 'queue', player: { level: 1, deck: DECK } });
    const ma = await findMatch(sa); const mb = await findMatch(sb);
    assert.equal(ma.id, mb.id);
    await send(sa, { t: 'ready' }); await send(sb, { t: 'ready' });
    return { sa, sb, id: ma.id, sideA: ma.side };
  };
  const S1 = await signup('Silent_A', '198.51.100.31'), S2 = await signup('Silent_B', '198.51.100.32');
  const Q1 = await signup('Quiet_A', '198.51.100.33'), Q2 = await signup('Quiet_B', '198.51.100.34');
  // battle 1: one game sends a battle tick, then nothing more (its tab was closed)
  const first = await paired(S1, S2);
  await send(first.sa, { t: 'tk', n: 60 });
  const tk = await poll(first.sb, { turnSeen: 999, cmdSeen: 0, tkSeen: 0 });
  assert.ok(tk.events.some(e => e.t === 'tk' && e.n === 60));
  // battle 2: both games load the battle (ready) but never send battle traffic
  const second = await paired(Q1, Q2);
  await poll(second.sa, { turnSeen: 999 }); await poll(second.sb, { turnSeen: 999 });
  // battle 3: a game that sent a tick once and then only polls (the real game sends ticks only while its clock is
  // behind the opponent's, so a battle can run for minutes without any battle traffic)
  const R1 = await signup('Beat_A', '198.51.100.35'), R2 = await signup('Beat_B', '198.51.100.36');
  const third = await paired(R1, R2);
  await send(third.sa, { t: 'tk', n: 60 });
  await poll(third.sb, { turnSeen: 999, cmdSeen: 0, tkSeen: 0 });
  await nap(5400);
  await poll(third.sa, { turnSeen: 999 }); await poll(third.sb, { turnSeen: 999, cmdSeen: 0, tkSeen: 60 });
  await nap(5100);
  const after = await poll(first.sb, { turnSeen: 999, cmdSeen: 0, tkSeen: 60, goneSeen: false });
  assert.deepEqual(after.events.filter(e => e.t === 'gone'), [{ t: 'gone' }], 'a silent opponent is reported as gone');
  const again = await poll(first.sb, { turnSeen: 999, cmdSeen: 0, tkSeen: 60, goneSeen: true });
  assert.equal(again.events.filter(e => e.t === 'gone').length, 0, 'gone is reported once');
  const quiet = await poll(second.sb, { turnSeen: 999, cmdSeen: 0, tkSeen: 0, goneSeen: false });
  assert.equal(quiet.events.filter(e => e.t === 'gone').length, 0, 'a game that never sent battle traffic is not called gone');
  const keep = await poll(third.sb, { turnSeen: 0, cmdSeen: 0, tkSeen: 60, goneSeen: false });
  assert.equal(keep.events.filter(e => e.t === 'gone').length, 0, 'a polling opponent is not called gone');
  assert.ok(keep.events.some(e => e.t === 'turn'), 'and its turn clock keeps running');
  // the player left behind can still finish the battle, and that single report counts
  const crowns = first.sideA === 0 ? [0, 1] : [1, 0];      // the player still there wins
  await send(first.sb, { t: 'end', crowns });
  const r = await call('result', { method: 'POST', token: S2.token, body: { match: first.id } });
  assert.equal(r.status, 200); assert.equal(r.body.trophies, 30);
  await call('relay/close', { method: 'POST', body: { sid: first.sb } });
  await call('relay/close', { method: 'POST', body: { sid: second.sa } }); await call('relay/close', { method: 'POST', body: { sid: second.sb } });
  await call('relay/close', { method: 'POST', body: { sid: third.sa } }); await call('relay/close', { method: 'POST', body: { sid: third.sb } });
  await flush();
});

test('clash-royale port files: wrapper, card, guide, game build and split assets', () => {
  const root = new URL('..', import.meta.url);
  const read = p => fs.readFileSync(new URL(p, root));
  const text = p => read(p).toString('utf8');
  // wrapper frames the port on this site and so asks for cross-origin isolation
  const wrapper = text('games/ClashRoyale.html');
  assert.match(wrapper, /<iframe[^>]+src="\/ports\/clash-royale\/"/);
  assert.equal(needsGameIsolation('games/ClashRoyale.html', wrapper), true);
  // the game page is the ripped game, on the same origin, without the source site's injected scripts
  const page = text('ports/clash-royale/index.html');
  assert.match(page, /const endpoint = "";/);
  assert.ok(!/nostaliga|cloud-hooks|__nfAudioHook/i.test(page));
  // the game client talks to the HTTP relay, not a WebSocket
  const worker = text('ports/clash-royale/game_worker.js');
  assert.ok(!/new WebSocket\(/.test(worker));
  assert.match(worker, /new RelaySocket\(url, \['crtoken\.' \+ acc\.token\]\)/);
  assert.match(worker, /class RelaySocket/);
  // library card, guide note and added date
  const library = text('games.html');
  assert.match(library, /<a href="games\/ClashRoyale\.html" class="game-card">\s*<div class="img-wrapper">\s*<img loading="eager" decoding="async" src="\/assets\/game-thumbnails\/clash-royale\.jpg" alt="Clash Royale">\s*<\/div>\s*<div class="game-title">Clash Royale<\/div>\s*<\/a>/);
  const guides = text('vercel/game-guides.mjs');
  assert.match(guides, /'ClashRoyale': \['Strategy', /);
  const added = JSON.parse(text('vercel/game-added.json'));
  assert.ok(added['games/ClashRoyale.html']);
  assert.ok(read('assets/game-thumbnails/clash-royale.jpg').length > 2000);
  // game files: wasm and image are under the 25 MiB Pages limit as they are; assets.data is in parts
  const LIMIT = 25 * 1024 * 1024;
  for (const f of ['game.wasm', 'image.bin', 'game.js', 'game_worker.js', 'java_world.js', 'assets_store.js', 'boot.js', 'audio_worklet.js', 'icon.png', 'assets_index.txt', 'index.html', 'assets.data.parts.txt']) {
    const size = read('ports/clash-royale/' + f).length;
    assert.ok(size > 0 && size <= LIMIT, f + ' within the file limit');
  }
  assert.ok(!fs.existsSync(new URL('ports/clash-royale/assets.data', root)));
  assert.ok(!fs.existsSync(new URL('ports/clash-royale/game.wasm.gz', root)));
  const manifest = JSON.parse(text('ports/clash-royale/assets.data.parts.txt'));
  let total = 0;
  for (const part of manifest.parts) {
    assert.match(part.name, /^parts\/assets\.data\.part\d+$/);
    const size = read('ports/clash-royale/' + part.name).length;
    assert.equal(size, part.size, part.name + ' size matches the manifest');
    assert.ok(size <= LIMIT, part.name + ' within the file limit');
    total += size;
  }
  assert.equal(total, manifest.size); assert.equal(manifest.size, 84157065);
  // the parts joined equal the original assets.data
  const index = JSON.parse(text('ports/clash-royale/assets_index.txt'));
  assert.equal(index.size, 84157065);
  // the live site forwards /ports/*.{json,xml,meta,wgsl,bundle} to its game-files host, which does not carry root ports
  const forwarded = /\.(?:json|xml|meta|wgsl|bundle)$/i;
  const dir = new URL('../ports/clash-royale/', import.meta.url);
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(new URL(e.name + '/', d)) : [e.name]);
  const names = walk(dir);
  assert.ok(names.includes('assets_index.txt') && names.includes('assets.data.parts.txt'));
  assert.deepEqual(names.filter(n => forwarded.test(n)), [], 'no port file may use an extension the site forwards to the game-files host');
  assert.match(text('ports/clash-royale/assets_store.js'), /fetch\('assets_index\.txt'/);
  assert.match(text('ports/clash-royale/assets_store.js'), /fetch\('assets\.data\.parts\.txt'/);
});

test('assets_store.js: assets.data is fetched as parts, joined and read through the index', async () => {
  const src = fs.readFileSync(new URL('../ports/clash-royale/assets_store.js', import.meta.url), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(new URL('../ports/clash-royale/assets.data.parts.txt', import.meta.url), 'utf8'));
  assert.equal(manifest.parts.length, 5);
  // a tiny stand-in for the same layout: three parts, a manifest and a file index
  const content = 'hello world! (split in three parts)';
  const parts = [content.slice(0, 10), content.slice(10, 20), content.slice(20)];
  const smallManifest = { size: content.length, version: 'test-1', gz: false, parts: parts.map((p, i) => ({ name: 'parts/assets.data.part' + i, size: p.length })) };
  const index = { size: content.length, files: [['a.txt', 0, 5], ['dir/b.txt', 6, 5], ['dir/c.txt', 12, content.length - 12]] };
  const cached = new Map();
  const cache = {
    async keys() { return [...cached.keys()].map(url => ({ url })); },
    async match(key) { const r = cached.get(typeof key === 'string' ? key : key.url); return r ? r.clone() : undefined; },
    async put(key, response) { cached.set(typeof key === 'string' ? key : key.url, response); },
    async delete(key) { cached.delete(typeof key === 'string' ? key : key.url); },
  };
  const fetched = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url, 'https://dilldope.example/ports/clash-royale/');
    fetched.push((opts.method || 'GET') + ' ' + u.pathname + u.search);
    if (u.pathname.endsWith('/assets_index.txt')) return new Response(JSON.stringify(index));
    if (u.pathname.endsWith('/assets.data.parts.txt')) return new Response(JSON.stringify(smallManifest));
    if (u.pathname.includes('/parts/assets.data.part')) { const i = +u.pathname.slice(-1); return new Response(parts[i]); }
    return new Response('missing', { status: 404 });
  };
  const window = {};
  const sandbox = { window, location: { href: 'https://dilldope.example/ports/clash-royale/index.html' }, fetch: fetchImpl, caches: { open: async () => cache }, URL, Blob, Response, TransformStream, console, setTimeout, TextEncoder, Uint8Array };
  vm.runInNewContext(src, sandbox, { filename: 'assets_store.js' });
  const opened = await window.AssetStore.openAssets(() => {});
  assert.equal(opened.index.files.length, 3);
  assert.equal(opened.mode, 'cache storage');
  const nodes = {};
  const FS = {
    mkdirTree() {},
    createFile(dir, name) { const n = { dir, name }; nodes[dir + '/' + name] = n; return n; },
  };
  opened.mount(FS);
  const strip = b => new TextDecoder().decode(b);
  assert.equal(strip(nodes['/assets/a.txt'].contents), 'hello');
  assert.equal(strip(nodes['/assets/dir/b.txt'].contents), 'world');
  assert.equal(strip(nodes['/assets/dir/c.txt'].contents), content.slice(12));
  // every part was downloaded once, from the port's own directory, and the joined blob was kept in Cache Storage
  for (let i = 0; i < 3; i++) assert.ok(fetched.includes('GET /ports/clash-royale/parts/assets.data.part' + i), 'part ' + i + ' fetched');
  assert.equal([...cached.keys()].filter(k => k.includes('assets.data?stored=')).length, 1);
  // a second open reuses the cached blob and downloads nothing
  const before = fetched.length;
  const again = await window.AssetStore.openAssets(() => {});
  const nodes2 = {};
  again.mount({ mkdirTree() {}, createFile(dir, name) { const n = { dir, name }; nodes2[dir + '/' + name] = n; return n; } });
  assert.equal(strip(nodes2['/assets/dir/c.txt'].contents), content.slice(12));
  assert.ok(fetched.slice(before).every(f => !/parts\/assets\.data\.part\d/.test(f) && !/GET \/ports\/clash-royale\/assets\.data(\?|$)/.test(f)), 'second visit uses Cache Storage');
});
