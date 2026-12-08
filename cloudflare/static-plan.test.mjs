import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {staticPlan,STATIC_LIMIT,isSecondaryFile,isSecondaryGameFile,mediaExtension,matchesAnyRoute,EXTRA_ORIGIN,PRIMARY_BUDGET,SECONDARY_LIMIT} from './lib/static-plan.mjs';
import {transformGameText} from './lib/game-text.mjs';
const catalog=JSON.parse(fs.readFileSync(new URL('./lib/game-catalog.json',import.meta.url)));
test('every game file is static or explicitly retains a function route',()=>{
 const plan=staticPlan(catalog);
 for(const[name,game]of Object.entries(plan.games)){
  assert.equal(game.files.length+game.large.length,Object.keys(catalog.games[name].files).length);
  for(const file of game.files)assert.ok(catalog.games[name].files[file]<=STATIC_LIMIT);
  for(const file of game.large)assert.ok(plan.routes.includes(encodeURI('/ports/'+name+'/'+file))||plan.routes.includes('/ports/'+name+'/*'));
 }
 // The plan decides which origin publishes each file, so its totals are the ones the build enforces. Counting the
 // catalog raw would double-count the media the plan moves to the data origin and fail while both origins still fit.
 assert.ok(plan.primaryFiles<=PRIMARY_BUDGET);
 assert.ok(plan.secondaryFiles<=plan.secondaryLimit);
 assert.ok(plan.routes.length<=100);
 // Thousands of GTA shaders and Hit & Run textures must bypass functions.
 assert.equal(plan.routes.some(p=>p==='/ports/*'),false);
 assert.equal(plan.games['kisakcodfork1'].large.length,0);
 assert.ok(plan.routes.includes('/ports/gta5-webport-vercel/data/*'));
 assert.ok(plan.games.omori.secondaryFiles.includes('audio/bgm/002_White_Space.m4a') || plan.games.omori.secondaryFiles.some(file=>file.startsWith('audio/')&&file.endsWith('.m4a')));
 assert.ok(plan.games.omori.secondaryFiles.includes('asset-manifest.json'));
 for(const[name,game]of Object.entries(plan.games))assert.ok(!game.secondaryFiles.some(file=>/\.(html|js|mjs|png|webp|jpg|ogg|mp3|wasm)$/.test(file)&&name!=='worldfox'&&!(name==='gta5-webport-vercel'&&file.startsWith('data/'))));
});
test('reviewed WorldBox runtime stays entirely on the separate game origin',()=>{
 const game=staticPlan(catalog).games.worldfox;
 assert.deepEqual(game.secondaryFiles,game.files);
 assert.equal(game.large.length,0);
 const wrapper=fs.readFileSync(new URL('../games/WorldBox.html',import.meta.url),'utf8');
 assert.ok(wrapper.includes("frame.src='https://dilldoe-gamefiles.pages.dev/ports/worldfox/'"));
 assert.ok(wrapper.includes("frame.sandbox='allow-scripts allow-same-origin allow-pointer-lock'"));
});

