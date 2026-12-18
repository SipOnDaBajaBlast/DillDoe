import {migrationRouter} from './lib/migration-router.mjs';
import {handleRelay} from './lib/relay.mjs';
import {POLLING_RELAY_CLIENT} from './lib/roblox-polling-client.mjs';
import {handleWisp,isolateWebbloxPage,WEBBLOX_PAGES,WISP_PATH} from './lib/wisp.mjs';
import {createReleaseStore,parseByteRange} from './lib/release-store.mjs';

const ROBLOX_PREFIX='/ports/roblox-march-2007/';
const OLD_ORIGIN='https://desktop-33lh8ah.tail4210dd.ts.net';
const OLD_SOCKET='wss://desktop-33lh8ah.tail4210dd.ts.net';
const NEW_ORIGIN='https://dilldoe-games.pages.dev';
const NEW_SOCKET='wss://dilldoe-games.pages.dev';

/* Project Sekai 6.1.6 browser game files: the Brotli-compressed files (index.wasm.br 132 MB, index.data.br 170 MB)
 * live in the pjsk-616-v1 GitHub release. The game page is served from another origin, so this route streams them
 * with CORS headers; the page decompresses them in the browser. GitHub release assets send no CORS headers, so the
 * browser cannot read them directly. */
const PJSK_FILES=[
 {name:'index.wasm',asset:'index.wasm.br',size:132691288,raw:1071924207},
 {name:'index.data',asset:'index.data.br',size:169620808,raw:629519103},
];
const pjskStore=createReleaseStore('https://github.com/SipOnDaBajaBlast/DillDoe/releases/download/pjsk-616-v1/',PJSK_FILES);
const PJSK_CORS={'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'Content-Length, Content-Range, X-Original-Content-Length','Cross-Origin-Resource-Policy':'cross-origin'};
export async function servePjskFile(request){
 const name=new URL(request.url).pathname.slice('/api/pjsk-616/'.length);
 const index=PJSK_FILES.findIndex(entry=>entry.name===name);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...PJSK_CORS,'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS','Access-Control-Allow-Headers':'Range','Access-Control-Max-Age':'86400'}});
 if(index<0)return new Response('Not found',{status:404,headers:{...PJSK_CORS,'Cache-Control':'no-store'}});
 const entry=PJSK_FILES[index];
 if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Method not allowed',{status:405,headers:{...PJSK_CORS,'Allow':'GET, HEAD, OPTIONS','Cache-Control':'no-store'}});
 let start=0,end=entry.size-1,partial=false;
 if(request.headers.has('Range')){try{[start,end]=parseByteRange(request.headers.get('Range'),entry.size);partial=true;}catch{return new Response('Invalid byte range',{status:416,headers:{...PJSK_CORS,'Content-Range':'bytes */'+entry.size,'Cache-Control':'no-store'}});}}
 try{
  const body=request.method==='HEAD'?null:await pjskStore([index,0,entry.size],start,end,request.signal);
  const headers={...PJSK_CORS,'Content-Type':'application/octet-stream','Content-Length':String(end-start+1),'X-Original-Content-Length':String(entry.raw),'Cache-Control':'public, max-age=31536000, immutable'};
  if(partial){headers['Content-Range']=`bytes ${start}-${end}/${entry.size}`;headers.Vary='Range';}
  return new Response(body,{status:partial?206:200,headers});
 }catch(error){
  console.error('Project Sekai file download failed',name,error instanceof Error?error.message:String(error));
  return new Response('Project Sekai files temporarily unavailable. Please retry.',{status:503,headers:{...PJSK_CORS,'Cache-Control':'no-store','Retry-After':'2'}});
 }
}

/* The server browser used to turn the first slow or failed room-list request
 * into "relay is offline". It polls every couple of seconds, so give the
 * relay more time and only call it offline after repeated failures. */
