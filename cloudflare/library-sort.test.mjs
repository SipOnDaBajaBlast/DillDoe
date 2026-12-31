import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');

test('every library game card has an added date so Newest and Oldest can place it', () => {
  const html = read('games.html');
  const added = JSON.parse(read('vercel/game-added.json'));
  const cards = [...html.matchAll(/<a href="(games\/[^"?#]+\.html)" class="game-card"([^>]*)>/g)];
  assert.ok(cards.length > 100);
  for (const [, file, attrs] of cards) {
    if (/data-not-game/.test(attrs)) continue;
    assert.ok(added[file], file + ' is missing from vercel/game-added.json');
    assert.ok(!Number.isNaN(Date.parse(added[file])), file + ' has an invalid added date');
  }
});

function makeElement(tag, attrs = {}, className = '') {
  return {
    tagName: tag.toUpperCase(),
    attributes: { ...attrs },
    children: [],
    parentNode: null,
    style: {},
    textContent: '',
    value: '',
    hidden: false,
    className,
    listeners: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; },
    appendChild(child) {
      if (child.isFragment) {
        for (const node of child.children.slice()) this.appendChild(node);
        child.children.length = 0;
        return child;
      }
      if (child.parentNode) child.parentNode.children.splice(child.parentNode.children.indexOf(child), 1);
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    querySelectorAll(selector) {
      const found = [];
      const matches = node => selector.startsWith('.') ? node.className.split(/\s+/).includes(selector.slice(1)) : node.tagName.toLowerCase() === selector;
      const walk = node => { for (const child of node.children) { if (matches(child)) found.push(child); walk(child); } };
      walk(this);
      return found;
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); },
    classList: { add() {}, toggle() {} },
    focus() {},
  };
}

function runLibrary(cards, popular) {
  const grid = makeElement('div', { id: 'gamesGrid' }, 'games-grid');
  const sortSelect = makeElement('select', { id: 'sortSelect' });
  sortSelect.value = 'popular';
  for (const { title, added, notGame, slug } of cards) {
    const attrs = notGame ? { 'data-not-game': 'true' } : { 'data-category': 'Action', ...(added ? { 'data-added': added } : {}), ...(slug ? { href: 'games/' + slug + '.html' } : {}) };
    const card = makeElement('a', attrs, 'game-card');
    const titleNode = makeElement('div', {}, 'game-title');
    titleNode.textContent = title;
    card.appendChild(titleNode);
    grid.appendChild(card);
  }
  const document = {
    title: '',
    getElementById(id) { return id === 'gamesGrid' ? grid : id === 'sortSelect' ? sortSelect : null; },
    querySelectorAll() { return []; },
    createElement(tag) { return makeElement(tag); },
    createDocumentFragment() {
      return { isFragment: true, children: [], appendChild(child) { this.children.push(child); return child; } };
    },
  };
  const sandbox = {
    document,
    window: { matchMedia: () => ({ matches: false }), location: { search: '' } },
    localStorage: { getItem: () => null, setItem() {} },
    fetch: () => Promise.resolve(popular ? { ok: true, json: () => Promise.resolve({ games: popular }) } : { ok: false }),
    URLSearchParams,
    console,
  };
  vm.runInNewContext(read('assets/library.js'), sandbox);
  const order = mode => {
    sortSelect.value = mode;
    for (const listener of sortSelect.listeners.change) listener();
    return grid.children.map(card => card.querySelector('.game-title').textContent);
  };
  return { order };
}

test('cards without an added date sort after dated cards in Newest and Oldest', () => {
  const { order } = runLibrary([
    { title: 'Request', notGame: true },
    { title: 'Undated' },
    { title: 'Older', added: '2026-12-13T08:25:52+00:00' },
    { title: 'Newest', added: '2026-12-29T01:30:00-08:00' },
    { title: 'Middle', added: '2026-12-25T07:38:40+00:00' },
  ]);
  assert.deepEqual(order('newest'), ['Request', 'Newest', 'Middle', 'Older', 'Undated']);
  assert.deepEqual(order('oldest'), ['Request', 'Older', 'Middle', 'Newest', 'Undated']);
});

test('Most popular pins Project Sekai first and puts Clash Royale, Minecraft Rust and Pixel Gun 3D at the start of the second row', async () => {
  const { order } = runLibrary([
    { title: 'Request', notGame: true },
    { title: 'Other One', slug: 'OtherOne' },
    { title: 'Pixel Gun 3D', slug: 'PixelGun3D' },
    { title: 'Project Sekai', slug: 'ProjectSekai' },
    { title: 'Clash Royale', slug: 'ClashRoyale' },
    { title: 'Top A', slug: 'TopA' },
    { title: 'Minecraft Rust Edition', slug: 'MinecraftRust' },
    { title: 'Top B', slug: 'TopB' },
    { title: 'Low One', slug: 'LowOne' },
  ], {
    TopA: { players: 50, seconds: 100 },
    TopB: { players: 40, seconds: 100 },
    OtherOne: { players: 30, seconds: 100 },
    ClashRoyale: { players: 6, seconds: 9000 },
    MinecraftRust: { players: 1, seconds: 100 },
    PixelGun3D: { players: 24, seconds: 21000 },
    ProjectSekai: { players: 4, seconds: 20 },
    LowOne: { players: 2, seconds: 10 },
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  // One column each on a four-column desktop grid: Request, Project Sekai, Top A, Top B | Clash Royale, Minecraft Rust, Pixel Gun 3D, Other One.
  assert.deepEqual(order('popular'), ['Request', 'Project Sekai', 'Top A', 'Top B', 'Clash Royale', 'Minecraft Rust Edition', 'Pixel Gun 3D', 'Other One', 'Low One']);
});
