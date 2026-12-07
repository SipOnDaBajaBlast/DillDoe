import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {localizeThumbnails, externalCardImages} from './lib/localize-thumbnails.mjs';

const card = (file, src) => `<a href="games/${file}" class="game-card"><div class="img-wrapper"><img loading="lazy" src="${src}" alt=""></div><div class="game-title">${file}</div></a>`;

test('external card thumbnails are stored on the site and failures keep their link', async () => {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'thumbs-'));
    const good = 'https://img.example/a.jpg?w=1&amp;h=2', missing = 'https://img.example/gone.png', page = 'https://img.example/page';
    await fs.writeFile(path.join(output, 'games.html'), [card('A.html', good), card('B.html', missing), card('C.html', page), card('D.html', '/assets/game-thumbnails/d.webp')].join('\n'));
    assert.deepEqual(externalCardImages(await fs.readFile(path.join(output, 'games.html'), 'utf8')), [good, missing, page]);
    const asked = [];
    const fetchImpl = async url => {
        asked.push(url);
        if (url.endsWith('gone.png')) return new Response('no', {status: 404});
        if (url.endsWith('/page')) return new Response('<html>', {headers: {'content-type': 'text/html'}});
        return new Response(new Uint8Array([1, 2, 3]), {headers: {'content-type': 'image/jpeg'}});
    };
    const result = await localizeThumbnails(output, {fetchImpl, log: () => {}});
    assert.equal(result.saved, 1);
    assert.equal(result.failed.length, 2);
    assert.ok(asked.includes('https://img.example/a.jpg?w=1&h=2'), 'entities are decoded before downloading');
    const html = await fs.readFile(path.join(output, 'games.html'), 'utf8');
    const local = html.match(/src="(\/assets\/game-thumbnails\/remote\/[0-9a-f]{16}\.jpg)"/)[1];
    assert.deepEqual([...await fs.readFile(path.join(output, local))], [1, 2, 3]);
    assert.ok(html.includes(`src="${missing}"`) && html.includes(`src="${page}"`), 'failed downloads keep the original link');
    assert.ok(html.includes('src="/assets/game-thumbnails/d.webp"'), 'local thumbnails are untouched');
});
