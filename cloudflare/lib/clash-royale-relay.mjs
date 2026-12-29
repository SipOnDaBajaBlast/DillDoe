// Multiplayer relay for the Clash Royale web port (originally src/relay.js + src/gate.js of
// TS-DEV-DEBUG-V2/ClashRoyaleWebportServer-, public domain).
//
// The original runs in one Durable Object per lobby (an arena queue, a clan-friendly room, a battle), which pairs players,
// runs the 500 ms turn clock and keeps the result. This Cloudflare account cannot create Durable Objects, so the same
// state machine lives here on the site's D1 database, and the game's relay client talks to it over short HTTP polls
// instead of a WebSocket (the RelaySocket shim in ports/clash-royale/game_worker.js):
//
//   POST /api/clashroyale/relay/open   {room?, fight?}   (Bearer session token)   -> {sid}
//   POST /api/clashroyale/relay/send   {sid, msg}                                 -> {events?}
//   POST /api/clashroyale/relay/poll   {sid, turnSeen, cmdSeen, evtSeen, tkSeen, goneSeen} -> {events, next}
//   POST /api/clashroyale/relay/close  {sid}
//
// The message names and meanings are the WebSocket ones: game -> relay: queue, cancel, host, join, cmd, evt, tk, ready,
// end; relay -> game: match, turn, tk, evt, gone, nojoin. What the relay knows about a player (player number, name,
// trophies, arena, clan) comes from the site's own records, never from the game. The relay is also the referee: it sees
// who played whom and the crowns, so the account API can count trophies without believing a game.
//
// Documents (rows of the clashroyale_kv table, keys under "relay/"):
//   relay/s/<sid>          one connection: who, lobby, state (new | queue | room | matched | none), matchId, side, ...
//   relay/l/arena-<n>      queue [{sid, lo, who, player, at}], the last pairing {pair}
//   relay/l/room-<hex>     the host waiting in a clan-friendly room {hostSid, lo, who, player, tournament, matchId, at}
//   relay/m/<id>           a battle: players, sids, seed, ready/readyAt, the turn clock start, commands, ticks,
//                          emotes, crowns, left, taken (results handed out)
// D1 is the only shared memory, so every read is done again per request; a battle poll costs three row reads (session,
// match) and writes only when something must be remembered (a command handed out, ready, end, a throttled battle tick).
const P='private/clashroyale/', K='relay/';
export const TURN_MS=500, MAX_TURN=2*60*8, QUEUE_TTL=15000, ROOM_TTL=20000;
const STALE_MS=90*60000;                  // documents older than this go on the next clean-up
const TK_QUIET_MS=1200, TK_QUIET_TICKS=12; // battle tick writes are thinned; the in-memory table below skips most of them
const SILENT_MS=10000;                    // an opponent whose game stopped polling and sending for this long has left
const SEEN_MS=5000;                       // how often a battle poll writes the poller's heartbeat into the battle document

const UP=[0,0,400,800,1100,1400,1700,3000], DOWN=[0,0,350,750,1050,1350,1650,2950];
function arenaOf(t,a){a=Math.min(7,Math.max(1,a|0));while(a<7&&t>=UP[a+1])a++;while(a>1&&t<DOWN[a])a--;return a;}

const json=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const hex=bytes=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
const rand=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256=async s=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const int=(v,min,max,def=0)=>{const n=Number.isFinite(+v)?Math.trunc(+v):def;return Math.max(min,Math.min(max,n));};

