import {clientKey,json,rateLimit,verifySession,type Env} from '../../_lib/guard.ts';
import {PLAYER_DATA_SQL} from '../../_lib/me-api.ts';
interface Ctx{request:Request;env:Env}
export async function onRequestGet(ctx:Ctx){
 if(!rateLimit(clientKey(ctx.request,'admin-overview'),60,60_000))return json({error:'rate-limited'},429);
 const s=await verifySession(ctx.env,ctx.request.headers.get('cookie'));
 if(!s)return json({error:'unauthorized'},401); if(s.role!=='admin')return json({error:'forbidden'},403);
 const db=ctx.env.DB!;await db.prepare(PLAYER_DATA_SQL).run();
 const limit=Math.max(1,Math.min(200,Number(new URL(ctx.request.url).searchParams.get('limit')??50)||50));
 const profiles=(await db.prepare('SELECT id,email,role,created_at,last_login_at FROM users ORDER BY created_at DESC LIMIT ?').bind(limit).all()).results;
 const games=(await db.prepare("SELECT u.email AS owner,p.item_id AS game_id,p.ended_at,p.updated_at FROM player_data p JOIN users u ON u.id=p.user_id WHERE p.kind='game' ORDER BY p.ended_at DESC LIMIT ?").bind(limit).all()).results;
 const mistakes=(await db.prepare("SELECT u.email AS owner,p.item_id AS mistake_id,p.updated_at FROM player_data p JOIN users u ON u.id=p.user_id WHERE p.kind='card' ORDER BY p.updated_at DESC LIMIT ?").bind(limit).all()).results;
 return json({me:{email:s.user.email,role:s.role},profiles,playerRecords:games,games,mistakes,partial:false});
}