test('static and dynamic text retain game scoping and RenPy filesystem paths',()=>{
 const entry={files:{'index.html':100,'assets/game.js':100,'renpy.wasm':100}};
 const html=transformGameText('<html><head></head><script src="/assets/game.js"></script></html>','example',entry,'index.html');
 assert.ok(html.includes('src="/ports/example/assets/game.js"'));
 assert.ok(html.includes('window.fetch'));
 const renpy='FS.mkdir("/game"); fetch("/renpy.wasm")';
 assert.equal(transformGameText(renpy,'example',entry,'renpy.js'),renpy);
 const gtaData='{"path":"/data/a.rpf"}';
 assert.equal(transformGameText(gtaData,'gta5-webport-vercel',entry,'data/example.json'),gtaData);
 const haloData="const dataRoot='/data/streamed';";
 assert.equal(transformGameText(haloData,'halo-mobile',entry,'stream-maps.js'),haloData);
 assert.equal(JSON.parse(transformGameText('{"version":"test"}','halo-mobile',entry,'version.json')).version,'test-dilldoe-stream2');
 const yandere=transformGameText('<html><head><base href="https://invalid.example/"></head><script>const gameInstance = UnityLoader.instantiate("game",{});</script></html>','yandere-simulator',catalog.games['yandere-simulator'],'index.html');
 assert.ok(!yandere.includes('https://invalid.example/'));
 assert.ok(yandere.includes('window.dataUrll = dataUrl;'));
});
// Media only moves with a redirect, so the files the build sends to the data origin have to equal the files the budget
// takes off the main origin. A mismatch would either overflow a deployment or leave a redirect pointing at nothing.
test('media moved to the data origin is counted exactly once',()=>{
 const plan=staticPlan(catalog);
 let moved=0;
 for(const [game,extensions]of plan.mediaMoves){
  const patterns=new Set(extensions);
  moved+=plan.games[game].files.filter(file=>!isSecondaryGameFile(game,file)&&patterns.has(mediaExtension(file))).length;
 }
 assert.ok(plan.mediaMoves.size>0);
 assert.equal(moved,plan.movedFiles);
 assert.ok(plan.primaryFiles<=PRIMARY_BUDGET);
 assert.ok(plan.secondaryFiles<=SECONDARY_LIMIT);
});
test('the main origin total is the catalog split minus the media it moved away',()=>{
 const plan=staticPlan(catalog);
 let expected=0;
 for(const [game,entry]of Object.entries(plan.games)){
  expected+=entry.files.length-entry.secondaryFiles.length;
  if((catalog.games[game].entry||'index.html')!=='index.html')expected++;
 }
 assert.equal(expected-plan.movedFiles,plan.primaryFiles);
});
test('a file a Function serves is never moved to the data origin',()=>{
 // A Pages Function answers before _redirects is consulted, so a redirect would never run for these files.
 const plan=staticPlan(catalog);
 assert.ok(plan.routes.includes('/relay/*'));
 for(const [game,extensions]of plan.mediaMoves)
  for(const extension of extensions)
   for(const file of plan.games[game].files.filter(candidate=>mediaExtension(candidate)===extension))
    assert.equal(matchesAnyRoute('/ports/'+game+'/'+file,plan.routes),false,game+'/'+file+' is served by a Function');
});
test('images stay on the main origin so a canvas is never tainted',()=>{
 const painted=['png','jpg','jpeg','webp','gif','svg','ico','tga','bmp','avif'];
 for(const extensions of staticPlan(catalog).mediaMoves.values())
  for(const extension of extensions)assert.equal(painted.includes(extension.toLowerCase()),false,extension+' cannot be drawn cross-origin');
});
test('moved media never reuses a data-file extension',()=>{
 for(const extensions of staticPlan(catalog).mediaMoves.values())
  for(const extension of extensions)assert.equal(isSecondaryFile('asset.'+extension),false,extension+' already has a global redirect');
});
test('a game that only fits after its media move still publishes',()=>{
 const tiny={games:{tiny:{entry:'index.html',files:{'index.html':10,'audio/a.ogg':10,'audio/b.ogg':10}}},missingSources:[]};
 const plan=staticPlan(tiny,2,0);
 assert.deepEqual(plan.mediaMoves.get('tiny'),new Set(['ogg']));
 assert.equal(plan.primaryFiles,1);
 assert.equal(plan.secondaryFiles,2);
});
test('hand-built ports are embedded from their own origin',()=>{
 // They are fetched by absolute URL, so a page still pointing at the game-files origin would load them from a
 // project that no longer publishes them.
 const dirs=fs.readdirSync(new URL('./extra-game-ports/',import.meta.url)).filter(name=>/^[a-z0-9-]+$/.test(name));
 assert.ok(dirs.length>0);
 const pages=fs.readdirSync(new URL('../games/',import.meta.url)).filter(file=>file.endsWith('.html'))
  .map(file=>fs.readFileSync(new URL('../games/'+file,import.meta.url),'utf8'));
 for(const name of dirs){
  assert.equal(pages.some(page=>page.includes('dilldoe-gamefiles.pages.dev/ports/'+name)),false,name+' still embeds the game-files origin');
  assert.ok(pages.some(page=>page.includes(EXTRA_ORIGIN+'/ports/'+name)),name+' has no page embedding '+EXTRA_ORIGIN);
  assert.ok(fs.existsSync(new URL('./extra-game-ports/'+name+'/index.html',import.meta.url)),name+' has no index.html to open');
 }
});