async function getJSON(B,key){const o=await B.get(key);return o?o.json():null;}
async function putJSON(B,key,v,opts){return B.put(key,JSON.stringify(v),opts);}
// Compare-and-swap change of a JSON document (same rule as edit() in the account API): the callback returns false to
// leave the document alone, or the new value to write. A conflicting write is tried again on the fresh copy.
async function edit(B,key,def,fn,tries=8){
  for(let i=0;i<tries;i++){
    const o=await B.get(key),v=o?await o.json():def();
    const r=await fn(v);if(r===false)return v;
    const w=r&&typeof r==='object'?r:v;
    for(let j=0;j<2;j++){                       // one immediate retry: a real conflict is rare
      if(await putJSON(B,key,w,{onlyIf:o?{etagMatches:o.etag}:{etagDoesNotMatch:'*'}}).catch(()=>null))return w;
    }
    await nap(12+Math.random()*30*2**Math.min(i,4));
  }
  return null;
}
// swap() is edit() that also says whether THIS call made the write. A callback that returns false leaves the document
// alone, and edit() then still returns the document: a caller that must act only once (hand out the match, hand out
// commands) has to ask swap() instead, or two racing requests would both act.
async function swap(B,key,def,fn,tries=8){
  for(let i=0;i<tries;i++){
    const o=await B.get(key),v=o?await o.json():def();
    const r=await fn(v);if(r===false)return {v,wrote:false};
    const w=r&&typeof r==='object'?r:v;
    for(let j=0;j<2;j++){
      if(await putJSON(B,key,w,{onlyIf:o?{etagMatches:o.etag}:{etagDoesNotMatch:'*'}}).catch(()=>null))return {v:w,wrote:true};
    }
    await nap(12+Math.random()*30*2**Math.min(i,4));
  }
  return {v:null,wrote:false};
}

// ---------------------------------------------------------------- the player behind a session token (gate.js)
async function playerOf(B,request){
  const m=/^Bearer ([0-9a-f]{64})$/.exec((request.headers.get('Authorization')||'').trim());
  if(!m)return {status:401,error:'sign in first'};
  const s=await getJSON(B,`${P}sessions/${await sha256(m[1])}.json`);
  if(!s||s.exp<Date.now())return {status:401,error:'sign in again'};
  const ref=await getJSON(B,`${P}ids/${s.id}.json`);
  if(!ref)return {status:401,error:'sign in again'};
  const u=await getJSON(B,`${P}users/${ref.username.toLowerCase()}.json`);
  if(!u||u.id!==s.id||(u.validFrom&&(s.at||0)<u.validFrom))return {status:401,error:'sign in again'};
  // the in-game account id, as the game page derives it (runtime/main.c read_account_name)
  let lo=parseInt(s.id.replace(/-/g,'').slice(0,8),16)&0x7fffffff;if(lo<2)lo+=2;
  const [rating,stats,co]=await Promise.all([getJSON(B,`${P}rating/${lo}.json`),getJSON(B,`${P}stats/${s.id}.json`),getJSON(B,`${P}clanof/${lo}.json`)]);
  const c=co?await getJSON(B,`${P}clans/${co.cid}.json`):null,member=c&&c.members.find(x=>x.lo===lo);
  const trophies=rating?rating.t:stats?stats.trophies|0:0,arena=rating?rating.a:arenaOf(trophies,1);
  return {who:{lo,name:ref.username,trophies,arena,clan:member?{cid:c.cid,name:c.name,badge:c.badge,role:member.role}:null}};
}

// ---------------------------------------------------------------- battle description and command checks (relay.js)
function describe(who,p){
  const seen=new Set(),deck=[];
  for(const c of Array.isArray(p.deck)?p.deck.slice(0,8):[]){
    const id=c&&c[0]|0,lvl=c&&c[1]|0,table=Math.floor(id/1000000);
    if(table<26||table>28||id%1000000>60||lvl<0||lvl>12||seen.has(id))continue;
    seen.add(id);deck.push([id,lvl]);
  }
  return {id:who.lo,name:String(who.name).slice(0,16),level:Math.min(13,Math.max(1,p.level|0)),trophies:who.trophies|0,arena:who.arena|0,deck,clan:who.clan||null};
}
// One game's battle commands: cards only, and only the sender's own, placed inside the arena and set to run the game's
// fixed 20 ticks later. Returns the new tick high-water mark, or -1 when the command is refused.
function cardsOk(lo,prev,b64,count){
  let b;try{b=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));}catch(e){return -1;}
  let p=0,bad=false,tick=prev|0;
  const vint=()=>{
    if(p>=b.length){bad=true;return 0;}
    let c=b[p++],v=c&0x3f,sh=6;const neg=c&0x40;
    while(c&0x80){if(p>=b.length||sh>27){bad=true;return 0;}c=b[p++];v+=(c&0x7f)*2**sh;sh+=7;}
    return neg?v-2**sh:v;
  };
  for(let i=0;i<count;i++){
    const type=vint(),t=vint(),exec=vint(),hi=vint(),rlo=vint(),slot=vint(),extra=b[p++],x=vint(),y=vint();
    if(bad||type!==1||hi!==0||rlo!==lo||extra!==0||exec-t!==20||t<tick||t>20*60*8)return -1;
    if(slot<0||slot>7||x<0||x>18000||y<0||y>32000)return -1;
    tick=t;
  }
  return p===b.length?tick:-1;
}
function emoteOk(lo,b64){
  let b;try{b=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));}catch(e){return false;}
  if(b.length<6||b.length>40||b[0]!==3||b[1]!==0||(b[2]&0x40))return false;
  let p=2,v=b[p]&0x3f,k=2**6;while(b[p]&0x80&&p<7){v+=(b[++p]&0x7f)*k;k*=128;}
  return v===lo;
}

