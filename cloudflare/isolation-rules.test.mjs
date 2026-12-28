import test from 'node:test';
import assert from 'node:assert/strict';
import {isolationRules} from './lib/static-plan.mjs';

const matches = (rule, path) => path.startsWith(decodeURI(rule).slice(0, -1));

test('isolation rules cover every isolated page and nothing that must stay un-isolated', () => {
    const isolated = ['games/MarioKart64.html', 'games/MarioKartWii.html', 'games/BitLife.html', 'games/wasm-gc 1.20.html', 'blox/index.html'];
    const published = ['MarioKart64.html', 'MarioKart64-play.html', 'MarioKartWii.html', 'MarioKartWii-play.html', 'Mario.html',
        'BitLife.html', 'BitLife-play.html', 'Bowmasters.html', 'wasm-gc 1.20.html', 'webfishing.html', 'fortnite'];
    const rules = isolationRules(isolated, published);
    for (const page of ['MarioKart64', 'MarioKart64-play.html', 'MarioKartWii.html', 'BitLife-play', 'wasm-gc 1.20.html'])
        assert.ok(rules.some(rule => matches(rule, '/games/' + page)), page + ' is isolated');
    for (const page of ['Mario.html', 'Bowmasters.html', 'webfishing.html', 'fortnite/index.html'])
        assert.ok(!rules.some(rule => matches(rule, '/games/' + page)), page + ' stays un-isolated');
    assert.ok(rules.includes('/blox/index*'), 'pages outside games/ keep their own rule');
    assert.ok(rules.includes('/games/MarioK*'), 'the two Mario Kart pages share one rule');
    assert.ok(rules.includes('/games/wasm-gc%201.20*') || rules.some(rule => rule.startsWith('/games/w') && !matches(rule, '/games/webfishing.html')));
});

test('isolation rules fall back to exact page routes when a sibling asset blocks a shared prefix', () => {
    const isolated = ['games/master-quest.html', 'games/nyan-cat.html'];
    const published = ['master-quest.html', 'master-quest-play.html', 'master-quest.svg',
        'nyan-cat.html', 'nyan-cat-play.html', 'nyan-cat.svg', 'nyan-cat-lost-in-space.swf', 'Other.html'];
    const rules = isolationRules(isolated, published);
    const exact = (path) => rules.some(rule => !rule.endsWith('*') && decodeURI(rule) === path);
    for (const path of ['/games/master-quest', '/games/master-quest.html', '/games/master-quest-play', '/games/master-quest-play.html',
        '/games/nyan-cat', '/games/nyan-cat-play', '/games/nyan-cat-play.html']) assert.ok(exact(path), path + ' is isolated');
    assert.ok(!exact('/games/master-quest.svg'));
    assert.ok(!rules.some(rule => rule.endsWith('*') && matches(rule, '/games/master-quest.svg')));
    assert.ok(!rules.some(rule => matches(rule, '/games/Other.html')), 'unrelated pages stay un-isolated');
    assert.ok(rules.length <= 8, 'only the uncovered pages get extra rules');
});
