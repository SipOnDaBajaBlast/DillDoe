// Entry for everything under /api/clashroyale/ on the main site: the Clash Royale web port's account API (clans, saves,
// TV Royale, results) and its multiplayer relay. Both are adapted from TS-DEV-DEBUG-V2/ClashRoyaleWebportServer-
// (public domain) to run on this site's existing D1 database (PLAYER_DB) instead of R2 + Durable Objects.
import {onRequest as api} from './clash-royale-api.mjs';
import {d1Bucket} from './clash-royale-d1.mjs';
import {relayApi,relayService} from './clash-royale-relay.mjs';

const BASE='/api/clashroyale/';
const json=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});

export async function handleClashRoyale(request,env,ctx){
  const path=new URL(request.url).pathname;
  if(path!=='/api/clashroyale'&&!path.startsWith(BASE))return json({error:'Not found'},404);
  let segs=[];
  try{segs=path.slice(BASE.length).split('/').filter(Boolean).map(decodeURIComponent);}catch(e){return json({error:'Not found'},404);}
  if(request.method==='OPTIONS')return new Response(null,{status:204});
  if(!env.PLAYER_DB)return json({error:'The Clash Royale account storage is not configured.'},503);
  const B=d1Bucket(env.PLAYER_DB);
  if(segs[0]==='relay'){
    try{return await relayApi(request,env,B,env.PLAYER_DB,segs.slice(1),ctx);}
    catch(e){console.error('clashroyale relay',path,e);return json({error:'Internal server error'},500);}
  }
  const relay={fetch:async url=>relayService(env,url,B)};
  // same-origin pages only (the game page is on this site); a deployment may name other sites in CR_ALLOWED_ORIGINS
  // (the original server treats an empty value as "any site", so a non-matching placeholder is used for the default)
  const apiEnv=Object.assign({},env,{BUCKET:B,CR_RELAY_SVC:relay,CR_ALLOWED_ORIGINS:env.CR_ALLOWED_ORIGINS||'same-origin'});
  try{
    return await api({request,env:apiEnv,params:{path:segs},waitUntil:p=>ctx&&ctx.waitUntil(p)});
  }catch(e){
    console.error(request.method,path,e);
    return json({error:'Internal server error'},500);
  }
}