// ---------------------------------------------------------------- battle timing and result
function clockStart(m){return m.readyAt||((Number(m.at)||0)+15000);}        // (no |0 here: epoch milliseconds do not fit in 32 bits)
function turnAt(m,now){const cs=clockStart(m);return now>=cs?Math.min(MAX_TURN,Math.floor((now-cs)/TURN_MS)):0;}
function finished(m,now){
  const [e0,e1]=m.ended,[l0,l1]=m.left;
  if((e0&&e1)||(e0&&l1)||(e1&&l0)||(l0&&l1))return true;
  return now-clockStart(m)>(MAX_TURN+30)*TURN_MS;
}
function matchEvent(m,side){
  const ev={t:'match',id:m.id,side,seed:m.seed,players:m.players};
  if(m.friendly)Object.assign(ev,{friendly:true,tournament:!!m.tournament});
  return ev;
}

// ---------------------------------------------------------------- documents
async function ensureMatchDoc(B,pair){
  const key=K+'m/'+pair.matchId;
  const have=await getJSON(B,key);if(have)return have;
  const now=Date.now();
  const doc={id:pair.matchId,lobby:pair.lobby,seed:(Math.random()*0x7fffffff)|0,players:[pair.A.player,pair.B.player],lo:[pair.A.lo,pair.B.lo],sids:[pair.A.sid,pair.B.sid],
    friendly:!!pair.friendly,tournament:!!pair.tournament,at:now,ready:[false,false],readyAt:0,ended:[false,false],crowns:[null,null],left:[false,false],
    lastTick:[now,now],seen:[now,now],moved:[false,false],seq:0,cmds:[],evtSeq:0,evts:[],tk:[0,0],lastCmdTick:[0,0],taken:[]};
  await putJSON(B,key,doc,{onlyIf:{etagDoesNotMatch:'*'}}).catch(()=>null);
  return await getJSON(B,key);
}
// The battle exists: both sessions are moved to it. Safe to call twice (both players' polls may try).
async function completePair(B,pair,forSid){
  const a=await getJSON(B,K+'s/'+pair.A.sid),b=await getJSON(B,K+'s/'+pair.B.sid);
  if(!a||!b)return null;                                  // a player is gone: the other stays in the queue and pairs again
  // a player already in another battle (two pairings raced): this pairing is dropped
  for(const v of [a,b])if(v.state==='matched'&&v.matchId!==pair.matchId)return null;
  const m=await ensureMatchDoc(B,pair);if(!m)return null;
  const now=Date.now();
  for(const [si,sd] of [[0,pair.A],[1,pair.B]]){
    await edit(B,K+'s/'+sd.sid,()=>null,v=>{
      if(!v)return false;
      if(v.state==='matched'&&v.matchId!==m.id)return false;      // never take a player out of a battle already started
      if(v.state==='matched'&&v.matchId===m.id&&v.side===si)return false;
      Object.assign(v,{state:'matched',matchId:m.id,side:si,cs:0,mOk:false,at:now});return v;
    });
  }
  const again=await getJSON(B,K+'s/'+pair.A.sid),been=await getJSON(B,K+'s/'+pair.B.sid);
  if(!again||!been||again.matchId!==m.id||been.matchId!==m.id||again.state!=='matched'||been.state!=='matched')return null;
  return {match:m,side:pair.A.sid===forSid?0:1};
}

// ---------------------------------------------------------------- handlers
async function relayOpen(B,request,body,now){
  const who=await playerOf(B,request);if(who.error)return json({error:who.error},who.status);
  const room=/^[0-9a-f]{32}$/.test(String(body.room||''))?body.room:'';
  const w=who.who;
  const lobby=room?'room-'+room:'arena-'+w.arena;
  const sid=rand(24);
  await putJSON(B,K+'s/'+sid,{sid,lo:w.lo,who:w,lobby,arena:w.arena,state:'new',at:now});
  return json({sid});
}