export function patchRobloxText(text){
 return text
  .replace(/window\.RBLX_RELAY_URL\s*=\s*['"][^'"]*['"];/,"window.RBLX_RELAY_URL = location.origin + '/relay';")
  .replace('setTimeout(function () { controller.abort(); }, 5000)',
           'setTimeout(function () { controller.abort(); }, 12000)')
  .replace("setStatus(els.sbStatus, '');", "state.roomFails = 0; setStatus(els.sbStatus, '');")
  .replace("setStatus(els.sbStatus, 'Multiplayer relay is offline. Play Solo still works.');",
           "state.roomFails = (state.roomFails || 0) + 1;\n" +
           "          setStatus(els.sbStatus, state.roomFails >= 4\n" +
           "            ? 'Multiplayer relay is offline. Play Solo still works.'\n" +
           "            : 'Relay is not responding. Retrying…');")
  .replace('<script src="js/netconfig.js"></script>','<script src="js/polling-relay.js"></script>\n<script src="js/netconfig.js"></script>')
  .replaceAll(OLD_SOCKET,NEW_SOCKET)
  .replaceAll(OLD_ORIGIN,NEW_ORIGIN);
}

const PATCHABLE=/text|javascript|json|xml|html|css/i;

/* The game files are patched after the static asset is read, so the asset's
 * own ETag describes the unpatched bytes. Reusing it let a browser revalidate
 * against the old file, get a 304 and keep running a stale script. Tag the
 * patched text ourselves and answer conditional requests from that tag. */
function textTag(text){
 let hash=0x811c9dc5;
 for(let i=0;i<text.length;i++){
  hash^=text.charCodeAt(i);
  hash=Math.imul(hash,0x01000193);
 }
 return 'W/"'+(hash>>>0).toString(16)+'-'+text.length.toString(16)+'"';
}

export async function serveRoblox(request,env){
 const path=new URL(request.url).pathname;
 if(path===ROBLOX_PREFIX+'web/js/polling-relay.js'){
  return new Response(POLLING_RELAY_CLIENT,{headers:{'content-type':'text/javascript; charset=utf-8','cache-control':'no-cache'}});
 }
 if(request.method!=='GET')return env.ASSETS.fetch(request);
 const headers=new Headers(request.headers);
 headers.delete('if-none-match');
 headers.delete('if-modified-since');
 const response=await env.ASSETS.fetch(new Request(request,{headers}));
 const type=response.headers.get('content-type')||'';
 if(!(PATCHABLE.test(type)||/\.(?:js|html|json|css|txt|xml)$/i.test(path)))return response;
 const text=patchRobloxText(await response.text());
 const tag=textTag(text);
 const out=new Headers(response.headers);
 out.delete('content-length');
 out.delete('content-encoding');
 out.delete('last-modified');
 out.set('cache-control','no-cache');
 out.set('etag',tag);
 const csp=out.get('content-security-policy');
 if(csp)out.set('content-security-policy',patchRobloxText(csp));
 if(response.status===200&&request.headers.get('if-none-match')===tag){
  return new Response(null,{status:304,statusText:'Not Modified',headers:out});
 }
 return new Response(text,{status:response.status,statusText:response.statusText,headers:out});
}

export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 if(path==='/relay'||path.startsWith('/relay/'))return handleRelay(request,env);
 // Webblox (/blox/) reaches Roblox's APIs through this Roblox-only Wisp relay.
 // cloudflare:sockets is loaded lazily so Node tests can still import this file.
 if(path===WISP_PATH.slice(0,-1)||path.startsWith(WISP_PATH))return handleWisp(request,(await import('cloudflare:sockets')).connect);
 if(WEBBLOX_PAGES.has(path))return isolateWebbloxPage(await env.ASSETS.fetch(request));
 // Roblox's source files live in the retained game manifest, so rewrite them
 // before the migration router resolves the static asset.
 if(path.startsWith(ROBLOX_PREFIX))return serveRoblox(request,env);
 if(path.startsWith('/api/pjsk-616/'))return servePjskFile(request);
 const result=await migrationRouter(request,env);
 if(result)return result;
 return env.ASSETS.fetch(request);
}};
