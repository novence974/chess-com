import {csrfOk,json,verifySession,type Env} from './guard.ts';
interface Ctx{request:Request;env:Env}
export const PLAYER_DATA_SQL=`CREATE TABLE IF NOT EXISTS player_data(user_id TEXT NOT NULL,kind TEXT NOT NULL,item_id TEXT NOT NULL,ended_at INTEGER NOT NULL DEFAULT 0,payload TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,kind,item_id))`;
async function me(ctx:Ctx){if(!ctx.env.DB)return null;await ctx.env.DB.prepare(PLAYER_DATA_SQL).run();const s=await verifySession(ctx.env,ctx.request.headers.get('cookie'));return s?.user??null;}
async function body(r:Request){const t=await r.text();if(t.length>2_000_000)throw new Error('large');return JSON.parse(t);}
export async function archive(ctx:Ctx){
 const user=await me(ctx);if(!user)return json({error:'unauthorized'},401);const db=ctx.env.DB!;
 if(ctx.request.method==='GET'){
   const url=new URL(ctx.request.url);
   if(url.searchParams.has('index')){
     const rows=(await db.prepare("SELECT item_id,ended_at,payload FROM player_data WHERE user_id=? AND kind='game' ORDER BY ended_at DESC LIMIT 5000").bind(user.id).all()).results as any[];
     return json({items:rows.map(r=>({id:r.item_id,endedAt:r.ended_at,hasReport:!!JSON.parse(r.payload).report}))});
   }
   const ids=(url.searchParams.get('ids')??'').split(',').filter(Boolean).slice(0,100);
   const items:any[]=[];
   for(const id of ids){const r=await db.prepare("SELECT payload FROM player_data WHERE user_id=? AND kind='game' AND item_id=?").bind(user.id,id).first<any>();if(r)items.push(JSON.parse(r.payload));}
   return json({items});
 }
 if(ctx.request.method!=='POST'||!csrfOk(ctx.request))return json({error:'forbidden'},403);
 let b:any;try{b=await body(ctx.request);}catch{return json({error:'bad-json'},400);}
 const items=Array.isArray(b?.items)?b.items.slice(0,100):[];let saved=0;const now=Date.now();
 for(const it of items){
   if(!it||typeof it.id!=='string'||!it.record||!Array.isArray(it.record.moves))continue;
   const payload=JSON.stringify({id:it.id,endedAt:Number(it.endedAt)||0,record:it.record,...(it.report?{report:it.report}:{})});
   if(payload.length>500_000)continue;
   await db.prepare("INSERT INTO player_data(user_id,kind,item_id,ended_at,payload,updated_at) VALUES(?,'game',?,?,?,?) ON CONFLICT(user_id,kind,item_id) DO UPDATE SET ended_at=excluded.ended_at,payload=CASE WHEN excluded.payload LIKE '%\"report\"%' THEN excluded.payload ELSE player_data.payload END,updated_at=excluded.updated_at")
     .bind(user.id,it.id,Number(it.endedAt)||0,payload,now).run();saved++;
 }
 return json({saved,rejected:[]});
}
export async function cards(ctx:Ctx){
 const user=await me(ctx);if(!user)return json({error:'unauthorized'},401);const db=ctx.env.DB!;
 if(ctx.request.method==='GET'){
   const rows=(await db.prepare("SELECT payload FROM player_data WHERE user_id=? AND kind='card' LIMIT 5000").bind(user.id).all()).results as any[];
   return json({cards:rows.map(r=>JSON.parse(r.payload))});
 }
 if(ctx.request.method!=='POST'||!csrfOk(ctx.request))return json({error:'forbidden'},403);
 let b:any;try{b=await body(ctx.request);}catch{return json({error:'bad-json'},400);}
 const list=Array.isArray(b?.cards)?b.cards.slice(0,500):[];let saved=0;const now=Date.now();
 for(const c of list){
   if(!c||typeof c.id!=='string'||!c.card)continue;
   await db.prepare("INSERT INTO player_data(user_id,kind,item_id,ended_at,payload,updated_at) VALUES(?,'card',?,0,?,?) ON CONFLICT(user_id,kind,item_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at")
     .bind(user.id,c.id,JSON.stringify(c.card),now).run();saved++;
 }
 return json({saved});
}
export async function external(ctx:Ctx){
 const user=await me(ctx);if(!user)return json({error:'unauthorized'},401);
 return json({accounts:[]});
}