async function relaySend(B,sid,msg,now){
  if(!msg||typeof msg!=='object'||Array.isArray(msg))return json({ok:true});
  if(JSON.stringify(msg).length>9000)return json({ok:true});
  const so=await B.get(K+'s/'+sid);if(!so)return json({error:'no session'},404);
  const s=await so.json();
  const t=typeof msg.t==='string'?msg.t:'';
  if(t==='queue'){
    if(!/^arena-\d+$/.test(s.lobby))return json({ok:true});
    const player=describe(s.who,msg.player||{});
    await edit(B,K+'l/'+s.lobby,()=>({name:s.lobby,q:[],pair:null,at:now}),l=>{
      l.q=(l.q||[]).filter(e=>e.sid!==sid&&e.lo!==s.lo&&now-e.at<=QUEUE_TTL);
      l.q.push({sid,lo:s.lo,who:s.who,player,at:now});
      if(l.pair&&now-l.pair.at>15000)l.pair=null;
      l.at=now;return l;
    });
    await edit(B,K+'s/'+sid,()=>null,v=>{if(!v)return false;Object.assign(v,{state:'queue',player,at:now});return v;});
    return json({ok:true});
  }
  if(t==='cancel'){
    await edit(B,K+'l/'+s.lobby,()=>null,dropFromLobby(sid,now));
    await edit(B,K+'s/'+sid,()=>null,v=>{if(!v||v.state!=='queue')return false;v.state='none';v.at=now;return v;});
    return json({ok:true});
  }
  if(t==='host'&&/^[0-9a-f]{32}$/.test(String(msg.room||''))){
    const lobby='room-'+msg.room,player=describe(s.who,msg.player||{});
    await edit(B,K+'l/'+lobby,()=>({name:lobby,at:now}),l=>{Object.assign(l,{hostSid:sid,lo:s.lo,who:s.who,player,tournament:!!msg.tournament,matchId:0,at:now});return l;});
    await edit(B,K+'s/'+sid,()=>null,v=>{if(!v)return false;Object.assign(v,{state:'room',lobby,room:msg.room,player,at:now});return v;});
    return json({ok:true});
  }
  if(t==='join'&&/^[0-9a-f]{32}$/.test(String(msg.room||''))){
    const room=msg.room,lobby='room-'+room,player=describe(s.who,msg.player||{});
    const host=await getJSON(B,K+'l/'+lobby);
    if(!host||!host.hostSid||host.lo===s.lo||host.matchId||now-host.at>ROOM_TTL)return json({events:[{t:'nojoin'}]});
    const id='room-'+room+'.'+rand(8);
    const pair={a:host.hostSid,b:sid,matchId:id,lobby,at:now,friendly:true,tournament:!!host.tournament,
      A:{sid:host.hostSid,lo:host.lo,who:host.who,player:host.player},B:{sid,lo:s.lo,who:s.who,player}};
    const took=await edit(B,K+'l/'+lobby,()=>null,l=>{
      if(!l||l.matchId||l.hostSid!==host.hostSid||now-l.at>ROOM_TTL)return false;
      l.matchId=id;l.at=now;return l;
    });
    if(!took||took.matchId!==id)return json({events:[{t:'nojoin'}]});
    // the start is finished by the poll that sees the match (same as when a queued pair is made)
    const started=await completePair(B,pair,sid);
    if(!started)return json({events:[{t:'nojoin'}]});
    return json({ok:true});
  }
  if(t==='fight')return json({ok:true});                   // matchmaking answers on the same connection; no separate fight step
  if(s.state!=='matched'||!s.matchId)return json({ok:true});
  const side=s.side|0,id=s.matchId;
  if(t==='cmd'){
    const count=Math.max(1,Math.min(16,msg.n|0));
    if(typeof msg.b!=='string'||msg.b.length>=4096)return json({ok:true});
    await edit(B,K+'m/'+id,()=>null,m=>{
      if(!m||finished(m,now))return false;
      const tick=cardsOk(s.lo,m.lastCmdTick[side]|0,msg.b,count);if(tick<0)return false;
      m.lastCmdTick[side]=tick;
      m.cmds.push({s:++m.seq,t:turnAt(m,now),b:msg.b,n:count});
      if(m.cmds.length>300)m.cmds.splice(0,m.cmds.length-300);
      m.lastTick[side]=now;if(m.moved)m.moved[side]=true;return m;
    });
    return json({ok:true});
  }
  if(t==='evt'){
    if(typeof msg.b!=='string'||msg.b.length>=512||!emoteOk(s.lo,msg.b))return json({ok:true});
    await edit(B,K+'m/'+id,()=>null,m=>{
      if(!m||m.left[side])return false;
      m.evts.push({q:++m.evtSeq,d:side,b:msg.b});if(m.evts.length>40)m.evts.shift();
      m.lastTick[side]=now;if(m.moved)m.moved[side]=true;return m;
    });
    return json({ok:true});
  }
  if(t==='tk'){
    const n=msg.n|0;if(n<0||n>MAX_TURN)return json({ok:true});
    const tkKey=id+':'+side,last=TK.get(tkKey);
    if(last&&now-last.at<TK_QUIET_MS&&n-last.n<TK_QUIET_TICKS)return json({ok:true});   // already sent a tick a moment ago
    TK.set(tkKey,{n,at:now});
    if(TK.size>500)TK.clear();
    await edit(B,K+'m/'+id,()=>null,m=>{
      if(!m)return false;
      const ch=Math.max(m.tk[side]|0,n)!==(m.tk[side]|0)||now-(Number(m.lastTick[side])||0)>TK_QUIET_MS*2;
      if(!ch)return false;
      m.tk[side]=Math.max(m.tk[side]|0,n);m.lastTick[side]=now;if(m.moved)m.moved[side]=true;return m;
    });
    return json({ok:true});
  }
  if(t==='ready'){
    await edit(B,K+'m/'+id,()=>null,m=>{
      if(!m||m.ready[side])return false;
      m.ready[side]=true;m.lastTick[side]=now;
      if(m.ready[0]&&m.ready[1]&&!m.readyAt)m.readyAt=now;
      return m;
    });
    return json({ok:true});
  }
  if(t==='end'){
    if(!Array.isArray(msg.crowns)||msg.crowns.length!==2)return json({ok:true});
    const cr=msg.crowns.slice(0,2).map(c=>Math.min(3,Math.max(0,c|0)));
    await edit(B,K+'m/'+id,()=>null,m=>{
      if(!m||m.ended[side])return false;
      m.crowns[side]=cr;m.ended[side]=true;m.lastTick[side]=now;return m;
    });
    return json({ok:true});
  }
  return json({ok:true});
}
const TK=new Map();                                     // (in memory, per isolate) recent battle-tick writes

