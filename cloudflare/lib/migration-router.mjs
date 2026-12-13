import catalog from './game-catalog.json' with {type:'json'};
import packed from './game-assets.json' with {type:'json'};
import gtaIndex from './gta-data-index.json' with {type:'json'};
import haloStreamManifest from './halo-stream-manifest.json' with {type:'json'};
import {createDataServer} from './gta-data-server.mjs';
import {createReleaseStore,parseByteRange} from './release-store.mjs';
import {bootstrap,cleanPath,contentType,isolatedHeaders} from './migration-paths.mjs';
import {splitStream} from './split-stream.mjs';
import {transformGameText} from './game-text.mjs';
import {playerRegistry} from './player-registry.mjs';

const readPacked=createReleaseStore('https://github.com/MagiczLunchly/gta5-webport-vercel/releases/download/dilldoe-game-assets-v1/',packed.packs);
const gta=createDataServer(gtaIndex);
const emulatorGames={
 'master-quest-browser':['masterquest.z64',33554432],
 'persona3-browser':['persona3portable.iso',1321861120],
 'ghost-sparta-browser':['ghostofsparta.iso',1747714048],
};
const emulatorStores=Object.fromEntries(Object.entries(emulatorGames).map(([name,[file,size]])=>[name,createReleaseStore(`https://github.com/MagiczLunchly/${name}/releases/download/game-v1/`,[{name:file,size}])]));
const haloSize=1857797028;
const haloStore=createReleaseStore('https://github.com/MagiczLunchly/Halo-Mobile/releases/download/halo-game-data-v1/',[{name:'halo-maps.bin.gz',size:haloSize}]);
const haloMapSizes=Object.fromEntries(haloStreamManifest.files.map(file=>[file.name,file.size]));
const haloMapStore=createReleaseStore('https://github.com/SipOnDaBajaBlast/Halo-Mobile/releases/download/halo-streamed-maps-v1/',haloStreamManifest.files);
const spiderSize=436830208;
const spiderStore=createReleaseStore('https://github.com/MagiczLunchly/gta5-webport-vercel/releases/download/spiderman-psp-v1/',[{name:'webofshadows.iso',size:spiderSize}]);
const sunshineSize=1180729920;
const sunshineStore=createReleaseStore('https://github.com/SipOnDaBajaBlast/SMS-SiteIsoInclude/releases/download/game-data-v1/',[{name:'sms-gmse01-rev0.ciso',size:sunshineSize}]);
const odysseyParts=[1072944659,1073228093,1073081242,1063485423,1069098616,346686727].map((size,index)=>({name:`game_${String(index).padStart(2,'0')}.data`,size}));
const odysseyStore=createReleaseStore('https://github.com/SipOnDaBajaBlast/gta5-webport-vercel/releases/download/smo-game-data-v1/',odysseyParts);
const personaParts=[1500000000,1500000000,1405952512].map((size,index)=>({name:`persona4-usa.iso.part${index}`,size,path:String(index)}));
const personaSize=personaParts.reduce((sum,part)=>sum+part.size,0);
// Mario Kart Wii streams its game data archives from the port's GitHub release; the game asks for byte ranges.
const mkwParts=[{name:'game-data-core.tar',size:856590848},{name:'game-data-video.tar',size:1828199936}];
const mkwStore=createReleaseStore('https://github.com/4Sakens/mkw-web/releases/download/game-data/',mkwParts);
const personaStore=createReleaseStore('https://github.com/SipOnDaBajaBlast/gta5-webport-vercel/releases/download/persona4-ps2-v1/',personaParts);
// MKSM's runtime and disc are too big for a Pages upload, so the game router
// streams them from the port's own public host. The build hash pins the wasm
// to the same build as the files this site serves.
const mksmBuild='e03b97c4b0b85df68fda87bcc6ac7e4853a46b5bafaf9e4e1d1877b4d43a56f3';
const mksmWasmSize=27041346;
const mksmDiscSize=3495460864;

