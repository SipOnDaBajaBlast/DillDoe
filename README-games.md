# How the game cards and game pages work

DillDoe has no database and no client-side rendering. The library is a hand-written HTML file, each game has a hand-written wrapper page, and a build step in `cloudflare/` rewrites both and publishes their files across three Cloudflare Pages projects.

Three pieces do all the work:

| Piece | File | Job |
| --- | --- | --- |
| The library | `games.html` | One hand-written card per game |
| The build | `cloudflare/build.mjs` | Copies the site, rewrites links and hosts, generates guide pages, splits game files across origins |
| The guide generator | `vercel/game-pages.mjs` | Turns every card into `/game/<Slug>.html` and rewrites the card to point at it |

## 1. A game card

Every card in `games.html` is one anchor. The smallest complete example:

```html
<a href="games/SuperMarioGalaxy.html" class="game-card">
    <div class="img-wrapper">
        <img loading="eager" decoding="async" src="/assets/game-thumbnails/supermariogalaxy.jpg" alt="Super Mario Galaxy">
    </div>
    <div class="game-title">Super Mario Galaxy</div>
</a>
```

Each part matters:

- **`href="games/<Name>.html"`** — the source of truth. The guide generator reads exactly this attribute. If it is not a `games/*.html` link, the generator never sees the card and no guide page exists for it.
- **`.img-wrapper` + `<img>`** — the cover. The `src` points at `/assets/game-thumbnails/<slug>.jpg` (80 of them today), and `alt` repeats the title. Images are `loading="eager"` because the grid is the page, and `decoding="async"` so a big cover never blocks the first paint.
- **`.game-title`** — the only text the rest of the site trusts. The search reads it, and the guide generator refuses a card that has none.
- **`class="game-card"`** — what the search loop and the guide generator select on. Without it, a card is invisible to both.

A card that should not count as a game (the Submit page) gets `data-not-game="true"`. It still shows and still filters; it is just left out of the "Games Available" total and the match count.

Cards are ordered by hand, not sorted by script. To add a game, add its card where you want it to appear.

## 2. Search and the counters

One inline script at the bottom of `games.html` drives the whole search:

```js
const query = searchInput.value.trim().toLocaleLowerCase();
const cards = gamesGrid.querySelectorAll('.game-card');
let total = 0;
let matching = 0;
cards.forEach(card => {
    const isGame = card.dataset.notGame !== 'true';
    if (isGame) total++;
    const title = (card.querySelector('.game-title')?.textContent || '').toLocaleLowerCase();
    const visible = title.includes(query);
    card.style.display = visible ? 'flex' : 'none';
    if (visible && isGame) matching++;
});
```

It matches titles only, not categories or descriptions, and it hides cards rather than re-rendering the grid, so nothing is ever rebuilt from data. It runs on `input`, once on load, and from a `MutationObserver` on the grid — which is why the count is correct even if something inserts a card later.

The three results of the loop are `#gameCount` ("108 Games Available" — 109 cards minus the Submit page), `#searchCount` ("• 4 matching" while searching) and `#noResults`, which only appears when a query matches nothing.

## 3. What the build does to the library

`buildGamePages(output)` in `vercel/game-pages.mjs` runs on the *built* copy of the page, after the site files are copied into `dist/`:

1. It scans the HTML for every `<a href="games/<Name>.html" class="game-card">…</a>` and pulls out the file and the `.game-title` inside it. The match is exact, so a card with extra attributes between the class and `>` — the Submit page's `data-not-game` — is left alone and gets no guide page.
2. It stops the build if no cards were found. That is deliberate: an empty guide catalog means something broke higher up, and publishing a library without guides is worse than failing.
3. It writes one guide page per parsed card at `/game/<Slug>.html`, where the slug is the wrapper's file name without `.html` (`games/SuperMarioGalaxy.html` → `/game/SuperMarioGalaxy.html`). That is 108 guides for the 109 cards: Submit is the one card without a guide.
4. It rewrites that card's `href` in the deployed library from `games/<Name>.html` to `/game/<Slug>.html`, so clicking a cover opens the guide first. **BloonsTD6 is the one exception** — its card keeps pointing straight at the game page.
5. It writes `sitemap.xml` and `robots.txt` listing `/`, `/games`, `/privacy.html` and every guide page.

So the source card and the deployed card are not identical: source says `games/X.html`, the deployed library links to `/game/X.html`. Editing the source card is still the only thing you do; the rewrite happens every build.

## 4. The guide page

`/game/<Slug>.html` is a static page with no client-side routing:

