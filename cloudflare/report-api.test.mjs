import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { playerRegistry } from './lib/player-registry.mjs';

function mockD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE players (player_id TEXT PRIMARY KEY, username TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, banned_at INTEGER);
    CREATE TABLE admin_sessions (session_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE admin_login_attempts (address_hash TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_started INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0);
  `);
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
  return { db, env: { PLAYER_DB: { prepare: sql => new Statement(sql) }, PLAYER_ADMIN_PASSWORD: 'test-password' } };
}

test('game reports validate input, sanitize text, rate limit by IP and appear in the admin list', async () => {
  const { db, env } = mockD1();
  const origin = 'https://dilldoe-games.pages.dev';
  async function call(path, { method = 'GET', body, headers = {}, ip = '198.51.100.1' } = {}) {
    const requestHeaders = { ...headers };
    if (ip) requestHeaders['CF-Connecting-IP'] = ip;
    let payload;
    if (body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      if (!requestHeaders['Content-Type']) requestHeaders['Content-Type'] = 'application/json';
    }
    const response = await playerRegistry(new Request(origin + path, { method, headers: requestHeaders, body: payload }), env);
    let json = null;
    try { json = await response.json(); } catch { /* not JSON */ }
    return { status: response.status, body: json, allow: response.headers.get('Allow') };
  }
  const same = { Origin: origin };
  let result;

  result = await call('/api/player/report');
  assert.equal(result.status, 405);
  assert.equal(result.allow, 'POST');
  result = await call('/api/player/report', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: { game: 'Cuphead', problem: 'not-loading' } });
  assert.equal(result.status, 403);
  result = await call('/api/player/report', { method: 'POST', headers: same, body: { game: '../Bad', problem: 'not-loading' } });
  assert.equal(result.status, 400);
  result = await call('/api/player/report', { method: 'POST', headers: same, body: { game: 'Cuphead', problem: 'hacked' } });
  assert.equal(result.status, 400);
  result = await call('/api/player/report', { method: 'POST', headers: same, body: { game: 'Cuphead', problem: 'other', details: 42 } });
  assert.equal(result.status, 400);
  result = await call('/api/player/report', { method: 'POST', headers: same, body: '{not json' });
  assert.equal(result.status, 400);
  result = await call('/api/player/report', { method: 'POST', headers: { ...same, 'Content-Type': 'text/plain' }, body: JSON.stringify({ game: 'Cuphead', problem: 'other' }) });
  assert.equal(result.status, 400);

  const playerId = '11111111-1111-4111-8111-111111111111';
  result = await call('/api/player/report', {
    method: 'POST',
    ip: '203.0.113.1',
    headers: { ...same, Cookie: `__Host-dd_player=${playerId}` },
    body: { game: 'Cuphead', title: '  Cuphead\u0000  Test  ', problem: 'not-loading', details: '  It \n does not\tload  ' },
  });
  assert.equal(result.status, 201);
  assert.deepEqual(result.body, { ok: true });
  let rows = db.prepare('SELECT * FROM game_reports ORDER BY id').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].game, 'Cuphead');
  assert.equal(rows[0].game_title, 'Cuphead Test');
  assert.equal(rows[0].problem, 'not-loading');
  assert.equal(rows[0].details, 'It does not load');
  assert.equal(rows[0].player_id, playerId);
  const expectedHash = crypto.createHash('sha256').update('203.0.113.1').digest('hex');
  assert.equal(rows[0].ip_hash, expectedHash);
  assert.notEqual(rows[0].ip_hash, '203.0.113.1');

  result = await call('/api/player/report', {
    method: 'POST', ip: '203.0.113.2',
    headers: { ...same, Cookie: '__Host-dd_player=not-a-uuid' },
    body: { game: 'AODDefense', title: 'T'.repeat(120), problem: 'controls', details: 'D'.repeat(400) },
  });
  assert.equal(result.status, 201);
  rows = db.prepare('SELECT * FROM game_reports ORDER BY id').all();
  assert.equal(rows[1].player_id, null);
  assert.match(rows[1].game_title, /^T{80}$/);
  assert.match(rows[1].details, /^D{300}$/);

  result = await call('/api/player/report', { method: 'POST', ip: '203.0.113.3', headers: same, body: { game: 'Cuphead', problem: 'other', details: '   \n\t  ' } });
  assert.equal(result.status, 201);
  assert.equal(db.prepare('SELECT details FROM game_reports ORDER BY id DESC LIMIT 1').get().details, null);

  for (let i = 0; i < 8; i++) {
    result = await call('/api/player/report', { method: 'POST', ip: '203.0.113.9', headers: same, body: { game: 'Cuphead', problem: 'stuck-loading' } });
    assert.equal(result.status, 201, 'report ' + (i + 1) + ' from the same IP');
  }
  result = await call('/api/player/report', { method: 'POST', ip: '203.0.113.9', headers: same, body: { game: 'Cuphead', problem: 'stuck-loading' } });
  assert.equal(result.status, 429);
  assert.match(result.body.error, /Too many reports/);
  result = await call('/api/player/report', { method: 'POST', ip: '203.0.113.10', headers: same, body: { game: 'Cuphead', problem: 'stuck-loading' } });
  assert.equal(result.status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM game_reports').get().count, 12);

  result = await call('/api/admin/reports');
  assert.equal(result.status, 401);
  const token = 'a'.repeat(48);
  const sessionHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('INSERT INTO admin_sessions (session_hash, created_at, expires_at) VALUES (?, ?, ?)').run(sessionHash, Date.now(), Date.now() + 3600_000);
  result = await call('/api/admin/reports?limit=2', { headers: { Cookie: `__Host-dd_player_admin=${token}` } });
  assert.equal(result.status, 200);
  assert.equal(result.body.reports.length, 2);
  assert.ok(result.body.reports[0].id > result.body.reports[1].id, 'newest report comes first');
  for (const report of result.body.reports) {
    assert.deepEqual(Object.keys(report).sort(), ['created_at', 'details', 'game', 'game_title', 'id', 'player_id', 'problem']);
    assert.equal('ip_hash' in report, false);
  }
  result = await call('/api/admin/reports?limit=999', { headers: { Cookie: `__Host-dd_player_admin=${token}` } });
  assert.equal(result.status, 200);
  assert.equal(result.body.reports.length, 12);
});
