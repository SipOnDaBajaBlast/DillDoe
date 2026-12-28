// Storage for the Clash Royale web port server (clash-royale-api.mjs and clash-royale-relay.mjs).
//
// The server from TS-DEV-DEBUG-V2/ClashRoyaleWebportServer- (public domain) expects a Cloudflare R2 bucket: get, head,
// put with conditional writes and custom metadata, and delete. This Cloudflare account cannot create R2 buckets, so
// the same small set of calls is offered here on top of the D1 database the site already has (the PLAYER_DB binding).
// Every object is one row of clashroyale_kv: key, JSON text, an etag for compare-and-swap, and a JSON metadata column
// (the API keeps the save revision there).
export const KV_TABLE='clashroyale_kv';

const schema=new WeakMap();            // D1Database -> Promise of the CREATE TABLE IF NOT EXISTS
function ready(db){
  let p=schema.get(db);
  if(!p){
    p=db.prepare(`CREATE TABLE IF NOT EXISTS ${KV_TABLE} (k TEXT PRIMARY KEY, v TEXT NOT NULL, etag TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '')`).run()
      .catch(e=>{schema.delete(db);throw e;});
    schema.set(db,p);
  }
  return p;
}
function tag(){
  let s='';for(const b of crypto.getRandomValues(new Uint8Array(12)))s+=b.toString(16).padStart(2,'0');
  return s;
}
function object(row){
  if(!row)return null;
  const text=row.v;
  let customMetadata;try{customMetadata=row.meta?JSON.parse(row.meta):undefined;}catch(e){}
  return {
    etag:row.etag,
    customMetadata,
    size:text.length,
    async text(){return text;},
    async json(){return JSON.parse(text);},
    async arrayBuffer(){return new TextEncoder().encode(text).buffer;},
  };
}
const changes=r=>r&&r.meta&&typeof r.meta.changes==='number'?r.meta.changes:0;

export function d1Bucket(db){
  if(!db)throw new Error('D1 binding missing');
  return {
    async get(key){
      await ready(db);
      return object(await db.prepare(`SELECT v, etag, meta FROM ${KV_TABLE} WHERE k = ?`).bind(String(key)).first());
    },
    async head(key){
      await ready(db);
      return object(await db.prepare(`SELECT v, etag, meta FROM ${KV_TABLE} WHERE k = ?`).bind(String(key)).first());
    },
    // value is always JSON text in this API; onlyIf.etagMatches / onlyIf.etagDoesNotMatch='*' make the write conditional
    async put(key,value,opts={}){
      await ready(db);
      const text=typeof value==='string'?value:String(value);
      const et=tag(), meta=opts.customMetadata?JSON.stringify(opts.customMetadata):'';
      const only=opts.onlyIf;
      if(only&&typeof only.etagMatches==='string'){
        const r=await db.prepare(`UPDATE ${KV_TABLE} SET v = ?, etag = ?, meta = ? WHERE k = ? AND etag = ?`).bind(text,et,meta,String(key),only.etagMatches).run();
        if(changes(r)!==1)throw new Error('PreconditionFailed');
      }else if(only&&only.etagDoesNotMatch==='*'){
        const r=await db.prepare(`INSERT INTO ${KV_TABLE} (k, v, etag, meta) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO NOTHING`).bind(String(key),text,et,meta).run();
        if(changes(r)!==1)throw new Error('PreconditionFailed');
      }else{
        await db.prepare(`INSERT INTO ${KV_TABLE} (k, v, etag, meta) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, etag = excluded.etag, meta = excluded.meta`).bind(String(key),text,et,meta).run();
      }
      return {etag:et,key:String(key)};
    },
    async delete(key){
      await ready(db);
      await db.prepare(`DELETE FROM ${KV_TABLE} WHERE k = ?`).bind(String(key)).run();
    },
  };
}
