import test from 'node:test';
import assert from 'node:assert/strict';
import {migrationRouter} from './lib/migration-router.mjs';

// Offline checks only: a ranged GET is forwarded to the port's GitHub release.
test('Mario Kart Wii game data route refuses unranged and unknown downloads', async () => {
    const whole = await migrationRouter(new Request('https://site.example/ports/mkw/gamedata/game-data-core.tar'), {});
    assert.equal(whole.status, 416, 'a download without a range is refused');
    assert.equal(whole.headers.get('Content-Range'), 'bytes */856590848');
    const other = await migrationRouter(new Request('https://site.example/ports/mkw/gamedata/other.tar', {headers: {Range: 'bytes=0-1'}}), {});
    assert.equal(other.status, 404);
    const head = await migrationRouter(new Request('https://site.example/ports/mkw/gamedata/game-data-video.tar', {method: 'HEAD'}), {});
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('Content-Length'), '1828199936');
    const post = await migrationRouter(new Request('https://site.example/ports/mkw/gamedata/game-data-core.tar', {method: 'POST'}), {});
    assert.equal(post.status, 405);
});
