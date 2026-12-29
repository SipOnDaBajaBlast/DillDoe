import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const code = fs.readFileSync(new URL('assets/popunder.js', root), 'utf8');
const POPUNDER_SRC = 'https://abscloud.org/1/8560187bfc45e8e02543e71f9fb28155';
const MINUTE = 60 * 1000;

function storage(initial = {}, blocked = false) {
  const data = { ...initial };
  return {
    data,
    getItem(key) {
      if (blocked) throw new Error('storage blocked');
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      if (blocked) throw new Error('storage blocked');
      data[key] = String(value);
    },
  };
}

function run({ path = '/', frame = false, webdriver = false, connection = null, local = storage(), session = storage() } = {}) {
  const appended = [];
  const listeners = [];
  const head = { appendChild(element) { appended.push(element); } };
  const document = {
    head,
    documentElement: head,
    addEventListener(type, listener) { listeners.push({ type, listener }); },
    removeEventListener(type, listener) {
      const index = listeners.findIndex(entry => entry.type === type && entry.listener === listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    createElement(tagName) {
      return { tagName, attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
    },
  };
  const window = { document };
  window.self = window;
  window.top = frame ? { document: {} } : window;
  vm.runInNewContext(code, {
    window,
    document,
    location: { pathname: path },
    navigator: { webdriver, connection },
    localStorage: local,
    sessionStorage: session,
    console,
  }, { filename: 'popunder.js' });
  return {
    appended,
    listeners,
    local,
    session,
    click() { for (const entry of listeners.slice()) entry.listener({ type: 'click' }); },
  };
}

test('popunder loads only on the home page and the game library', () => {
  for (const page of ['/', '/index.html', '/games', '/games.html']) {
    const visit = run({ path: page });
    visit.click();
    assert.equal(visit.appended.length, 0, page + ' must wait for the second click');
    visit.click();
    assert.equal(visit.appended.length, 1, page + ' should load the popunder after the second click');
    assert.equal(visit.appended[0].src, POPUNDER_SRC);
  }
  for (const page of ['/Tools', '/Tools.html', '/privacy', '/games/FNAF.html', '/ports/tabs/index.html', '/index.htm', '/games/']) {
    const visit = run({ path: page });
    visit.click();
    visit.click();
    visit.click();
    assert.equal(visit.appended.length, 0, page + ' must not load the popunder');
    assert.equal(visit.listeners.length, 0, page + ' must not listen for clicks');
  }
});

test('popunder script tag and build injection stay on home and library only', () => {
  const htmlFiles = fs.readdirSync(root).filter(name => name.endsWith('.html'));
  const tagged = htmlFiles.filter(name => fs.readFileSync(new URL(name, root), 'utf8').includes('/assets/popunder.js'));
  assert.deepEqual(tagged.sort(), ['games.html', 'index.html']);
  for (const name of ['index.html', 'games.html']) {
    assert.ok(fs.readFileSync(new URL(name, root), 'utf8').includes('/assets/popunder.js?v=2'));
  }
  const gamePages = fs.readFileSync(new URL('vercel/game-pages.mjs', root), 'utf8');
  assert.ok(!gamePages.includes('popunder'), 'generated guide and play pages must not load the popunder');
  const build = fs.readFileSync(new URL('cloudflare/build.mjs', root), 'utf8');
  const calls = build.split('\n').filter(line => line.includes('text=addPopunder(text)'));
  assert.equal(calls.length, 1);
  assert.match(calls[0], /if\(file==='index\.html'\|\|file==='games\.html'\)/);
});

test('popunder waits for two clicks on the site before loading Adsterra', () => {
  const local = storage();
  const visit = run({ path: '/', local });
  assert.equal(visit.appended.length, 0);
  visit.click();
  assert.equal(visit.appended.length, 0, 'the first click must not load the popunder');
  visit.click();
  assert.equal(visit.appended.length, 1, 'the second click loads the popunder script for later clicks');
  assert.equal(visit.appended[0].src, POPUNDER_SRC);
  assert.equal(visit.appended[0].async, true);
  assert.equal(visit.appended[0].attrs['data-cfasync'], 'false');
  assert.equal(visit.session.data['dilldoe-popunder-clicks'], '2');
  assert.ok(Number(visit.local.data['dilldoe-popunder-at']) > 0);
  visit.click();
  assert.equal(visit.appended.length, 1, 'the script must load only once per page');
});

test('popunder click count carries from one page to the next in the same tab', () => {
  const local = storage();
  const session = storage();
  const home = run({ path: '/', local, session });
  home.click();
  assert.equal(home.appended.length, 0);
  assert.equal(session.data['dilldoe-popunder-clicks'], '1');
  const library = run({ path: '/games', local, session });
  assert.equal(library.appended.length, 0, 'one click on the home page is not enough');
  library.click();
  assert.equal(library.appended.length, 1, 'the second click on the site loads the popunder');
  const later = run({
    path: '/',
    local: storage({ 'dilldoe-popunder-at': String(Date.now() - 12 * MINUTE) }),
    session: storage({ 'dilldoe-popunder-clicks': '2' }),
  });
  assert.equal(later.appended.length, 1, 'a visitor who already clicked twice gets the script on the next visit');
});

test('popunder keeps the 11 minute gap and skips frames, bots, slow connections and blocked storage', () => {
  assert.ok(code.includes('11 * 60 * 1000'));
  const recent = run({ local: storage({ 'dilldoe-popunder-at': String(Date.now() - 10 * MINUTE) }) });
  recent.click();
  recent.click();
  assert.equal(recent.appended.length, 0, 'a load 10 minutes ago is still inside the 11 minute gap');
  const expired = run({ local: storage({ 'dilldoe-popunder-at': String(Date.now() - 12 * MINUTE) }) });
  expired.click();
  expired.click();
  assert.equal(expired.appended.length, 1, 'a load 12 minutes ago no longer blocks the popunder');
  const blocked = run({ local: storage({}, true), session: storage({}, true) });
  blocked.click();
  blocked.click();
  assert.equal(blocked.appended.length, 0, 'blocked storage must skip the ad, not fire on every page');
  const noSession = run({ session: storage({}, true) });
  noSession.click();
  assert.equal(noSession.appended.length, 0);
  noSession.click();
  assert.equal(noSession.appended.length, 1, 'blocked session storage keeps the click count in memory');
  const frame = run({ frame: true });
  frame.click();
  frame.click();
  assert.equal(frame.appended.length, 0, 'the popunder must never run inside a frame');
  const bot = run({ webdriver: true });
  bot.click();
  bot.click();
  assert.equal(bot.appended.length, 0, 'automated browsers must skip the popunder');
  const saveData = run({ connection: { saveData: true } });
  saveData.click();
  saveData.click();
  assert.equal(saveData.appended.length, 0, 'save-data connections must skip the popunder');
  const twoG = run({ connection: { effectiveType: 'slow-2g' } });
  twoG.click();
  twoG.click();
  assert.equal(twoG.appended.length, 0, '2G connections must skip the popunder');
  const fast = run({ connection: { effectiveType: '4g' } });
  fast.click();
  fast.click();
  assert.equal(fast.appended.length, 1, 'a normal connection still gets the popunder');
});
