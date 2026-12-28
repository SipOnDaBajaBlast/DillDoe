export const STATIC_LIMIT=25*1024*1024;
export const STATIC_ORIGIN='https://dilldoe-gamefiles.pages.dev';
// The hand-built ports (extra-game-ports) publish from their own Pages project. They are fetched by absolute URL, so
// the static plan cannot spread them across origins, and they are big enough to pin the game-files origin near its cap.
export const EXTRA_ORIGIN='https://dilldoe-gamefiles2.pages.dev';
export const SITE_ORIGIN='https://dilldoe-games.pages.dev';
// The main origin keeps a 1,000-file margin below Pages' 20,000-file cap.
export const PRIMARY_BUDGET=19000;
// The data origin is a second Pages project with the same cap. Its whole deployment (catalog data, extra ports, the
// legacy fallback ports, and its own metadata) must stay under 20,000, so this is the limit for that deployment.
export const SECONDARY_LIMIT=19900;
export const SECONDARY_PUBLIC_PORTS=['guns-gore-cannoli','dumbfire','ragdoll'];
// A port published as its own top-level page uses the /ports/* header block for
// cross-origin isolation, so it needs no extra rule here. Add a route only for a
// port whose headers must differ from that block.
export const ISOLATED_PORT_ROUTES=[];
// Pages stops a deployment that has more than 100 static header rules.
export const HEADER_RULE_LIMIT=100;
// Each isolated game page needs a _headers rule, and Pages allows 100. Pages that share a name prefix share one
// rule (/games/Mario* covers several Mario pages) whenever no published file under games/ with that
// prefix must stay un-isolated. A rule's wildcard also covers the page's -play page and its .html form.
export function isolationRules(isolatedFiles,publishedNames){
 const rules=new Set(isolatedFiles.filter(file=>!file.startsWith('games/')).map(file=>encodeURI('/'+file.replace(/\.html$/,'')+'*')));
 const isolated=new Set(isolatedFiles.filter(file=>file.startsWith('games/')).map(file=>file.slice(6).replace(/\.html$/,'')));
 const names=[...new Set(publishedNames.map(name=>name.replace(/\.html$/,'')))];
 const allowed=name=>isolated.has(name)||(name.endsWith('-play')&&isolated.has(name.slice(0,-5)));
 const prefixes=new Set();
 for(const name of isolated){
  for(let length=1;length<=name.length;length++){
   const prefix=name.slice(0,length);
   if(names.filter(other=>other.startsWith(prefix)).every(allowed)){prefixes.add(prefix);break;}
  }
 }
 for(const prefix of prefixes)if(![...prefixes].some(other=>other!==prefix&&prefix.startsWith(other)))rules.add(encodeURI('/games/'+prefix+'*'));
 // A sibling non-HTML file can block every shared prefix (for example master-quest.svg or
 // nyan-cat-lost-in-space.swf). Give those few pages exact rules instead of leaving them un-isolated.
 const covered=(path)=>[...rules].some(rule=>{const base=decodeURI(rule);return base.endsWith('*')?path.startsWith(base.slice(0,-1)):path===base;});
 for(const name of isolated){
  const routes=[`/games/${name}`,`/games/${name}.html`,`/games/${name}-play`,`/games/${name}-play.html`];
  if(routes.every(covered))continue;
  for(const route of routes)if(!covered(route))rules.add(encodeURI(route));
 }
 return [...rules];
}
// Pages Functions take the request before _redirects runs, so a redirect never reaches a file the Worker serves. These
// are the Worker's own routes, and a game file under one of them must not move to the data origin.
export const WORKER_ROUTES=['/relay/*','/ports/roblox-march-2007/*',...WEBBLOX_ROUTES];
const routeMatcher=route=>{const star=route.indexOf('*');return star<0?path=>path===route:path=>path.startsWith(route.slice(0,star));};
export function matchesAnyRoute(path,routes){return routes.some(route=>routeMatcher(route)(path));}
// Only fetch/XHR data moves hosts. HTML, JavaScript, and game documents keep
// their original origin, preserving saves and worker security.
// Unity Addressables bundles are fetched with XHR and CORS, so they move like other data files. A global
// /ports/*.bundle redirect requires every bundle to use the data origin; keeping some on the main origin hides them.
export const isSecondaryFile=file=>/\.(?:wgsl|json|xml|meta|bundle)$/i.test(file);
export const isSecondaryGameFile=(game,file)=>game==='roblox-march-2007'?false:game==='worldfox'||(isSecondaryFile(file)&&!(game==='tabs'&&file==='Build/tabs.json'))||(game==='omori'&&file.startsWith('audio/')&&file.endsWith('.m4a'))||(game==='gta5-webport-vercel'&&file.startsWith('data/')&&Object.hasOwn(gtaStatic.hashes,file.slice(5)));
// Audio and fonts follow the data files when the main origin is the one about to run out of files. Images are left
// alone on purpose: the data origin answers with Access-Control-Allow-Origin: *, but a game that loads an image as a
// plain element and then draws it taints its canvas, so a texture upload or getImageData would throw. Engines that
// only ask for CORS could move too, but that cannot be proven for every game here, so they stay put.
export const MOVABLE_EXTENSIONS=['woff2','woff','ttf','otf','eot','m4a','mp3','ogg','wav','aac','flac','opus'];
export function mediaExtension(file){
 const dot=file.lastIndexOf('.');
 if(dot<0)return null;
 const extension=file.slice(dot+1);
 return MOVABLE_EXTENSIONS.includes(extension.toLowerCase())?extension:null;
}
export const specialRoutes=[
 '/api/*',
 '/halo-mobile/*',
 '/ports/gta5-webport-vercel/data/*','/ports/gta5-webport-vercel/deployment-status.json',
 '/ports/master-quest-browser/api/*','/ports/persona3-browser/api/*','/ports/ghost-sparta-browser/api/*',
 '/ports/spiderman-psp/api/*','/ports/halo-mobile/game-data/*',
 '/ports/halo-mobile/local-maps.json','/ports/halo-mobile/game-download.json','/downloaded-maps/*',
 '/ports/sms-siteisoinclude/api/*',
 '/ports/smo-webport/gamedata/*',
 '/ports/persona4/disc.iso',
 '/ports/mksm/ps2web.wasm','/ports/mksm/disc.iso',
 '/__migration/health',
];
export function staticRoutes(catalog){
 const routes=[...specialRoutes];
 for(const [name,entry] of Object.entries(catalog.games)){
  if(entry.files[entry.entry||'index.html']>STATIC_LIMIT)routes.push('/ports/'+name+'/*');
  else for(const [file,size] of Object.entries(entry.files))if(size>STATIC_LIMIT)routes.push(encodeURI('/ports/'+name+'/'+file));
 }
 return routes;
}
export function functionRoutes(catalog){return [...new Set([...staticRoutes(catalog),...WORKER_ROUTES])];}
const byGroupSize=(a,b)=>a.files-b.files||a.game.localeCompare(b.game)||a.extension.localeCompare(b.extension);
// secondaryExtra is the number of non-catalog files the data origin also publishes (extra ports, fallback ports).
export function staticPlan(catalog,budget=PRIMARY_BUDGET,secondaryExtra=0){
 let used=0;const games={};
 for(const [name,entry] of Object.entries(catalog.games).sort((a,b)=>Object.keys(b[1].files).length-Object.keys(a[1].files).length||a[0].localeCompare(b[0]))){
  const files=Object.entries(entry.files).filter(([,size])=>size<=STATIC_LIMIT).map(([file])=>file);
  const large=Object.entries(entry.files).filter(([,size])=>size>STATIC_LIMIT).map(([file])=>file);
  const secondaryFiles=files.filter(file=>isSecondaryGameFile(name,file));
  used+=files.length-secondaryFiles.length+(entry.entry&&entry.entry!=='index.html'?1:0);
  games[name]={files,large,secondaryFiles};
 }
 // Every route a Function owns, static or hand-written, answers before _redirects, so nothing under one may move.
 const routes=functionRoutes(catalog);
 if(routes.length>100)throw new Error('Function route limit exceeded; revise the static partition before publishing');
 const secondaryLimit=SECONDARY_LIMIT-secondaryExtra;
 const groups=new Map();
 let secondaryFiles=0;
 for(const [name,game] of Object.entries(games)){
  secondaryFiles+=game.secondaryFiles.length;
  for(const file of game.files){
   if(isSecondaryGameFile(name,file))continue;
   const extension=mediaExtension(file);
   if(!extension)continue;
   const key=name+'\u0000'+extension;
   const group=groups.get(key);
   const workerOwned=matchesAnyRoute('/ports/'+name+'/'+file,routes);
   if(group){group.files++;group.workerOwned||=workerOwned;}
   else groups.set(key,{game:name,extension,files:1,workerOwned});
  }
 }
 // A redirect can only address a whole pattern, so a (game, extension) group moves all at once. Moving the smallest
 // groups first and stopping before the data origin becomes the fuller deployment keeps both sides as level as the
 // extensions allow: the tighter one decides how many more games fit, so levelling them is the whole point.
 const mediaMoves=new Map();
 let primaryFiles=used,movedFiles=0;
 for(const group of [...groups.values()].sort(byGroupSize)){
  if(group.workerOwned)continue;
  if(secondaryFiles+group.files>secondaryLimit)continue;
  if(primaryFiles-group.files<secondaryFiles+group.files)continue;
  primaryFiles-=group.files;
  secondaryFiles+=group.files;
  movedFiles+=group.files;
  if(!mediaMoves.has(group.game))mediaMoves.set(group.game,new Set());
  mediaMoves.get(group.game).add(group.extension);
 }
 // The split relies on the media moves to make room for a new game, so when the even split is not enough the budget
 // wins: the smallest remaining groups the data origin can hold move too, until the main origin fits again.
 if(primaryFiles>budget){
  for(const group of [...groups.values()].sort(byGroupSize)){
   if(primaryFiles<=budget)break;
   if(group.workerOwned)continue;
   if(mediaMoves.get(group.game)?.has(group.extension))continue;
   if(secondaryFiles+group.files>secondaryLimit)continue;
   primaryFiles-=group.files;
   secondaryFiles+=group.files;
   movedFiles+=group.files;
   if(!mediaMoves.has(group.game))mediaMoves.set(group.game,new Set());
   mediaMoves.get(group.game).add(group.extension);
  }
 }
 // The primary check comes last so a new game can use the media moves to make room for itself; without that, the
 // split could only ever protect the games already in the catalog.
 if(primaryFiles>budget)throw new Error('Primary static file budget exceeded; revise the data-file partition before publishing');
 if(secondaryFiles>secondaryLimit)throw new Error('Static game data budget exceeded; revise the media partition before publishing');
 return {games,routes,primaryFiles,secondaryFiles,mediaMoves,movedFiles,secondaryLimit};
}
import gtaStatic from './gta-static-data.json' with {type:'json'};
import {WEBBLOX_ROUTES} from './wisp.mjs';