// the lobby change that takes a queued session (and any pairing it is part of) back out
const dropFromLobby=(sid,now)=>l=>{
  if(!l||!Array.isArray(l.q))return false;
  let hit=false;
  if(l.q.some(e=>e.sid===sid)){l.q=l.q.filter(e=>e.sid!==sid);hit=true;}
  if(l.pair&&(l.pair.A.sid===sid||l.pair.B.sid===sid)){l.pair=null;hit=true;}
  if(hit)l.at=now;return hit?l:false;
};

async function pollQueue(B,s,now){
  let lobby=await edit(B,K+'l/'+s.lobby,()=>({name:s.lobby,q:[],pair:null,at:now}),l=>{
    let changed=false;
    const q=(l.q||[]).filter(e=>{const ok=e.sid!==s.sid&&now-e.at<=QUEUE_TTL;if(!ok)changed=true;return ok;});
    l.q=q;
    if(l.pair&&now-l.pair.at>15000){l.pair=null;changed=true;}
    const inPair=!!l.pair&&(l.pair.A.sid===s.sid||l.pair.B.sid===s.sid);
    if(!inPair){
      const mine=l.q.find(e=>e.sid===s.sid&&e.lo===s.lo);
      if(mine){if(now-mine.at>=500){mine.at=now;mine.player=s.player;changed=true;}}
      else{l.q.push({sid:s.sid,lo:s.lo,who:s.who,player:s.player,at:now});changed=true;}
    }
    if(changed)l.at=now;
    return changed?l:false;
  });
  if(!lobby)return json({events:[],next:700});
  // (1) a pairing already made for this session (the request that made it may have died before finishing)
  let pair=lobby.pair&&(lobby.pair.A.sid===s.sid||lobby.pair.B.sid===s.sid)?lobby.pair:null;
  // (2) pair with the closest waiting player of the same arena
  if(!pair&&!lobby.q.some(e=>e.sid===s.sid)){
    // a pairing for me is in progress (made a moment ago): wait for it
  }else if(!pair){
    let best=null;
    for(const e of lobby.q){
      if(e.sid===s.sid||e.lo===s.lo||!e.player||e.player.arena!==s.player.arena)continue;
      if(!best||Math.abs(e.player.trophies-s.player.trophies)<Math.abs(best.player.trophies-s.player.trophies))best=e;
    }
    if(best){
      const fight=rand(16),rec={a:s.sid,b:best.sid,matchId:'fight-'+fight+'.'+rand(8),lobby:'fight-'+fight,at:now,friendly:false,tournament:false,
        A:{sid:s.sid,lo:s.lo,who:s.who,player:s.player},B:{sid:best.sid,lo:best.lo,who:best.who,player:best.player}};
      const done=await edit(B,K+'l/'+s.lobby,()=>null,l=>{
        if(!l||!Array.isArray(l.q))return false;
        // a pairing of one of these two players is being finished right now: look again in a moment
        if(l.pair&&now-l.pair.at<=2000&&[s.sid,best.sid].some(x=>l.pair.A.sid===x||l.pair.B.sid===x))return false;
        if(!l.q.some(e=>e.sid===s.sid)||!l.q.some(e=>e.sid===best.sid))return false;
        l.q=l.q.filter(e=>e.sid!==s.sid&&e.sid!==best.sid);l.pair=rec;l.at=now;return l;
      });
      if(done&&done.pair===rec)pair=rec;
      else return json({events:[],next:120});
    }
  }
  if(!pair)return json({events:[],next:800});
  const started=await completePair(B,pair,s.sid);
  // the match itself is handed out once by pollMatch (next poll, right away): it also reaches the other player there
  return json({events:[],next:started?80:500,matched:!!started});
}