- **Title, meta description, canonical and Open Graph tags** are built from the title and the game's one-line description.
- **Category, description and a playing tip** come from `vercel/game-guides.mjs`, keyed by slug. A game with no entry gets a generic "Casual" note instead of failing.
- **The Play button** links to the real wrapper at `/games/<Name>.html`, labelled with the game's title.
- **Related games** are up to three other games in the same category; if there are none, any three other games.
- **`/assets/player-gate.js`** is appended before `</body>`, exactly like everywhere else on the site.

Cloudflare Pages serves these files cleanly too: `/game/SuperMarioGalaxy` returns the same page as `/game/SuperMarioGalaxy.html`, and the canonical tag uses the `.html` form.

## 5. The game page (the wrapper)

`games/<Name>.html` is a small hand-written page: a layout, an `<iframe id="game">`, and inline JavaScript that sets the frame's `src`. For a game published on this site, the frame points at the game's own directory:

```
/ports/<catalog-name>/…
```

For a hand-built port that lives on its own project, the wrapper holds an absolute origin instead:

```js
const GAME = 'https://dilldoe-gamefiles2.pages.dev/ports/schedule-1/'
```

The build transforms every published page; these are the parts that matter for a game page:

- **Host rewrite.** A `https://*.vercel.app` URL listed in `cloudflare/lib/embed-hosts.json` becomes `/ports/<catalog-name>/` when the host maps to a catalog game, and `/halo-mobile/` becomes `/ports/halo-mobile/`. Any other external host keeps its absolute URL. This keeps the old hosts out of the deployed HTML and puts the files back under this site.
- **Download guard.** `/assets/game-download-guard.js?v=1` is inserted into `<head>`. It wraps the page's own `fetch` for `/ports/` and `/__game-download/` requests: a request that fails is retried only after a 30-second backoff instead of hammering a failing origin, and a binary request (`.wasm`, `.pck`, `.iso`, `.bin`, `.data`, `/api/game`, `/data/file`, `/data/batch`) that comes back as an HTML page throws a clear error instead of failing deep inside the engine.
- **Player gate.** Whether or not the page is a game, `/assets/player-gate.js?v=4` is inserted before `</body>` — everywhere except `players-admin.html` and the `blox/` engine pages.
- **Cross-origin isolation.** A wrapper that embeds `/ports/` is added to `catalog.mainIsolation`, and any `<iframe>` without an `allow` attribute is given `allow="cross-origin-isolated; fullscreen; autoplay; gamepad" allowfullscreen`.
- **Isolation opt-out.** A wrapper keeps isolation off with `<meta name="cross-origin-isolation" content="unneeded">`. DOM-only wrappers such as Cuphead, FNF and CatGoesFishing use it, and so does the Brick Rigs stub, which only forwards players to its own host page.

