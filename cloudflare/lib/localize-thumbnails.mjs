import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Library cards whose artwork lives on other sites break on game pages that are cross-origin isolated (the
// browser refuses an image another site has not opted in) and whenever that site moves or blocks hotlinking.
// The build downloads each one into the site, so every page shows the same artwork from this origin. A card
// whose image cannot be downloaded keeps its original link, and the build log names it.
const TYPES = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif'};
const MAX_BYTES = 5 * 1024 * 1024;
const decode = text => text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

export function externalCardImages(html) {
    const found = new Set();
    for (const card of html.matchAll(/<a href="games\/[^"]+" class="game-card">([\s\S]*?)<\/a>/g)) {
        const src = card[1].match(/<img\b[^>]*\bsrc="(https?:\/\/[^"]+)"/)?.[1];
        if (src) found.add(src);
    }
    return [...found];
}

export async function localizeThumbnails(output, {fetchImpl = fetch, log = console.log, timeoutMs = 20000} = {}) {
    const libraryPath = path.join(output, 'games.html');
    let html = await fs.readFile(libraryPath, 'utf8');
    const sources = externalCardImages(html);
    const folder = path.join(output, 'assets', 'game-thumbnails', 'remote');
    await fs.mkdir(folder, {recursive: true});
    const failed = [];
    let saved = 0;
    const queue = [...sources];
    async function worker() {
        for (let raw = queue.shift(); raw; raw = queue.shift()) {
            const url = decode(raw);
            try {
                const response = await fetchImpl(url, {redirect: 'follow', signal: AbortSignal.timeout(timeoutMs)});
                if (!response.ok) throw new Error('HTTP ' + response.status);
                const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
                const extension = TYPES[type];
                if (!extension) throw new Error('not an image (' + (type || 'no type') + ')');
                const bytes = Buffer.from(await response.arrayBuffer());
                if (!bytes.length || bytes.length > MAX_BYTES) throw new Error(bytes.length + ' bytes');
                const name = createHash('sha1').update(url).digest('hex').slice(0, 16) + extension;
                await fs.writeFile(path.join(folder, name), bytes);
                html = html.split(`src="${raw}"`).join(`src="/assets/game-thumbnails/remote/${name}"`);
                saved++;
            } catch (error) {
                failed.push(url + ' (' + (error instanceof Error ? error.message : String(error)) + ')');
            }
        }
    }
    await Promise.all(Array.from({length: 6}, worker));
    await fs.writeFile(libraryPath, html);
    log(`Stored ${saved} of ${sources.length} external game thumbnails on the site.`);
    if (failed.length) log('Kept the original link for thumbnails that could not be downloaded:\n  ' + failed.join('\n  '));
    return {saved, failed};
}