async function pollRoom(B,s,now){
  const l=await getJSON(B,K+'l/'+s.lobby);
  if(l&&l.matchId){
    const m=await getJSON(B,K+'m/'+l.matchId);
    if(m){
      const side=m.sids[0]===s.sid?0:1;
      await edit(B,K+'s/'+s.sid,()=>null,v=>{
        if(!v)return false;
        if(v.state==='matched'&&v.matchId===m.id)return false;
        Object.assign(v,{state:'matched',matchId:m.id,side,cs:0,mOk:false,at:now});return v;
      });
      return json({events:[],next:80,matched:true});            // pollMatch hands out the match itself, once
    }
  }
  if(l&&l.hostSid===s.sid&&!l.matchId&&now-l.at>=500)
    await edit(B,K+'l/'+s.lobby,()=>null,v=>{if(!v||v.hostSid!==s.sid||v.matchId||now-v.at<500)return false;v.at=now;return v;});
  return json({events:[],next:800});
}

async function pollMatch(B,s,sid,body,now){
  const so=await B.get(K+'s/'+sid);if(!so)return json({error:'no session'},404);
  const a=await so.json();
  if(a.state!=='matched'||a.matchId!==s.matchId)return json({error:'closed'},410);
  const mo=await B.get(K+'m/'+s.matchId);if(!mo)return json({error:'match over'},410);
  const m=await mo.json();
  const side=s.side|0,other=1-side;
  const out=[];
  // Heartbeat: a poll is the only sign of life this relay gets, and the real game sends battle ticks only while its
  // clock is behind the opponent's, so ticks alone cannot tell a playing game from a closed tab. Written at most once
  // per SEEN_MS, into the battle document both sides already read.
  const seen=Array.isArray(m.seen)?m.seen:[0,0];
  if(now-(Number(seen[side])||0)>SEEN_MS){
    const beat=await swap(B,K+'m/'+s.matchId,()=>null,v=>{
      if(!v)return false;
      const sn=Array.isArray(v.seen)?v.seen:[0,0];
      if(now-(Number(sn[side])||0)<=SEEN_MS)return false;
      sn[side]=now;v.seen=sn;return v;
    });
    if(beat.wrote)seen[side]=now;
    m.seen=seen;
  }
  // 0. the battle itself, once (swap: two racing polls must not both hand it out)
  if(!a.mOk){
    const mark=await swap(B,K+'s/'+sid,()=>null,v=>{if(!v||v.mOk)return false;v.mOk=true;v.at=now;return v;});
    if(!mark.wrote)return json({events:[],next:250});
    out.push(matchEvent(m,side));
  }
  const fin=finished(m,now),leftOther=!!m.left[other];
  // The relay's 'gone' comes from the opponent's socket closing. This HTTP relay only hears about that when the game
  // calls close (leaving the queue, cancelling); a closed tab or a frozen page sends nothing. Such an opponent also
  // counts as gone once neither its polls (the heartbeat) nor its battle traffic (a tick, a card, an emote) have
  // arrived for SILENT_MS - judged only after it sent battle traffic once, so a game that never sent any keeps its
  // battle and only the result's rule applies.
  const otherSeen=Math.max(Number(m.lastTick[other])||0,Number(seen[other])||0,Number(m.readyAt)||0,Number(m.at)||0);
  const silent=!fin&&!leftOther&&!m.ended[other]&&!!(m.moved&&m.moved[other])&&now-otherSeen>SILENT_MS;
  if((leftOther||silent)&&!body.goneSeen)out.push({t:'gone'});
  let turnSeen=int(body.turnSeen,0,MAX_TURN),cmdSeen=Math.max(Math.min(int(body.cmdSeen,0,1e9),m.seq|0),Math.min(a.cs|0,m.seq|0));
  const clockOn=!fin&&!m.left[0]&&!m.left[1]&&!silent;
  const turnNow=clockOn?turnAt(m,now):0;
  // 1. the opponent's commands not given to this game yet, grouped by the turn they were stamped with
  const fresh=(m.cmds||[]).filter(c=>c.s>cmdSeen);
  if(fresh.length){
    const seq=fresh[fresh.length-1].s;
    // written down before the reply leaves: a lost reply must not hand the same command out twice
    const mark=await swap(B,K+'s/'+sid,()=>null,v=>{if(!v||(v.cs|0)>=seq)return false;v.cs=seq;v.at=now;return v;});
    if(mark.wrote){
      const groups=[];
      for(const c of fresh){const g=groups[groups.length-1];if(g&&g.t===c.t)g.cmds.push({s:c.s,b:c.b,n:c.n});else groups.push({t:c.t,cmds:[{s:c.s,b:c.b,n:c.n}]});}
      for(const g of groups){const n=Math.max(turnSeen,Math.min(MAX_TURN,g.t|0));out.push({t:'turn',n,cmds:g.cmds});turnSeen=n;}
    }
  }
  // 2. the turn clock ticks this game has not seen
  if(clockOn&&turnNow>turnSeen){
    if(turnNow-turnSeen<=8)for(let k=turnSeen+1;k<=turnNow;k++)out.push({t:'turn',n:k,cmds:[]});
    else out.push({t:'turn',n:turnNow,cmds:[]});
  }
  if(!fin){
    // 3. the opponent's battle tick (clock alignment)
    const peerTk=Math.max(0,Math.min(MAX_TURN,m.tk[other]|0));
    if(peerTk>int(body.tkSeen,0,MAX_TURN))out.push({t:'tk',n:peerTk});
  }
  // 4. the opponent's emotes (never this game's own)
  for(const e of m.evts||[])if((e.q|0)>int(body.evtSeen,0,1e9)&&e.d!==side)out.push({t:'evt',b:e.b,q:e.q});
  return json({events:out,next:fin?2500:250,matched:!fin});
}