function response(body,status=200,headers={}){return new Response(body,{status,headers:{...isolatedHeaders,...headers}});}
function rangeHeaders(size,start,end,partial){return {'Accept-Ranges':'bytes','Content-Length':String(Math.max(0,end-start+1)),'Vary':'Range','Cache-Control':partial?'no-store':'public, max-age=86400',...(partial?{'Content-Range':`bytes ${start}-${end}/${size}`}:{})};}
function rangeError(size){return response('Invalid byte range',416,{'Content-Range':`bytes */${size}`,'Cache-Control':'no-store'});}
async function specialDownload(request,url,game,path) {
 if(game==='halo-mobile'&&path==='local-maps.json')return response(JSON.stringify(haloStreamManifest),200,{'Content-Type':'application/json','Cache-Control':'public, max-age=3600'});
 // Stream maps as needed, so first-time play does not require a 1.86 GB browser install.
 if(game==='halo-mobile'&&path==='game-download.json')return response('{"url":""}',200,{'Content-Type':'application/json','Cache-Control':'no-store'});
 if(game==='sms-siteisoinclude'&&path==='api/game'){
  const start=Number(url.searchParams.get('start')),end=Number(url.searchParams.get('end'));
  if(!url.searchParams.has('start')||!url.searchParams.has('end')||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=sunshineSize||end-start+1>16777216)return response('Invalid game range',400);
  return response(request.method==='HEAD'?null:await sunshineStore([0,0,sunshineSize],start,end,request.signal),200,{'Content-Type':'application/octet-stream','Content-Length':String(end-start+1),'Cache-Control':'public, max-age=31536000, immutable'});
 }
 if(emulatorStores[game]&&path==='api/game'){
  const start=Number(url.searchParams.get('start')),end=Number(url.searchParams.get('end')),size=emulatorGames[game][1];
  if(!url.searchParams.has('start')||!url.searchParams.has('end')||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=size||end-start+1>4194304)return response('Invalid game range',400);
  return response(request.method==='HEAD'?null:await emulatorStores[game]([0,0,size],start,end,request.signal),200,{'Content-Type':'application/octet-stream',...rangeHeaders(size,start,end,false),'Cache-Control':'public, max-age=31536000, immutable'});
 }
 if(game==='halo-mobile'&&path==='game-data/halo-maps.bin.gz'){
  let start,end;try{[start,end]=parseByteRange(request.headers.get('Range'),haloSize);}catch{return rangeError(haloSize);}
  if(!request.headers.has('Range')||end-start+1>8388608)return rangeError(haloSize);
  return response(request.method==='HEAD'?null:await haloStore([0,0,haloSize],start,end,request.signal),206,{'Content-Type':'application/octet-stream',...rangeHeaders(haloSize,start,end,true)});
 }
 if(game==='gta5-webport-vercel'&&path.startsWith('data/')){
  const internal=new URL(request.url);internal.pathname='/'+path;
  const result=await gta(new Request(internal,request));
  const headers=new Headers(result.headers);for(const[k,v]of Object.entries(isolatedHeaders))headers.set(k,v);
  return new Response(result.body,{status:result.status,headers});
 }
 if(game==='gta5-webport-vercel'&&path==='deployment-status.json')return response(JSON.stringify({ready:true}),200,{'Content-Type':'application/json','Cache-Control':'no-store'});
 return null;
}

async function rawBody(entry,path,start,end,partial,signal){
 const host=entry.lfsFiles?.includes(path)?'media.githubusercontent.com/media':'raw.githubusercontent.com';
 const target=`https://${host}/${entry.repo}/${entry.sha}/${(entry.directory||'')+path.split('/').map(encodeURIComponent).join('/')}`;
 const upstream=await fetch(target,{headers:{'Accept-Encoding':'identity',...(partial?{Range:`bytes=${start}-${end}`}:{})},signal});
 if(!upstream.ok||!upstream.body){await upstream.body?.cancel();throw new Error('Game asset unavailable');}
 if(!partial)return upstream.body;
 if(upstream.status===206&&upstream.headers.get('Content-Range')===`bytes ${start}-${end}/${entry.files[path]}`)return upstream.body;
 // GitHub raw may ignore Range. Slice its stream without buffering the file.
 if(upstream.status!==200){await upstream.body.cancel();throw new Error('Unexpected upstream range');}
 const reader=upstream.body.getReader();let position=0,done=false;
 return new ReadableStream({async pull(controller){try{while(!done){const chunk=await reader.read();if(chunk.done){done=true;controller.error(new Error('Incomplete upstream asset'));return;}const from=Math.max(0,start-position),to=Math.min(chunk.value.byteLength,end+1-position);position+=chunk.value.byteLength;if(to>from)controller.enqueue(chunk.value.subarray(from,to));if(position>end){done=true;await reader.cancel();controller.close();return;}if(to>from)return;}}catch(e){controller.error(e);}},cancel(reason){done=true;return reader.cancel(reason);}});
}

