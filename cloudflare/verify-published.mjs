const origin=process.env.SITE_ORIGIN||'https://dilldoe-games.pages.dev';
const expected=process.env.GITHUB_SHA;
if(!expected)throw new Error('Expected website commit is missing');
let published=false;
for(let attempt=0;attempt<12;attempt++){
 try{
  const response=await fetch(origin+'/website-version.json?commit='+expected+'&attempt='+attempt,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(response.ok&&response.headers.get('content-type')?.includes('application/json')&&(await response.json()).commit===expected){published=true;break;}
  await response.body?.cancel().catch(()=>{});
 }catch(error){console.log('Waiting for the production website to update: '+error.message);}
 await new Promise(resolve=>setTimeout(resolve,5000));
}
if(!published)throw new Error('The live website has not published this commit');
const health=await fetch(origin+'/__migration/health',{signal:AbortSignal.timeout(15000)});
if(!health.ok)throw new Error('The game server check failed');
const data=await health.json();
if(data.missingSources.length)throw new Error('Some migrated game sources are missing');
const {default:catalog}=await import('./lib/game-catalog.json',{with:{type:'json'}});
const {isSecondaryFile,isSecondaryGameFile,STATIC_LIMIT,STATIC_ORIGIN}=await import('./lib/static-plan.mjs');
const dataOrigin=process.env.STATIC_DATA_ORIGIN||STATIC_ORIGIN;
const report=await(await fetch(origin+'/static-game-report.json',{signal:AbortSignal.timeout(15000)})).json();
const isStatic=(game,file)=>entrySize(game,file)<=STATIC_LIMIT||report.compressedFiles.includes('/ports/'+game+'/'+file);
const entrySize=(game,file)=>catalog.games[game].files[file]??Infinity;
let checked=0;
for(const [game,entry]of Object.entries(catalog.games)){
 const candidates=[entry.entry||'index.html',Object.keys(entry.files).find(file=>isSecondaryFile(file)&&isSecondaryGameFile(game,file)&&isStatic(game,file)&&!(game==='halo-mobile'&&file==='game-download.json')),Object.keys(entry.files).find(file=>/\.wasm(?:\.(?:gz|br))?$/.test(file)&&isStatic(game,file))].filter(Boolean);
 for(const file of new Set(candidates)){
  if(!Object.hasOwn(entry.files,file)||!isStatic(game,file))continue;
  // WorldBox's wrapper loads every file straight from the game-files origin, so its whole port is checked there.
  // Other games keep their HTML and scripts on the main origin and only redirect moved data files.
  const livesOnDataOrigin=game==='worldfox';
  const url=(livesOnDataOrigin?dataOrigin:origin)+'/ports/'+game+'/'+file.split('/').map(encodeURIComponent).join('/');
  const result=await fetch(url,{method:'HEAD',signal:AbortSignal.timeout(30000)});
  if(!result.ok)throw new Error('Static game check failed: '+game+'/'+file+' HTTP '+result.status);
  if(isSecondaryGameFile(game,file)&&(livesOnDataOrigin||isSecondaryFile(file))&&(!result.url.startsWith(dataOrigin+'/')||result.headers.get('access-control-allow-origin')!=='*'))throw new Error('Static game CORS/redirect check failed: '+game+'/'+file);
  if(/\.wasm(?:\.(?:gz|br))?$/.test(file)&&!result.headers.get('content-type')?.includes('application/wasm'))throw new Error('WebAssembly MIME check failed: '+game+'/'+file);
  if(/\.(gz|br)$/.test(file)&&result.headers.get('content-encoding')!==file.split('.').at(-1))throw new Error('Compressed game encoding check failed: '+game+'/'+file);
  if(report.compressedFiles.includes('/ports/'+game+'/'+file)&&result.headers.get('content-encoding')!=='gzip')throw new Error('Static runtime gzip check failed: '+game+'/'+file);
  checked++;
 }
 const largeWasm=Object.keys(entry.files).find(file=>file.endsWith('.wasm')&&!isStatic(game,file));
 if(largeWasm){
  const url=origin+'/ports/'+game+'/'+largeWasm.split('/').map(encodeURIComponent).join('/');
  let ready=false;
  for(let attempt=0;attempt<10;attempt++){
   let detail='no response';
   try{
    const result=await fetch(url+'?publish-check='+expected+'&attempt='+attempt,{method:'HEAD',headers:{'Accept-Encoding':'identity'},cache:'no-store',signal:AbortSignal.timeout(30000)});
    detail=`HTTP ${result.status}, ${result.headers.get('content-type')||'no content type'}, ${result.headers.get('content-encoding')||'uncompressed'}`;
    ready=result.ok&&result.headers.get('content-type')==='application/wasm'&&!result.headers.has('content-encoding');
   }catch(error){detail=error.message;}
   if(ready)break;
   console.log('Waiting for large WebAssembly route '+game+'/'+largeWasm+': '+detail);
   await new Promise(resolve=>setTimeout(resolve,5000));
  }
  if(!ready)throw new Error('Large WebAssembly route check failed: '+game+'/'+largeWasm);
  checked++;
 }
}
// Media that moved to the data origin has to actually land there with CORS, or the game loses sounds and images.
for(const [game,extensions]of Object.entries(report.mediaMoves??{})){
 const extension=extensions[0];
 const file=Object.keys(catalog.games[game].files).find(candidate=>candidate.slice(candidate.lastIndexOf('.')+1)===extension);
 if(!file)continue;
 const moved=await fetch(origin+'/ports/'+game+'/'+file.split('/').map(encodeURIComponent).join('/'),{method:'HEAD',signal:AbortSignal.timeout(30000)});
 if(!moved.ok)throw new Error('Moved media check failed: '+game+'/'+file+' HTTP '+moved.status);
 if(!moved.url.startsWith(dataOrigin+'/')||moved.headers.get('access-control-allow-origin')!=='*')throw new Error('Moved media CORS/redirect check failed: '+game+'/'+file);
 checked++;
}
// The hand-built ports live on their own project now, and the game-files origin forwards them there. The site is not
// asked: it answers its own 200 fallback for paths it does not own, so only the data origin proves the forwarding.
// Skip-proof: a report that lost the field would otherwise make every port check below disappear silently.
if(!report.extraPorts)throw new Error('The published report does not list the hand-built game ports');
for(const name of report.extraPorts.names??[]){
 const directory=await fetch(dataOrigin+'/ports/'+name+'/',{method:'HEAD',redirect:'follow',signal:AbortSignal.timeout(30000)});
 if(!directory.ok)throw new Error('Extra game port check failed: '+name+' HTTP '+directory.status);
 // Without these the wrapper loses cross-origin isolation even though the port itself loads.
 if(directory.headers.get('cross-origin-embedder-policy')!=='require-corp'||directory.headers.get('access-control-allow-origin')!=='*')throw new Error('Extra game port isolation headers are missing: '+name);
 if(!directory.url.startsWith(report.extraPorts.origin+'/'))throw new Error('Extra game port is not forwarded to '+report.extraPorts.origin+': '+name+' -> '+directory.url);
 const sample=report.extraPorts.samples?.[name];
 if(!sample)continue;
 // A nested file proves the :splat rule, not just the directory rule.
 const file=await fetch(dataOrigin+'/ports/'+name+'/'+sample.split('/').map(encodeURIComponent).join('/')+'?publish-check='+expected,{method:'HEAD',redirect:'follow',signal:AbortSignal.timeout(30000)});
 if(!file.ok)throw new Error('Extra game port file check failed: '+name+'/'+sample+' HTTP '+file.status);
 if(!file.url.startsWith(report.extraPorts.origin+'/'))throw new Error('Extra game port file is not forwarded: '+name+'/'+sample);
 if(file.headers.get('access-control-allow-origin')!=='*')throw new Error('Extra game port CORS check failed: '+name+'/'+sample);
 checked++;
 if(name==='minecraft-rust'){
  // Its .tar.gz and .wasm.gz files are real archives downloaded as-is; Content-Encoding would make browsers unpack them first.
  const archive=await fetch(report.extraPorts.origin+'/ports/minecraft-rust/fs/boot.tar.gz?publish-check='+expected,{method:'HEAD',signal:AbortSignal.timeout(30000)});
  if(!archive.ok)throw new Error('Minecraft Rust boot archive check failed: HTTP '+archive.status);
  if(archive.headers.get('content-encoding'))throw new Error('Minecraft Rust boot archive is sent with Content-Encoding: '+archive.headers.get('content-encoding'));
  if(archive.headers.get('cross-origin-embedder-policy')!=='require-corp'||archive.headers.get('access-control-allow-origin')!=='*')throw new Error('Minecraft Rust boot archive isolation headers are missing');
  checked++;
 }
 if(name==='a-short-hike'){
  // The 28 MB Unity data file is gzip data split over two plain part files; the page joins and unzips them itself.
  const part=await fetch(report.extraPorts.origin+'/ports/a-short-hike/Build/AShortHike-Web.data.unityweb.part1?publish-check='+expected,{method:'HEAD',signal:AbortSignal.timeout(30000)});
  if(!part.ok)throw new Error('A Short Hike data part check failed: HTTP '+part.status);
  if(part.headers.get('content-encoding'))throw new Error('A Short Hike data part is sent with Content-Encoding: '+part.headers.get('content-encoding'));
  if(part.headers.get('cross-origin-embedder-policy')!=='require-corp'||part.headers.get('access-control-allow-origin')!=='*')throw new Error('A Short Hike data part isolation headers are missing');
  checked++;
 }
 if(name==='five-nights-at-warios'){
  // The converted game is one 32 MB HTML file split into two parts; both must arrive raw so the loader can join them.
  const manifest=await fetch(report.extraPorts.origin+'/ports/five-nights-at-warios/game.html.parts.json?publish-check='+expected,{signal:AbortSignal.timeout(30000)});
  if(!manifest.ok)throw new Error('Five Nights at Wario\'s part list check failed: HTTP '+manifest.status);
  const list=await manifest.json();
  if(!Array.isArray(list.parts)||list.parts.length!==2)throw new Error('Five Nights at Wario\'s part list is incomplete');
  for(const item of list.parts){
   const part=await fetch(report.extraPorts.origin+'/ports/five-nights-at-warios/'+item.url+'?publish-check='+expected,{method:'HEAD',signal:AbortSignal.timeout(30000)});
   if(!part.ok)throw new Error('Five Nights at Wario\'s part check failed: '+item.url+' HTTP '+part.status);
   if(part.headers.get('content-encoding'))throw new Error('Five Nights at Wario\'s part is sent with Content-Encoding: '+part.headers.get('content-encoding'));
   if(part.headers.get('cross-origin-embedder-policy')!=='require-corp'||part.headers.get('access-control-allow-origin')!=='*')throw new Error('Five Nights at Wario\'s part isolation headers are missing');
   checked++;
  }
 }
 if(name==='schedule-1'){
  // Schedule 1 is a 618 MB Unity build split into 42 real gzip parts that the port page downloads and unpacks itself;
  // the host must send them raw, or the browser would unpack them a second time.
  for(const file of ['Build/WebGL.data.00.gz','Build/WebGL.wasm.00.gz']){
   const part=await fetch(report.extraPorts.origin+'/ports/schedule-1/'+file+'?publish-check='+expected,{method:'HEAD',signal:AbortSignal.timeout(30000)});
   if(!part.ok)throw new Error('Schedule 1 game part check failed: '+file+' HTTP '+part.status);
   if(part.headers.get('content-encoding'))throw new Error('Schedule 1 part is sent with Content-Encoding: '+part.headers.get('content-encoding'));
   if(part.headers.get('cross-origin-embedder-policy')!=='require-corp'||part.headers.get('access-control-allow-origin')!=='*')throw new Error('Schedule 1 part isolation headers are missing: '+file);
   checked++;
  }
 }
 if(name==='john-gleep'){
  // John Gleep ships its game pack and WebAssembly as gzip part files without a .gz suffix; its page inflates them
  // itself, so the host must send the parts raw and keep the isolation headers on them too.
  for(const file of ['index.pck.part-0100','index.wasm.part-0000']){
   const part=await fetch(report.extraPorts.origin+'/ports/john-gleep/'+file+'?publish-check='+expected,{method:'HEAD',signal:AbortSignal.timeout(30000)});
   if(!part.ok)throw new Error('John Gleep game part check failed: '+file+' HTTP '+part.status);
   if(part.headers.get('content-encoding'))throw new Error('John Gleep part is sent with Content-Encoding: '+part.headers.get('content-encoding'));
   if(part.headers.get('cross-origin-embedder-policy')!=='require-corp'||part.headers.get('access-control-allow-origin')!=='*')throw new Error('John Gleep part isolation headers are missing: '+file);
   checked++;
  }
 }
 if(name==='snaptic'){
  // Snaptic ships its game pack and WebAssembly as gzip part files without a .gz suffix; its page inflates them
  // itself, so the host must send the parts raw and keep the isolation headers on them too.
  for(const file of ['index.pck.part-0024','index.wasm.part-0004']){
   const part=await fetch(report.extraPorts.origin+'/ports/snaptic/'+file+'?publish-check='+expected,{method:'HEAD',signal:AbortSignal.timeout(30000)});
   if(!part.ok)throw new Error('Snaptic game part check failed: '+file+' HTTP '+part.status);
   if(part.headers.get('content-encoding'))throw new Error('Snaptic part is sent with Content-Encoding: '+part.headers.get('content-encoding'));
   if(part.headers.get('cross-origin-embedder-policy')!=='require-corp'||part.headers.get('access-control-allow-origin')!=='*')throw new Error('Snaptic part isolation headers are missing: '+file);
   checked++;
  }
 }
}
// The removed Rocket games must not open from old bookmarks. Pages keeps removed files in its edge cache for up to
// a week, so the deployment puts a redirect page back at each old URL and _redirects rules on the rest. Routes come
// from the same removed-games module the build uses. Each route is checked plain (what an old bookmark requests,
// which may still meet the edge cache) and with a fresh query, on every origin that served the old games.
const {removedMainRedirects,removedRemoteRedirects,removedMainPages,removedExtraPages}=await import('./lib/removed-games.mjs');
const libraryUrl=origin+'/games';
const library=await fetch(libraryUrl,{signal:AbortSignal.timeout(30000)});
await library.body?.cancel().catch(()=>{});
if(!library.ok)throw new Error('Removed game redirect target is not available: '+libraryUrl+' HTTP '+library.status);
checked++;
// Wildcard rules are sampled by the cached files below; every static rule source and cached file path is requested.
const rulePaths=(redirects,pages)=>[...new Set([...redirects.map(rule=>rule.split(' ')[0]).filter(source=>!source.includes('*')),...pages.map(page=>'/'+page)])];
const removedMainRoutes=rulePaths(removedMainRedirects,removedMainPages);
const removedPortRoutes=rulePaths(removedRemoteRedirects,[...removedExtraPages,...removedMainPages.filter(page=>page.startsWith('ports/'))]);
async function checkRemovedRoute(base,route){
 for(const query of ['','?removed-check='+expected]){
  const response=await fetch(base+route+query,{redirect:'manual',signal:AbortSignal.timeout(30000)});
  const location=response.headers.get('location')||'';
  // Pages keeps a request's query string on the redirect, so compare the origin and path only.
  const target=new URL(location,base);
  const redirected=response.status===301&&location&&target.origin+target.pathname===libraryUrl;
  let page=false;
  if(!redirected&&response.status===200){const body=await response.text();page=body.includes('data-removed-game')&&body.includes(libraryUrl);}
  if(!redirected&&!page){
   await response.body?.cancel().catch(()=>{});
   throw new Error('Removed game route still answers: '+route+(query?' with a fresh query':'')+' on '+base+' HTTP '+response.status+(location?' Location '+location:''));
  }
  checked++;
 }
}
for(const route of removedMainRoutes)await checkRemovedRoute(origin,route);
for(const route of removedPortRoutes){
 await checkRemovedRoute(report.extraPorts.origin,route);
 await checkRemovedRoute(dataOrigin,route);
}
const haloManifest=await fetch(origin+'/ports/halo-mobile/local-maps.json',{signal:AbortSignal.timeout(15000)});
if(!haloManifest.ok||!(await haloManifest.json()).files?.some(file=>file.name==='ui.map'))throw new Error('Halo streamed map manifest check failed');
let haloReady=false;
for(let attempt=0;attempt<10;attempt++){
 try{
  const haloMap=await fetch(origin+'/downloaded-maps//ui.map?publish-check='+expected+'&attempt='+attempt,{headers:{Range:'bytes=0-7'},cache:'no-store',signal:AbortSignal.timeout(15000)});
  haloReady=haloMap.status===206&&haloMap.headers.get('content-range')?.startsWith('bytes 0-7/');
  if(!haloReady)console.log('Waiting for Halo map route: HTTP '+haloMap.status+', '+(haloMap.headers.get('content-range')||'no byte range'));
  await haloMap.body?.cancel();
  if(haloReady)break;
 }catch(error){console.log('Waiting for Halo map route: '+error.message);}
 await new Promise(resolve=>setTimeout(resolve,5000));
}
if(!haloReady)throw new Error('Halo streamed map range check failed');
console.log('Live website updated to '+expected+'; '+data.games.length+' game ports configured; '+checked+' static entry/data/runtime checks passed.');