async function relayClose(B,sid,now){
  const so=await B.get(K+'s/'+sid);if(!so)return json({ok:true});
  const s=await so.json();
  if(s.state==='matched'&&s.matchId){
    await edit(B,K+'m/'+s.matchId,()=>null,m=>{if(!m||m.left[s.side|0])return false;m.left[s.side|0]=true;m.lastTick[s.side|0]=now;return m;});
  }else if(s.state==='queue'){
    await edit(B,K+'l/'+s.lobby,()=>null,dropFromLobby(sid,now));
  }else if(s.state==='room'){
    await edit(B,K+'l/'+s.lobby,()=>null,l=>{if(!l||l.hostSid!==sid||l.matchId)return false;l.hostSid=0;l.at=0;return l;});
  }
  await B.delete(K+'s/'+sid);
  return json({ok:true});
}

// ---------------------------------------------------------------- the account API's questions (CR_RELAY_SVC)
//   /room/<room>            -> {open}            a clan friendly battle is still waiting for a player
//   /match/<id>[?take=...]  -> the battle's result as the relay saw it (resultOf in relay.js)
export async function relayService(env,url,B){
  const u=new URL(String(url)),now=Date.now();
  let m=/^\/room\/([0-9a-f]{32})$/.exec(u.pathname);
  if(m){
    const l=await getJSON(B,K+'l/room-'+m[1]);
    return json({open:!!(l&&l.hostSid&&!l.matchId&&now-l.at<=ROOM_TTL)});
  }
  m=/^\/(?:match)\/((?:fight|room)-[0-9a-f]{32}\.[0-9a-f]{16})$/.exec(u.pathname);
  if(!m)return json({error:'not found'},404);
  const id=m[1];
  const doc=await getJSON(B,K+'m/'+id);if(!doc)return json({error:'unknown match'});
  const base={players:doc.players,friendly:doc.friendly,tournament:doc.tournament,seed:doc.seed};
  const [a,b]=doc.crowns;let crowns=null;
  if(a&&b){if(a[0]!==b[0]||a[1]!==b[1])return json(Object.assign(base,{void:true}));crowns=a;}
  else if(a||b){
    const other=a?1:0;
    // the other game is still playing while it polls (heartbeat) or sends battle traffic
    const alive=Math.max(Number(doc.lastTick[other])||0,Number((doc.seen||[])[other])||0);
    if(!doc.left[other]&&now-alive<8000)return json(Object.assign(base,{wait:true}));
    crowns=a||b;
  }else return json(Object.assign(base,{wait:true}));
  const take=u.searchParams.get('take')||'';
  let taken=Array.isArray(doc.taken)?doc.taken:[],first=false;
  if(take&&!taken.includes(take)){
    let wrote=false;
    const done=await edit(B,K+'m/'+id,()=>null,v=>{
      wrote=false;const t=Array.isArray(v.taken)?v.taken:[];if(t.includes(take))return false;
      v.taken=[...t,take];wrote=true;return v;
    });
    if(done&&wrote){first=true;taken=[...taken,take];}
  }
  return json(Object.assign(base,{crowns,first,taken}));
}