async function gameAsset(request,url,game,path) {
 const entry=catalog.games[game];if(!entry)return response('Game not found',404);
 if(!path)path=entry.entry||'index.html';
 const special=await specialDownload(request,url,game,path);if(special)return special;
 if(!Object.hasOwn(entry.files,path)) {
  if(Object.hasOwn(entry.files,path+'/index.html'))return Response.redirect(new URL(url.pathname+'/',url),308);
  if(!path.includes('.')&&Object.hasOwn(entry.files,path+'.html'))path+='.html';
  else return response('Game file not found',404);
 }
 const size=entry.files[path],partial=request.headers.has('Range');let start,end;
 try{[start,end]=size===0&&!partial?[0,-1]:parseByteRange(request.headers.get('Range'),size);}catch{return rangeError(size);}
 const headers={'Content-Type':contentType(path),...rangeHeaders(size,start,end,partial),'ETag':`"${entry.sha||'pack-v1'}-${size}"`};
 if(/\.(wasm|js|data)\.br$/.test(path))headers['Content-Encoding']='br';
 if(/\.(wasm|js|data)\.gz$/.test(path))headers['Content-Encoding']='gzip';
 if(request.method==='HEAD')return response(null,partial?206:200,headers);
 if(size===0)return response('',200,headers);
 const body=entry.splitFiles?.[path]
  ?splitStream(entry.splitFiles[path].map(part=>({path:part,size:entry.files[part]})),start,end,(part,a,b,size)=>rawBody(entry,part,a,b,a!==0||b!==size-1,request.signal))
  :entry.mode==='raw'?await rawBody(entry,path,start,end,partial,request.signal):await readPacked(packed.files[game+'/'+path],start,end,request.signal);
 const textFile=/\.(html|js|mjs|css|json)$/.test(path);
 if(!partial&&textFile&&size<8*1024*1024){
  let text=transformGameText(await new Response(body).text(),game,entry,path);
  delete headers['Content-Length'];delete headers.ETag;
  if(path.endsWith('.html')||(entry.files['renpy.wasm']&&/^renpy(?:-pre)?\.js$/.test(path)))headers['Cache-Control']='no-cache';
  return response(text,200,headers);
 }
 const result=response(body,partial?206:200,headers);
 if(!partial&&path.endsWith('.html')){
  result.headers.delete('Content-Length');result.headers.set('Cache-Control','no-cache');
   if(typeof HTMLRewriter==='undefined')return result;
  return new HTMLRewriter().on('head',{element(el){el.prepend(bootstrap(game),{html:true});}}).transform(result);
 }
 return result;
}

