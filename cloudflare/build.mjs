import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {buildGamePages} from '../vercel/game-pages.mjs';
import {localizeThumbnails} from './lib/localize-thumbnails.mjs';
import {buildStaticGames} from './static-games.mjs';
import {installGameDownloadGuard} from './lib/migration-paths.mjs';
import {patchSiteHtml} from './lib/parts-loader.mjs';
import {finalizeBuild} from './finalize-build.mjs';
import {staticFingerprint,validateBaseline} from './lib/static-build-state.mjs';
import {needsGameIsolation} from './lib/isolation-page.mjs';
import {removedMainRedirects,removedRemoteRedirects,removedMainPages,removedExtraPages,writeRemovedPages} from './lib/removed-games.mjs';
import {STATIC_ORIGIN,EXTRA_ORIGIN,SECONDARY_PUBLIC_PORTS} from './lib/static-plan.mjs';
import {WEBSITE_EXTENSION} from './lib/site-files.mjs';
const project=process.cwd(),output=path.join(project,'dist');
// These legacy fallback ports are large enough that their files belong on the
// static-data origin. The main site keeps small redirects so their game URLs
// and wrappers still work. The list lives with the static plan, which has to
// budget room for those files on that deployment.
const publicRoot=path.join(project,'public');
if(path.resolve(output)!==path.resolve(project,'dist')||path.dirname(output)!==project)throw new Error('Unsafe build directory');
// Some standalone ports set <base href> to their asset host (jsDelivr or GitHub).
// Root-relative site assets would load from that host, so write them with this
// page's own origin instead.
function originSafeTags(tags){
 const literal=JSON.stringify(tags).replace(/<\//g,'<\\/');
 return `<script>(function(){var o=location.origin;document.write(${literal}.replace(/(href|src)="\\//g,function(m,a){return a+'="'+o+'/'}))})();</script>`;
}
function addPlayerGate(html){
 if(html.includes('/assets/player-gate.js'))return html;
 let script='<script src="/assets/player-gate.js?v=7" defer></script>';
 if(/<base\b/i.test(html))script=originSafeTags(script);
 return /<\/body\s*>/i.test(html)?html.replace(/<\/body\s*>/i,script+'</body>'):html+script;
}
// The theme is picked on the library page, and every other page has to paint
// with it too: game wrappers, redirect pages and the rest. games.html keeps
// its own hand-tuned per-theme styles, and players-admin is admin-only.
function addSiteTheme(html){
 if(html.includes('/assets/site-theme.css'))return html;
 let tags='<link rel="stylesheet" href="/assets/site-theme.css?v=6"><script src="/assets/site-theme.js?v=3"></script>';
 if(/<base\b/i.test(html))tags=originSafeTags(tags);
 return /<\/head\s*>/i.test(html)?html.replace(/<\/head\s*>/i,tags+'</head>'):tags+html;
}
// The popunder belongs on the home page and the game library only. Game files
// under games/, blox/ and ports/, the sandboxed ad frames under ads/ and every
// other page never load it, so no click inside a game can open an ad.
function addPopunder(html){
 if(html.includes('/assets/popunder.js'))return html;
 let tag='<script src="/assets/popunder.js?v=2"></script>';
 if(/<base\b/i.test(html))tag=originSafeTags(tag);
 return /<\/head\s*>/i.test(html)?html.replace(/<\/head\s*>/i,tag+'</head>'):html;
}
await fs.rm(output,{recursive:true,force:true});
await fs.mkdir(output,{recursive:true});
await fs.cp(publicRoot,output,{recursive:true,filter:source=>{
 const relative=path.relative(publicRoot,source).split(path.sep).join('/');
 return !SECONDARY_PUBLIC_PORTS.some(port=>relative===`ports/${port}`||relative.startsWith(`ports/${port}/`));
}});
const catalog=JSON.parse(await fs.readFile('lib/game-catalog.json','utf8'));
const hosts=JSON.parse(await fs.readFile('lib/embed-hosts.json','utf8'));
const rewrite=text=>text.replace(/https?:\/\/([a-z0-9.-]+\.vercel\.app)\/*/gi,(whole,host)=>catalog.games[hosts[host]]?'/ports/'+hosts[host]+'/':whole).replace(/(["'])\/halo-mobile\//g,'$1/ports/halo-mobile/');
const repository=path.resolve(project,'..');
if(await fs.stat(path.join(repository,'games.html')).catch(()=>null)){
 const tracked=execFileSync('git',['ls-files','-z'],{cwd:repository,encoding:'utf8',maxBuffer:256*1024*1024}).split('\0').filter(Boolean);
 // Read the editable website from the repository root on every build.
 const siteFiles=tracked.filter(file=>!file.split('/').some(part=>part.startsWith('.'))&&!file.startsWith('cloudflare/')&&!/^(README[^/]*|vercel\.json)$/.test(file)&&!file.endsWith('.test.mjs')&&(file==='ads.txt'||WEBSITE_EXTENSION.test(file)));
 for(const file of catalog.main){
  if(siteFiles.includes(file))continue;
  const target=path.resolve(output,file);if(!target.startsWith(output+path.sep))throw new Error('Unsafe website path');
  await fs.unlink(target).catch(e=>{if(e.code!=='ENOENT')throw e;});
 }
 for(const file of siteFiles){
  const target=path.join(output,file);await fs.mkdir(path.dirname(target),{recursive:true});
  if(file.endsWith('.html')){
   let text=rewrite(await fs.readFile(path.join(repository,file),'utf8'));
   text=patchSiteHtml(file,text);
   if(file.startsWith('games/')){
    let headTags='<script src="/assets/game-download-guard.js?v=1"></script><script src="/assets/game-embed.js?v=3" defer></script>';
    if(/<base\b/i.test(text))headTags=originSafeTags(headTags);
    text=text.replace(/<head\b[^>]*>/i,head=>head+headTags);
   }
   // /blox/ is Webblox's engine host, embedded by games/Webblox.html (which
   // keeps the gate), like the /ports/ game files.
   // ads/ pages run inside sandboxed ad frames on the game pages and must stay bare.
   if(file!=='players-admin.html'&&!file.startsWith('blox/')&&!file.startsWith('ads/'))text=addPlayerGate(text);
   if(file!=='players-admin.html'&&file!=='games.html'&&!file.startsWith('blox/')&&!file.startsWith('ads/'))text=addSiteTheme(text);
   if(file==='index.html'||file==='games.html')text=addPopunder(text);
   if(needsGameIsolation(file,text)){
    if(!catalog.mainIsolation.includes(file))catalog.mainIsolation.push(file);
    text=text.replace(/<iframe\b([^>]*)>/gi,(whole,attrs)=>/\ballow=/.test(attrs)?whole:'<iframe'+attrs+' allow="cross-origin-isolated; fullscreen; autoplay; gamepad" allowfullscreen>');
   }
   await fs.writeFile(target,text);
  }else await fs.copyFile(path.join(repository,file),target);
 }
}
await localizeThumbnails(output);
await buildGamePages(output);
// Pages keeps removed files in its edge cache, so each old Rocket URL gets a redirect page in every upload.
await writeRemovedPages(output,removedMainPages);
await fs.mkdir(path.join(output,'assets'),{recursive:true});
await fs.writeFile(path.join(output,'assets','game-download-guard.js'),'('+installGameDownloadGuard.toString()+')();');
const baseline=process.env.FAST_WEBSITE_BUILD==='1'?validateBaseline(JSON.parse(await fs.readFile('.static-build/baseline.json','utf8')),await staticFingerprint()):null;
let staticGames;
if(baseline){
 await fs.writeFile(path.join(output,'static-game-report.json'),JSON.stringify(baseline.report,null,2));
 await fs.writeFile(path.join(output,'_redirects'),baseline.redirects);
 staticGames={staticFiles:baseline.report.staticFiles};
 console.log('Reusing '+Object.keys(baseline.gameManifest).length+' existing game assets; no game downloads or rebuild.');
}else {
 staticGames=await buildStaticGames(output,catalog);
 const extraPorts=path.join(project,'extra-game-ports');
 const extraOutput=path.resolve('dist-games2');
 // The hand-built ports publish from their own Pages project: they are fetched by absolute URL, so the static plan
 // cannot redistribute them, and keeping them here is what left the game-files origin near its file cap.
 if(extraOutput!==path.join(project,'dist-games2'))throw new Error('Unsafe extra game output');
 await fs.rm(extraOutput,{recursive:true,force:true});
 const extraSamples={};
 const extraPortNames=(await fs.readdir(extraPorts).catch(()=>[])).filter(name=>{
  if(!/^[a-z0-9-]+$/.test(name))throw new Error('Invalid extra game port name: '+name);
  return true;
 });
 if(extraPortNames.length)await fs.mkdir(path.join(extraOutput,'ports'),{recursive:true});
 for(const name of extraPortNames){
  const source=path.join(extraPorts,name),target=path.join(extraOutput,'ports',name);
  // A wrapper points at /ports/<name>/, so a port without an index.html would frame a 404.
  if(!(await fs.stat(path.join(source,'index.html')).catch(()=>null))?.isFile())throw new Error('Extra game port has no index.html: '+name);
  const stat=await fs.lstat(source);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('Extra game port must be a regular directory: '+name);
  await fs.cp(source,target,{recursive:true,filter:async file=>{
   const entry=await fs.lstat(file);
   if(entry.isSymbolicLink())throw new Error('Extra game port contains a symbolic link: '+file);
   return true;
  }});
  // One nested file per port, so the live check can prove a real file is forwarded and not only the directory.
  for(const relative of await fs.readdir(source,{recursive:true})){
   const candidate=path.join(target,relative);
   if(relative==='index.html'||!(await fs.stat(candidate).catch(()=>null))?.isFile())continue;
   extraSamples[name]=relative.split(path.sep).join('/');
   break;
  }
 }
 if(extraPortNames.length){
  // The same isolation and CORS contract as the other game origin, without its pre-compressed runtime rules: the
  // hand-built ports ship raw files, including real .gz archives that the browser must download untouched.
  await fs.writeFile(path.join(extraOutput,'_headers'),staticGames.extraHeaders);
  await fs.writeFile(path.join(extraOutput,'404.html'),'<!doctype html><title>Game file not found</title><p>This game file is unavailable. Please return to the game library.</p>');
  // Removed games go back to the library: a redirect page replaces the cached port, and rules send the rest there.
  await fs.writeFile(path.join(extraOutput,'_redirects'),removedRemoteRedirects.join('\n')+'\n');
  await writeRemovedPages(extraOutput,removedExtraPages);
  // Bookmarks, cached pages and the previous release's wrappers still point at the game-files origin, so forward the
  // whole port instead of keeping a second copy of every file. Nothing 404s while the new wrappers roll out.
  await fs.writeFile(path.join(path.resolve('dist-games'),'_redirects'),[...removedRemoteRedirects,...extraPortNames.flatMap(name=>[`/ports/${name} ${EXTRA_ORIGIN}/ports/${name}/ 302`,`/ports/${name}/* ${EXTRA_ORIGIN}/ports/${name}/:splat 302`])].join('\n')+'\n');
 }
 const staticReport=JSON.parse(await fs.readFile(path.join(output,'static-game-report.json'),'utf8'));
 staticReport.extraPorts={origin:EXTRA_ORIGIN,names:extraPortNames,samples:extraSamples};
 await fs.writeFile(path.join(output,'static-game-report.json'),JSON.stringify(staticReport,null,2));
}
const overflow=path.resolve('dist-games');
for(const name of SECONDARY_PUBLIC_PORTS){
 const source=path.join(publicRoot,'ports',name),target=path.join(overflow,'ports',name);
 await fs.mkdir(path.dirname(target),{recursive:true});
 await fs.cp(source,target,{recursive:true});
}
const redirectFile=path.join(output,'_redirects');
const existingRedirects=await fs.readFile(redirectFile,'utf8');
const publicRedirects=(await Promise.all(SECONDARY_PUBLIC_PORTS.map(async name=>{
 const rules=[`/ports/${name} ${STATIC_ORIGIN}/ports/${name}/ 302`];
 const entries=await fs.readdir(path.join(publicRoot,'ports',name),{withFileTypes:true}).catch(()=>[]);
 const files=entries.filter(entry=>entry.isFile()).map(entry=>entry.name);
 for(const file of files)rules.push(`/ports/${name}/${file} ${STATIC_ORIGIN}/ports/${name}/${file} 302`);
 rules.push(`/ports/${name}/* ${STATIC_ORIGIN}/ports/${name}/:splat 302`);
 return rules;
}))).flat();
// Removed-game rules stay first, and identical lines are dropped so a fast publish does not stack copies of the baseline.
await fs.writeFile(redirectFile,[...new Set([...removedMainRedirects,...publicRedirects,...existingRedirects.split('\n')].filter(Boolean))].join('\n')+'\n');
await fs.mkdir(path.join(output,'__migration'),{recursive:true});
await fs.writeFile(path.join(output,'__migration','health'),JSON.stringify({site:'DillDoe',games:Object.keys(catalog.games),missingSources:catalog.missingSources,staticFiles:staticGames.staticFiles}));
await finalizeBuild(output,catalog,{baseline});

