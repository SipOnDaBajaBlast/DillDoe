import {worldfoxHtml} from './worldfox-loader.mjs';
import {bootstrap,rewriteRootPaths,installGameDownloadGuard} from './migration-paths.mjs';
import {patchFeedPitHtml} from './feed-pit-loader.mjs';
import {gtaRoutingScript} from './gta-static-routing.mjs';
import {patchDeathNoteHtml} from './death-note-loader.mjs';
import {patchPartsLoader} from './parts-loader.mjs';

// Android ports that mount the guest system at /data and read their own APK from it.
const keepsGuestDataTree=new Set(['beach-buggy-racing']);

// Share exactly the same compatibility fixes between static builds and downloads.
export function transformGameText(text,game,entry,path) {
 if(game==='hotline-miami'&&path==='html5game/HotlineMiami.js'){
  const start=text.indexOf('function _AR4(){'),end=text.indexOf('function _PR4(){',start);
  if(start<0||end<start||end-start>2000)throw new Error('Recheck Hotline Miami canvas focus after source changes');
  text=text.slice(0,start)+'function _AR4(){window.focus();var c=document.getElementById(_MW2);if(c)c.focus();_Fq3=true}'+text.slice(end);
 }
 if(game==='worldfox'&&path==='index.html')return worldfoxHtml();
 if(game==='gta5-webport-vercel'&&path.startsWith('data/'))return text;
 // Bump Halo's shell version when its mounted-map paths change, so its
 // service worker offers existing visitors the corrected files.
 if(game==='halo-mobile'&&path==='version.json'){
  const version=JSON.parse(text);
  return JSON.stringify({...version,version:version.version+'-dilldoe-stream2'});
 }
 // Halo's /data paths are virtual WasmFS mount points, not network URLs. The Android ports keep the guest system in
 // a virtual /data tree as well (the APK sits at /data/app/<package>/base.apk), so rebasing those paths turns the
 // engine's own file lookups into URLs: Beach Buggy Racing stops before its first frame without this.
 // OMORI's custom-font plugin already prefixes projectDirectory (/ports/omori); rewriting '/fonts/' doubles it.
 const keepsProjectDirectory=game==='omori'&&path==='js/plugins/YEP_LoadCustomFonts.js';
 if(!keepsGuestDataTree.has(game)&&!keepsProjectDirectory&&!(game==='halo-mobile'&&['app.js','stream-maps.js'].includes(path)))text=rewriteRootPaths(text,game,entry.files,path);
 if(game==='gta5-webport-vercel'&&path.endsWith('/loader.js'))text=text.replace("new Worker(B + '/io_worker.js')","new Worker(B + '/io_worker.js?assets=static-v2')");
 if(game==='gta5-webport-vercel'&&path.endsWith('/io_worker.js')){
  if(!text.includes('const SLICE_BLOCKS = 32;'))throw new Error('Recheck GTA I/O batching before changing its source revision');
  text=text.replace('const SLICE_BLOCKS = 32;','const SLICE_BLOCKS = 128;').replace('128 KB: see startRun','512 KB: fewer range requests; cache block sizes are unchanged');
  text+='\n'+gtaRoutingScript()+'\n('+installGameDownloadGuard.toString()+')();\n';
 }
 // Superliminal and Minion Rush load their game data straight from their GitHub repositories (raw.githubusercontent
 // answers with CORS, which cross-origin isolation accepts), pinned to the commit the catalog lists. The site hosts
 // only their start files, so thousands of asset files stay out of the Pages file budget.
 if(game==='superliminal'&&path==='index.html')text=text.replace(/data-asset-base="[^"]*"/,`data-asset-base="https://raw.githubusercontent.com/${entry.repo}/${entry.sha}/assets/"`);
 // Shader prewarming is only a speed-up. A failed catalog download or a shader that a GPU driver rejects must not
 // stop Unity from starting: skip prewarming and let Unity compile the shaders it needs.
 if(game==='superliminal'&&path==='game-page.js'){
  const anchor="GameShaderPrewarm.prepare().then(startPlayer).catch(function(error){console.error(error);fail('Shader preparation failed. Please reload.');});";
  if(!text.includes(anchor))throw new Error('Superliminal game page changed; recheck shader prewarm fallback');
  text=text.replace(anchor,"GameShaderPrewarm.prepare().then(startPlayer).catch(function(error){console.warn('Shader prewarm skipped: '+error);startPlayer();});");
 }
 if(game==='superliminal'&&path==='game-shader-prewarm.js'){
  const setup="    var start=performance.now(),shaders=new Map();state.preparing=true;";
  const checks="    for(var shader of shaders.values())if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){var message=gl.getShaderInfoLog(shader);state.errors.push(message);throw new Error('Game shader preparation failed: '+message);}\n    for(var program of state.retained)if(!gl.getProgramParameter(program,gl.LINK_STATUS)){var message=gl.getProgramInfoLog(program);state.errors.push(message);throw new Error('Game shader linking failed: '+message);}\n    state.preparing=false;";
  const end="    catalog=null;\n   }\n   return gl;";
  if(!text.includes(checks)||!text.includes(setup)||!text.includes(end))throw new Error('Superliminal shader prewarm changed; recheck fallback');
  text=text.replace(setup,setup+"\n    try{");
  text=text.replace(checks,[
   "    var failure='';",
   "    for(var shader of shaders.values())if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){var message=gl.getShaderInfoLog(shader)||'unknown compile error';state.errors.push(message);if(!failure)failure='Game shader preparation failed: '+message;}",
   "    if(!failure)for(var program of state.retained)if(!gl.getProgramParameter(program,gl.LINK_STATUS)){var message=gl.getProgramInfoLog(program)||'unknown link error';state.errors.push(message);if(!failure)failure='Game shader linking failed: '+message;}",
   "    state.preparing=false;",
   "    if(failure){",
   "     for(var program of state.retained){try{gl.deleteProgram(program);}catch(ignored){}}",
   "     state.retained=[];state.programs=0;",
   "     for(var shader of shaders.values()){try{gl.deleteShader(shader);}catch(ignored){}}",
   "     shaders.clear();",
   "     console.warn('Skipped shader prewarm: '+failure);",
   "     return gl;",
   "    }"
  ].join('\n'));
  text=text.replace(end,"    catalog=null;\n    }catch(error){state.errors.push(String(error&&error.message||error));state.preparing=false;console.warn('Skipped shader prewarm: '+error);}\n   }\n   return gl;");
 }
 // TF2-Web points its loader at the upstream GitHub Pages copy. The site hosts the chunks under /ports/tf2-web/.
 if(game==='tf2-web'&&path==='index.html'){
  const upstream='window.CS_FILES_BASE = "https://alexboops.github.io/TF2-Web/";';
  if(!text.includes(upstream))throw new Error('TF2-Web page changed; recheck its file base');
  text=text.replace(upstream,"window.CS_FILES_BASE = new URL('/ports/tf2-web/', location.href).href;");
 }
 // SCOSW publishes its data and engine only as parts, but asks first whether the whole file exists; this site
 // answers a missing path with its home page and a 200, so the page would load HTML as the engine. Use the parts.
 if(game==='scosw'&&path==='index.html')text=text.replace('const singleDataExists = await checkUrlExists(finalDataUrl);','const singleDataExists = false;').replace('const singleWasmExists = await checkUrlExists(finalCodeUrl);','const singleWasmExists = false;');
  if(game==='minion-rush'&&path==='coi-sw.js')text=patchMinionRushWorker(text,entry);
 if(game==='minion-rush'&&path==='index.html')text=text.replace("if (window.crossOriginIsolated) { sessionStorage.removeItem('coiReloaded'); return; }",
  "if (window.crossOriginIsolated) { sessionStorage.removeItem('coiReloaded'); if (!navigator.serviceWorker.controller) { /* the worker fetches the game data: start once it is in control, or anyway if it cannot be */ window.COI_WAIT = true; var go = function () { if (!window.COI_WAIT) return; window.COI_WAIT = false; if (window.startGame) window.startGame(); }; navigator.serviceWorker.addEventListener('controllerchange', go, { once: true }); reg.catch(go); setTimeout(go, 15000); } return; }");
 if(game==='feed-the-pit'&&path==='feedthepit.js')text=text.replace('`${loadPath}.wasm`','`${loadPath}.wasm?loader=3`');
 if(path.endsWith('.html')){
  if(game==='class-of-09'&&path==='index.html'){
   text=text.replace(new RegExp('https://cdn[.]jsdelivr[.]net/gh/genizy/web-port@[^/]+/class-of-09/','g'),'');
   text=text.replace('fetch(fileParts[index]).then((response) => response.arrayBuffer())','fetch(fileParts[index]).then(response => { if(!response.ok) throw new Error("Game download failed (HTTP "+response.status+")"); return response.arrayBuffer(); })');
   text=text.replace(/document\.body\.appendChild\(renpypre\);\s*document\.body\.appendChild\(renpy\);/,'renpypre.onload = () => document.body.appendChild(renpy);\n                document.body.appendChild(renpypre);');
  }
  if(game==='hotline-miami'&&path==='index.html'){
   text=text.replace("@import url('https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap');",'');
   text=text.replace('<canvas id="canvas"','<canvas id="canvas" tabindex="0"');
   text=text.replace('</head>','<style>body{animation:none!important;transform:none!important}canvas{max-width:100vw;max-height:100vh;width:auto!important;height:auto!important}</style></head>');
  }
  // Dealer's Life fetches its Unity chunks from a jsDelivr copy of its source
  // repository. Serve them from this game's own origin instead.
  if(game==='dealers-life'&&path==='index.html'){
   // rewriteRootPaths above already prefixed "/Build" and "/StreamingAssets" with /ports/dealers-life/.
   // Use the page origin: UnityLoader treats scheme-less asset URLs as relative to the config key
   // ("Build/dl1.json"), which turned /ports/.../dl1.data.unityweb into a 404 under Build/.
   text=text.replace('var ASSET_BASE = "https://fastly.jsdelivr.net/gh/Reeyuki/dealers-life-webport@main/1";','var ASSET_BASE = location.origin;');
   if(/jsdelivr/i.test(text))throw new Error('Dealer’s Life loader changed; recheck its asset base URL');
  }
  if(game==='death-note'&&path==='index.html')text=patchDeathNoteHtml(text,entry);
  if(game==='kindergarten3'&&path==='index.html'){
   if(!text.includes('Promise.all([')||!text.includes('Kindergarten3Port.loader.js'))throw new Error('Kindergarten 3 loader changed; recheck split file loading');
   text=text.replace(/<link\b[^>]*href="TemplateData\/[^"]+"[^>]*>/gi,'');
   text=text.replace('</head>','<style>body{background:#111823;color:#edf4ff}#unity-canvas{display:block;width:100%;height:100%}#loading-text{position:fixed;top:35%;left:5%;width:90%;z-index:3;color:#edf4ff!important;font:24px Arial,sans-serif!important}#unity-loading-bar{position:absolute;bottom:12%;left:15%;width:70%;height:16px;border:1px solid #dcecff;border-radius:8px;overflow:hidden;background:#26354c}#unity-progress-bar-empty,#unity-progress-bar-full{height:100%}#unity-progress-bar-full{background:#72baff;width:0}</style></head>');
   text=text.replace('.then((response) => response.arrayBuffer())','.then((response) => { if (!response.ok) throw new Error("Download failed (HTTP " + response.status + ")"); return response.arrayBuffer(); })');
   text=text.replace(/\}\);\s*<\/script>/,'}).catch(error => { document.getElementById("loading-text").textContent = "Unable to load game files. " + error.message + ". Reload to try again."; console.error(error); });</script>');
  }
  if(game==='yandere-simulator'&&path==='index.html'){
   if(!text.includes('const gameInstance = UnityLoader.instantiate'))throw new Error('Yandere loader changed; recheck disc data setup');
   text=text.replace('const gameInstance = UnityLoader.instantiate','window.dataUrll = dataUrl;\n            const gameInstance = UnityLoader.instantiate');
   text=text.replace('</div>LOADING...</div>','</div>');
  }
  if(game==='gta5-webport-vercel')text=text.replace(/(src=["'])([^"']+\.js)(["'])/g,(whole,start,url,end)=>/^https?:|^\/\//.test(url)?whole:start+url+'?assets=static-v2'+end);
  // The JSON redirect for game data would otherwise send Build/tabs.json to
  // the secondary origin, so TABS reads the same config from a .txt copy.
  if(game==='tabs'&&path==='index.html'){
   if(!text.includes('UnityLoader.instantiate("gameContainer", "Build/tabs.json")'))throw new Error('TABS loader changed; recheck its Unity config path');
   text=text.replace('UnityLoader.instantiate("gameContainer", "Build/tabs.json")','UnityLoader.instantiate("gameContainer", "Build/tabs.txt")');
  }
  // Buy the Game's cutscenes are ~6 GB of Git LFS video that cannot fit on
  // Pages, so stream them from this fork instead of copying them at build time.
  if(game==='buy-the-game-i-have-a-gun'&&path==='index.html'){
   const streamingAssets=`https://media.githubusercontent.com/media/${entry.repo}/${entry.sha}/StreamingAssets`;
   if(!text.includes('streamingAssetsUrl: "StreamingAssets"'))throw new Error('Buy the Game loader changed; recheck its streaming assets URL');
   text=text.replace('streamingAssetsUrl: "StreamingAssets"',`streamingAssetsUrl: ${JSON.stringify(streamingAssets)}`);
  }
  if(game==='feed-the-pit')text=patchFeedPitHtml(text,entry);
  // Smash Bros uses the dead rawcdn.githack copy of EmulatorJS and links two missing local stylesheets.
  // The official EmulatorJS CDN sends CORS and CORP headers, so it works under cross-origin isolation.
  if(game==='super-smash-bros-n64-html'&&path==='index.html'){
   if(!text.includes('https://rawcdn.githack.com/ethanaobrien/emulatorjs/main/data/'))throw new Error('Smash loader changed; recheck its EmulatorJS source');
   text=text.replaceAll('https://rawcdn.githack.com/ethanaobrien/emulatorjs/main/data/','https://cdn.emulatorjs.org/stable/data/');
   text=text.replace(/<link\b[^>]*href="assets\/(?:index\.min|modal)\.css"[^>]*>\s*/gi,'');
   text=text.replace('<div style="width:1500px;height:600px;max-width:100%">','<div style="width:100vw;height:100vh">');
   text=text.replace('</head>','<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}</style></head>');
  }
  // TABS and FNAF: Into the Pit ship their big Unity files as numbered parts. The
  // original loader stopped at a Cache Storage quota error and held every part in
  // memory at once; stream the parts and make the cache optional instead.
  if(game==='tabs'&&path==='index.html')text=patchPartsLoader(text,{cacheName:'tabs-cache',totalLabel:'1746.00'});
  if(game==='fnaf-into-the-pit'&&path==='index.html')text=patchPartsLoader(text,{cacheName:'intothepit-cache',totalLabel:'645.25'});
  text=text.replace(/<base\b[^>]*>/gi,'');
  if(entry.files['renpy.wasm'])text=text.replace(/(src=["'])(renpy(?:-pre)?\.js)(["'])/g,'$1$2?paths=2$3');
  const inject=bootstrap(game)+(game==='gta5-webport-vercel'?'<script>'+gtaRoutingScript()+'</script>':'');
  text=/<head\b[^>]*>/i.test(text)?text.replace(/<head\b[^>]*>/i,m=>m+inject):inject+text;
 }
 return text;
}

// Minion Rush's service worker serves its cache from this site; the files it downloads (index.wasm/data and their .gz,
// everything under assets/) come from the pinned GitHub commit instead of this origin.
function patchMinionRushWorker(text,entry){
 const raw=`https://raw.githubusercontent.com/${entry.repo}/${entry.sha}/`;
 const helper=`const DD_RAW=${JSON.stringify(raw)};const DD_SCOPE=new URL('./',self.location.href).href;
function ddSource(url){const s=String(url);if(!s.startsWith(DD_SCOPE))return s;const rel=s.slice(DD_SCOPE.length).split('#')[0].split('?')[0];return /^(assets\\/|index\\.(wasm|data)(\\.gz)?$)/.test(rel)?DD_RAW+rel:s;}
function ddPass(req){const s=ddSource(req.url);if(s===req.url)return fetch(req);const h={};if(req.headers.has('range'))h.Range=req.headers.get('range');return fetch(s,{headers:h});}
`;
 const out=text
  .replace("r = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts));","r = await fetch(ddSource(url), Object.assign({ credentials: 'same-origin' }, opts));")
  .replace("const job = fetch(u, { credentials: 'same-origin' })","const job = fetch(ddSource(u), { credentials: 'same-origin' })")
  .replace("e.respondWith(cacheFirst(ASSETS, req).catch(() => fetch(req)));","e.respondWith(cacheFirst(ASSETS, req).catch(() => ddPass(req)));")
  .replace("return e.respondWith(gameFirst(req).catch(() => fetch(req)));","return e.respondWith(gameFirst(req).catch(() => ddPass(req)));")
  .replace("e.respondWith(fetch(req).then(isolate).catch(() => fetch(req)));","e.respondWith(ddPass(req).then(isolate).catch(() => ddPass(req)));")
  .replace("return isolate(await fetch(req));","return isolate(await ddPass(req));");
 return helper+out;
}