`finalize-build.mjs` then turns `mainIsolation` into `_headers` rules for `/games/<Name>*`:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Resource-Policy: same-origin
```

The trailing wildcard covers both `/games/Name` and `/games/Name.html`, which is what keeps the whole site under Pages' 100-rule header limit. Isolation matters because WebAssembly games and emulators (Schedule 1, Roblox, the console ports) need `SharedArrayBuffer`, and that only exists on a cross-origin-isolated page. The origin holding the game files has to answer with the matching headers, which is why each of the three projects carries its own `_headers` file.

Not every page gets isolation on purpose: the library loads third-party cover art that has no CORP header, so isolating it would blank the images.

## 6. Where the files come from

The same site is published from three Pages projects, and the split is decided every build by `cloudflare/lib/static-plan.mjs`:

| Project | Holds | Notes |
| --- | --- | --- |
| `dilldoe-games.pages.dev` | The website: HTML, CSS, JS, thumbnails, and most game files | 17,110 catalog game files plus 336 repo-stored port files and about 870 site files: roughly 18,300 in the project, so about 1,700 free slots |
| `dilldoe-gamefiles.pages.dev` | Catalog game *data*: `.json`, `.xml`, `.wgsl`, `.meta`, a few whole data directories, and audio/font files the main origin could not fit | ~16,843 files today, `Access-Control-Allow-Origin: *` |
| `dilldoe-gamefiles2.pages.dev` | The 23 hand-built ports (`extra-game-ports/`), including Gamble With Your Friends, Megabonk, Minecraft Rust Edition, A Short Hike, Five Nights at Wario's, Schedule 1, Downhill Bowling, John Gleep and Snaptic: 12,317 files | Deployed before the other two |

The extra ports' files used to sit inside the game-files budget. Now that they have their own project, that budget is spent on purpose: the plan reinvests about 870 of the freed slots in moving more audio and font files off the main origin (1,708 files across 17 games, up from 839 across 15). That is why the game-files project shows roughly 3,150 free slots instead of 4,000 while the main origin gains about 870, from roughly 800 free slots to roughly 1,700 — the room is real, it is just spread across both origins instead of piling up in one.

Three mechanisms move requests between them:

- **The catalog plan.** Files whose extension is data-only move to the game-files origin, and when the main origin is the tighter of the two, whole (game, extension) groups of audio and fonts follow. Images never move: the data origin sends `Access-Control-Allow-Origin: *`, but a texture drawn from a cross-origin image taints the canvas.
- **Redirects.** The site's `_redirects` sends each moved `/ports/<game>/<ext>` request to the game-files origin with a 302, so a game keeps its same-origin URL even though the bytes live elsewhere.
- **Forwarding.** The game-files origin now answers old `/ports/<port>/*` requests with a 302 to `dilldoe-gamefiles2`, so bookmarks, cached pages and any page from a previous release still reach the hand-built ports.

Function routes take precedence over `_redirects` in Pages, so nothing under a Worker route (`/relay/*`, `/ports/roblox-march-2007/*`, the Webblox routes, big-file routes) is ever moved or redirected. `_routes.json` is generated from that same list.

## 7. Adding something new

There are three ways a game gets on the site, and they are not interchangeable.

**A catalog game — pinned, not uploaded.** The build does not read these from the repository; it materializes them from a pinned source and verifies every size.

1. Add an entry to `cloudflare/lib/game-catalog.json`: either `mode: 'raw'` with `repo`, `sha`, `entry` and the size of every file (the build downloads that exact commit), or `mode: 'pack'` with the files in a release pack registered in `cloudflare/lib/game-assets.json`.
2. Add a wrapper at `games/<Name>.html` with an `<iframe id="game">` pointing at `/ports/<name>/`.
3. Add a card to `games.html` with a thumbnail in `assets/game-thumbnails/`.
4. Optionally add a guide note for its slug in `vercel/game-guides.mjs`.

The plan then budgets it: the main origin must stay at or below 19,000 files (a 1,000-file margin under Pages' cap) and the game-files origin at or below 19,900. If the main origin would overflow, the plan moves the smallest audio/font groups across until it fits.

**A port kept in the repository.** Files under `cloudflare/public/ports/<name>/` ship exactly as they are, which is how the older ports work. They are not catalog entries, so the static plan neither budgets nor moves them — keep them small. Add a wrapper and a card as usual.

**A port in root `ports/` with its own server.** Clash Royale (`ports/clash-royale/`, wrapper `games/ClashRoyale.html`) lives in the repository root `ports/` folder, which the main site copies like the other root files, so it keeps the fast build and the origin's existing `/ports/*` isolation headers. Its server is adapted from [ClashRoyaleWebportServer-](https://github.com/TS-DEV-DEBUG-V2/ClashRoyaleWebportServer-) (public domain) and runs in the Worker under `/api/clashroyale/*` (`cloudflare/lib/clash-royale*.mjs`): accounts, saves, clans, TV Royale, results and the multiplayer relay. Everything is kept in the existing `PLAYER_DB` D1 database, in a `clashroyale_kv` table the Worker creates on first use, so no R2 bucket or Durable Object is needed. For the same reason the game's relay client talks to the relay over short HTTP polls (`RelaySocket` in `ports/clash-royale/game_worker.js`) instead of a WebSocket. `game.wasm` and `image.bin` ship uncompressed (both are under 25 MiB), and `assets.data` ships as five parts under `parts/` listed in `assets.data.parts.txt`, which `assets_store.js` joins in Cache Storage. `assets_index.txt` and `assets.data.parts.txt` are `.txt`, not `.json`, because the site forwards every `/ports/*.json` (and `.xml`, `.meta`, `.wgsl`, `.bundle`) to its data host, which does not carry root ports.

**A hand-built port on its own project.**

1. Put the files in `cloudflare/extra-game-ports/<name>/` — the name must match `[a-z0-9-]+`, the directory may not contain symlinks, and it needs an `index.html` for the wrapper to open. Keep every file under 25 MiB; split bigger ones into parts with a `<name>.parts.json` manifest (see above).
2. Add a wrapper `games/<Name>.html` whose `const GAME` is `https://dilldoe-gamefiles2.pages.dev/ports/<name>/`.
3. Add a card to `games.html` and a guide note for its slug in `vercel/game-guides.mjs`.
4. Optional: add a `sw.js` service worker to the port folder and register it from the port page. It caches the downloaded files in the browser's Cache Storage, so the next visit loads from the saved copy instead of downloading again; HTML and JSON files still ask the network first so updates are picked up. Gamble With Your Friends, Megabonk, Minecraft Rust Edition and Five Nights at Wario's use this, together with a loading bar on the port page that shows download progress. Minecraft Rust Edition is built from [ghq32/Minecraft-26.3-Rust-Webport](https://github.com/ghq32/Minecraft-26.3-Rust-Webport) (credits to Aunavvi and Eric Larpman); its `index.html` adds the loading bar, its `sw.js` caches the files, and its `main.js` skips the save-folder prompt on a website host so worlds are kept in browser storage. A Short Hike is a Unity WebGL build from [AlexBoops/a-short-hike-port](https://github.com/AlexBoops/a-short-hike-port) (ported by Larpman, wasm.rip); Unity keeps its data file in the browser's IndexedDB cache itself, so the port needs no worker. Five Nights at Wario's is converted from the free PC game by WwwWario with the converter in [IordBeerus/Five-Nights-at-Wario-s-Port](https://github.com/IordBeerus/Five-Nights-at-Wario-s-Port); the converted game is one 32 MB HTML file, so it ships as two parts that the port's `index.html` joins before the game starts. Schedule 1 is a Unity WebGL build from [thirstygithub/schedule-1-web](https://github.com/thirstygithub/schedule-1-web) (by thugalicious); its 618 MB of Unity data and WebAssembly ship as 42 real gzip parts of 18 MB or less that the port's `index.html` downloads, inflates and keeps in the browser's private file system, so it needs no worker. Downhill Bowling is a Unity WebGL build from [ashtonmkatz-ops/downhill-bowling-web](https://github.com/ashtonmkatz-ops/downhill-bowling-web), the 2008 arcade game by GameResort LLC; its `index.html` is a full-window page with a loading bar and error banner around the original Unity files. John Gleep is a Godot 4 web build from [degloved-net/john-gleep-web](https://github.com/degloved-net/john-gleep-web); its 885 MB game pack and 41 MB WebAssembly side module ship as 113 real gzip part files that the port's `index.html` downloads, inflates and keeps in the browser's Cache Storage, so it needs no worker. SNAPTIC is a Godot 4 web build from [degloved-net/snaptic-web](https://github.com/degloved-net/snaptic-web) (by SNAPTIC LLC); its 208 MB game pack and 40 MB WebAssembly ship as 30 real gzip part files that the port's `index.html` downloads, inflates and keeps in the browser's Cache Storage, so it needs no worker.

No catalog entry is needed. The build ships the port to `dilldoe-gamefiles2`, writes the forwarding rules on the game-files origin, and the port's file count never touches either budget. A unit test keeps every wrapper embedding its port from that origin, and the live check fails if a port stops forwarding or loses its isolation headers.

Pages still caps a single file at 25 MiB. A port with a larger file ships it as numbered part files plus a `<name>.parts.json` manifest listing each part and its size, and its own loader fetches the parts and assembles them in browser storage. Perfect Cream is the first port that needs this: its engine and guest image ship as compressed part manifests and its game data as five plain parts (8 in all), and `assets_store.js` writes them to the browser's private file system, inflates the compressed ones and deletes the compressed copy. The game data stays uncompressed because it is already packed, and inflating it would cost more time than the download it saves. Five Nights at Wario's uses the same idea for its single 32 MB HTML file: `game.html.part1` and `game.html.part2` are listed in `game.html.parts.json`, and `index.html` fetches them with a loading bar, joins them and writes the game page in place.

## 8. Rules the build enforces

- A card without `.game-title`, or a card whose `href` is not `games/*.html`, is invisible to the guide generator.
- Zero cards fails the build, and so does a card whose `games/<Name>.html` page is missing.
- Non-game links (like Submit) need `data-not-game="true"` to stay out of the count.
- Pages that embed `/ports/` are isolated automatically; there is no list to maintain by hand.
- A wrapper opts back out with `<meta name="cross-origin-isolation" content="unneeded">`; ten game pages do, and the reason is per page, not recorded.
- Absolute `.vercel.app` URLs in `games/*.html` are rewritten only for hosts in `embed-hosts.json` that map to a catalog game; any other host keeps its absolute URL.
- Card anchors must read `href="games/…" class="game-card">` in that exact order. Anything inserted between the class and `>` (like `data-not-game` on Submit) skips the guide generator.
- Hand-built port names must be `[a-z0-9-]+`, regular directories, no symlinks.
- Pages limits in play: 20,000 files per project and 25 MiB per file (the build checks both), 100 `_headers` rules (checked) and 2,000 static redirects (not checked by the build).