// ---------------------------------------------------------------- request entry
export async function relayApi(request,env,B,db,segs,ctx){
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  let body={};try{body=await request.json();}catch(e){}
  if(!body||typeof body!=='object'||Array.isArray(body))body={};
  const now=Date.now(),route=segs[0]||'';
  if(route==='open'){
    const r=await relayOpen(B,request,body,now);
    if(r.status===200&&ctx&&Math.random()<0.03){
      // now and then forget documents nobody has touched for a long time (closed tabs, old battles)
      const cut=now-STALE_MS;
      try{ctx.waitUntil(db.prepare(`DELETE FROM clashroyale_kv WHERE k LIKE 'relay/%' AND CAST(COALESCE(json_extract(v, '$.at'), 0) AS INTEGER) < ?`).bind(cut).run().catch(()=>{}));}catch(e){}
    }
    return r;
  }
  if(route==='send'){
    const sid=String(body.sid||'');if(!/^[0-9a-f]{24,64}$/.test(sid))return json({error:'no session'},404);
    return relaySend(B,sid,body.msg,now);
  }
  if(route==='poll'){
    const sid=String(body.sid||'');if(!/^[0-9a-f]{24,64}$/.test(sid))return json({error:'no session'},404);
    const so=await B.get(K+'s/'+sid);if(!so)return json({error:'no session'},404);
    const s=await so.json();
    if(s.state==='queue')return pollQueue(B,s,now);
    if(s.state==='room')return pollRoom(B,s,now);
    if(s.state==='matched')return pollMatch(B,s,sid,body,now);
    return json({events:[],next:400});
  }
  if(route==='close'){
    const sid=String(body.sid||'');if(!/^[0-9a-f]{24,64}$/.test(sid))return json({error:'no session'},404);
    return relayClose(B,sid,now);
  }
  return json({error:'Not found'},404);
}