export async function migrationRouter(request,env){
 const url=new URL(request.url);
 if(url.pathname.startsWith('/api/player/')||url.pathname.startsWith('/api/admin/')){
  try{return await playerRegistry(request,env);}
  catch(error){console.error('Player registry request failed',error instanceof Error?error.message:String(error));return Response.json({error:'Player service temporarily unavailable.'},{status:503,headers:{'Cache-Control':'no-store'}});}
 }
 if(url.pathname==='/api/battlecats/proxy'){
  // The Battle Cats relay only answers its own site's origin, so the game reaches
  // it through this route. Its own game servers (clock, account, sign-in, events) are forwarded.
  if(request.method!=='POST')return response('Method not allowed',405,{'Allow':'POST'});
  const target=url.searchParams.get('url')||'';
  if(!/^https:\/\/(?:[a-z0-9-]+\.)*ponosgames\.com\/\S*$/.test(target))return response('Unsupported relay target',400,{'Cache-Control':'no-store'});
  const headers=new Headers({'Origin':'https://alexboops.github.io','Content-Type':request.headers.get('Content-Type')||'application/json'});
  for(const name of ['X-Proxy-Method','X-Proxy-Headers'])if(request.headers.has(name))headers.set(name,request.headers.get(name));
  try{
   const upstream=await fetch('https://battlecats-d19.pages.dev/proxy?url='+encodeURIComponent(target),{method:'POST',headers,body:await request.arrayBuffer()});
   const out=new Headers(upstream.headers);for(const name of ['Set-Cookie','Content-Encoding','Content-Length'])out.delete(name);
   return new Response(upstream.body,{status:upstream.status,headers:out});
  }catch(error){console.error('Battle Cats relay failed',error instanceof Error?error.message:String(error));return response('Game service temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname.startsWith('/api/battlecats/wv/')){
  // In-game web pages (licence, news) are public Ponos pages, fetched here so the game's frames stay same-origin
  // with the page that hosts them. They carry the isolation headers, or the isolated page refuses to frame them.
  // Only the game's own domains are fetched, so this is not an open proxy.
  if(!['GET','HEAD'].includes(request.method))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  const rest=url.pathname.slice('/api/battlecats/wv/'.length),host=rest.split('/')[0].toLowerCase(),path=rest.slice(host.length)||'/';
  if(!/^(?:[a-z0-9-]+\.)*ponosgames\.com$/.test(host))return response('Unsupported web page host',400,{'Cache-Control':'no-store'});
  const query=new URLSearchParams(url.search);query.delete('arh');
  try{
   const upstream=await fetch('https://'+host+path+(query.size?'?'+query:''),{headers:{'Accept-Language':request.headers.get('Accept-Language')||'en'}});
   return response(request.method==='HEAD'?null:upstream.body,upstream.status,{'Content-Type':upstream.headers.get('Content-Type')||'text/html; charset=utf-8','Cache-Control':'public, max-age=3600'});
  }catch(error){console.error('Battle Cats web page failed',rest,error instanceof Error?error.message:String(error));return response('Game page temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname.startsWith('/ports/mkw/gamedata/')){
  if(!['GET','HEAD'].includes(request.method))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  const index=mkwParts.findIndex(part=>url.pathname==='/ports/mkw/gamedata/'+part.name);
  if(index<0)return response('Not found',404,{'Cache-Control':'no-store'});
  const size=mkwParts[index].size,partial=request.headers.has('Range');
  let start,end;try{[start,end]=parseByteRange(request.headers.get('Range'),size);}catch{return rangeError(size);}
  if(request.method==='GET'&&!partial)return rangeError(size);
  try{return response(request.method==='HEAD'?null:await mkwStore([index,0,size],start,end,request.signal),partial?206:200,{'Content-Type':'application/octet-stream',...rangeHeaders(size,start,end,partial)});}
  catch(error){console.error('Mario Kart Wii data download failed',mkwParts[index].name,error instanceof Error?error.message:String(error));return response('Game data temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname==='/ports/persona4/disc.iso'){
  if(!['GET','HEAD'].includes(request.method))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  const partial=request.headers.has('Range');
  let start,end;try{[start,end]=parseByteRange(request.headers.get('Range'),personaSize);}catch{return rangeError(personaSize);}
  if(request.method==='GET'&&(!partial||end-start+1>4194304))return rangeError(personaSize);
  try{
   const body=request.method==='HEAD'?null:splitStream(personaParts,start,end,(path,from,to,size)=>personaStore([Number(path),0,size],from,to,request.signal));
   return response(body,partial?206:200,{'Content-Type':'application/octet-stream',...rangeHeaders(personaSize,start,end,partial)});
  }catch(error){console.error('Persona 4 disc download failed',error instanceof Error?error.message:String(error));return response('Game data temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname==='/ports/mksm/ps2web.wasm'||url.pathname==='/ports/mksm/disc.iso'){
  if(!['GET','HEAD'].includes(request.method))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  const disc=url.pathname.endsWith('disc.iso'),size=disc?mksmDiscSize:mksmWasmSize;
  const partial=request.headers.has('Range');
  let start=0,end=size-1;
  if(partial)try{[start,end]=parseByteRange(request.headers.get('Range'),size);}catch{return rangeError(size);}
  // The disc cache asks for 1 MiB blocks; a larger span would hold a worker open too long.
  if(partial&&end-start+1>4194304)return rangeError(size);
  const upstream=disc?'https://mkshaolinmonks.com/disc.iso':`https://mkshaolinmonks.com/v/${mksmBuild}/ps2web.wasm`;
  try{
   const answer=await fetch(upstream,{method:request.method,headers:partial?{Range:`bytes=${start}-${end}`}:{}});
   if(partial?answer.status!==206:answer.status!==200)throw new Error('Upstream HTTP '+answer.status);
   const headers=disc
    ?{'Content-Type':'application/octet-stream','Cache-Control':'no-store',...rangeHeaders(size,start,end,partial)}
    :{'Content-Type':'application/wasm','Cache-Control':'public, max-age=31536000, immutable',...rangeHeaders(size,start,end,partial)};
   return response(request.method==='HEAD'?null:answer.body,partial?206:200,headers);
  }catch(error){console.error('MKSM file failed',url.pathname,error instanceof Error?error.message:String(error));return response('Game files temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname.startsWith('/ports/smo-webport/')){
  if(!['GET','HEAD'].includes(request.method))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  const part=/^\/ports\/smo-webport\/gamedata\/game_(0[0-5])\.data$/.exec(url.pathname);
  if(!part)return null;
  const index=Number(part[1]),size=odysseyParts[index].size;
  let start,end;try{[start,end]=parseByteRange(request.headers.get('Range'),size);}catch{return rangeError(size);}
  const partial=request.headers.has('Range');
  try{return response(request.method==='HEAD'?null:await odysseyStore([index,0,size],start,end,request.signal),partial?206:200,{'Content-Type':'application/octet-stream',...rangeHeaders(size,start,end,partial)});}
  catch(error){console.error('Odyssey data download failed',part[1],error instanceof Error?error.message:String(error));return response('Game data temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname.startsWith('/downloaded-maps/')){
  if(!['GET','HEAD'].includes(request.method))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  // WasmFS joins its backend prefix and absolute map name with two slashes.
  const name=url.pathname.slice('/downloaded-maps/'.length).replace(/^\/+/,''),size=haloMapSizes[name];
  if(!size)return response('Map not found',404);
  let start,end;try{[start,end]=parseByteRange(request.headers.get('Range'),size);}catch{return rangeError(size);}
  const partial=request.headers.has('Range');
  try{
   let body=null;
   if(request.method!=='HEAD'){
    const record=[haloStreamManifest.files.findIndex(file=>file.name===name),0,size];
    for(let attempt=0;attempt<3;attempt++){
     try{body=await haloMapStore(record,start,end,request.signal);break;}
     catch(error){if(attempt===2||request.signal.aborted)throw error;await new Promise(resolve=>setTimeout(resolve,250*2**attempt));}
    }
   }
   return response(body,partial?206:200,{'Content-Type':'application/octet-stream',...rangeHeaders(size,start,end,partial),'Cache-Control':'public, max-age=86400'});
  }catch(e){console.error('Halo map download failed',name,e instanceof Error?e.message:String(e));return response('Map temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname==='/ports/spiderman-psp/api/game'){
  if(!['GET','HEAD'].includes(request.method))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  const start=Number(url.searchParams.get('start')),end=Number(url.searchParams.get('end'));
  if(!url.searchParams.has('start')||!url.searchParams.has('end')||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=spiderSize||end-start+1>4194304)return response('Invalid game range',400);
  try{return response(request.method==='HEAD'?null:await spiderStore([0,0,spiderSize],start,end,request.signal),200,{'Content-Type':'application/octet-stream','Content-Length':String(end-start+1),'Cache-Control':'public, max-age=31536000, immutable'});}
  catch(e){console.error('Spider-Man game download failed',e instanceof Error?e.message:String(e));return response('Download temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 if(url.pathname==='/__migration/health')return Response.json({site:'DillDoe',games:Object.keys(catalog.games),missingSources:catalog.missingSources},{headers:{'Cache-Control':'no-store'}});
 if(url.pathname.startsWith('/halo-mobile/'))return Response.redirect(new URL(url.pathname.replace('/halo-mobile/','/ports/halo-mobile/')+url.search,url),307);
 const match=/^\/ports\/([a-z0-9-]+)(\/.*)?$/.exec(url.pathname);
 if(match){
  if(!match[2])return Response.redirect(new URL(url.pathname+'/'+url.search,url),308);
  const path=cleanPath(match[2]);if(path===null)return response('Invalid game path',400);
  if(!['GET','HEAD'].includes(request.method)&&!(match[1]==='gta5-webport-vercel'&&path==='data/batch'&&request.method==='POST'))return response('Method not allowed',405,{'Allow':'GET, HEAD'});
  try{return await gameAsset(request,url,match[1],path);}catch(e){console.error('Game asset request failed',match[1],path,e instanceof Error?e.message:String(e));return response('Download temporarily unavailable. Please retry.',503,{'Cache-Control':'no-store','Retry-After':'2'});}
 }
 const path=cleanPath(url.pathname);if(path===null)return response('Invalid path',400);
 let source=path||'index.html';if(!source.includes('.'))source+='.html';
 if(catalog.main.includes(source)){
  const assetUrl=new URL(request.url);assetUrl.pathname='/site/'+source;
  const result=await env.ASSETS.fetch(new Request(assetUrl,request));
  const headers=new Headers(result.headers);
  const needsIsolation=catalog.mainIsolation.includes(source);
  if(needsIsolation)for(const[k,v]of Object.entries(isolatedHeaders))headers.set(k,v);
  if(source.endsWith('.html'))headers.set('Cache-Control','no-cache');
  return new Response(result.body,{status:result.status,headers});
 }
 return null;
}
