import {clientKey,json,rateLimit,verifySession,type Env} from '../../_lib/guard.ts';
interface Ctx{request:Request;env:Env}
export async function onRequestGet(ctx:Ctx){
 if(!rateLimit(clientKey(ctx.request,'admin-overview'),60,60_000))return json({error:'rate-limited'},429);
 const s=await verifySession(ctx.env,ctx.request.headers.get('cookie'));
 if(!s)return json({error:'unauthorized'},401); if(s.role!=='admin')return json({error:'forbidden'},403);
 const limit=Math.max(1,Math.min(200,Number(new URL(ctx.request.url).searchParams.get('limit')??50)||50));
 const profiles=(await ctx.env.DB!.prepare('SELECT id,email,role,created_at,last_login_at FROM users ORDER BY created_at DESC LIMIT ?').bind(limit).all()).results;
 return json({me:{email:s.user.email,role:s.role},profiles,playerRecords:[],games:[],mistakes:[],partial:false});
}
