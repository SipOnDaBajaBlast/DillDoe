import fs from 'node:fs/promises';
import path from 'node:path';
import {SITE_ORIGIN} from './static-plan.mjs';

// Rocket League and Rocket Soccer Derby were removed from the library. Cloudflare Pages keeps a removed file in
// its built-in edge cache for up to a week, and a pages.dev project has no cache purge. A new deployment refreshes
// the cached copy of every file it deploys again, so a small redirect page goes back at each old URL, with
// _redirects rules to send fresh requests and the other old paths straight to the game library.
export const REMOVED_LIBRARY_URL=SITE_ORIGIN+'/games';
const removedGames=[
 {slug:'RocketLeague',port:'rocket-league'},
 {slug:'RocketSoccerDerby',port:'rocket-soccer-derby'},
];
export const removedMainRedirects=removedGames.flatMap(({slug,port})=>[
 `/games/${slug} /games 301`,
 `/games/${slug}.html /games 301`,
 `/games/${slug}-play /games 301`,
 `/games/${slug}-play.html /games 301`,
 `/game/${slug} /games 301`,
 `/game/${slug}.html /games 301`,
 `/ports/${port} /games 301`,
 `/ports/${port}/ /games 301`,
 `/ports/${port}/* /games 301`,
]);
// The game-file origins have no library page of their own, so old port links go to the main site.
export const removedRemoteRedirects=removedGames.flatMap(({port})=>[
 `/ports/${port} ${REMOVED_LIBRARY_URL} 301`,
 `/ports/${port}/ ${REMOVED_LIBRARY_URL} 301`,
 `/ports/${port}/index.html ${REMOVED_LIBRARY_URL} 301`,
 `/ports/${port}/* ${REMOVED_LIBRARY_URL} 301`,
]);
// These files answered from the Pages cache after the games were removed. Deploying a redirect page at the same
// path replaces the cached copy, so an old bookmark never reaches the old game even if the cache answers first.
export const removedMainPages=[
 'games/RocketLeague.html',
 'games/RocketLeague-play.html',
 'games/RocketSoccerDerby.html',
 'games/RocketSoccerDerby-play.html',
 'game/RocketLeague.html',
 'game/RocketSoccerDerby.html',
 'ports/rocket-soccer-derby/index.html',
 'ports/rocket-soccer-derby/game.html.part0001',
 'ports/rocket-soccer-derby/game.html.part0002',
];
export const removedExtraPages=['ports/rocket-league/index.html'];
export function removedPageHtml(){
 return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${REMOVED_LIBRARY_URL}">
<title>Game removed · DillDoe</title>
<link rel="canonical" href="${REMOVED_LIBRARY_URL}">
<script>location.replace(${JSON.stringify(REMOVED_LIBRARY_URL)});</script>
</head>
<body data-removed-game>
<p>This game was removed from DillDoe. <a href="${REMOVED_LIBRARY_URL}">Go to the game library</a>.</p>
</body>
</html>
`;
}
export async function writeRemovedPages(directory,pages){
 for(const file of pages){
  const target=path.join(directory,file);
  await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.writeFile(target,removedPageHtml());
 }
}
