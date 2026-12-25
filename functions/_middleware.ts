import {clientKey,configured,gatedKind,json,rateLimit,verifySession,type Env} from './_lib/guard.ts';
import {htmlResponse,loginPage,notActivatedPage} from './_lib/login-page.ts';
interface Ctx{request:Request;env:Env;next:()=>Promise<Response>}
export async function onRequest(ctx:Ctx):Promise<Response>{
 const kind=gatedKind(new URL(ctx.request.url).pathname); if(!kind)return ctx.next();
 if(!configured(ctx.env))return kind==='admin-api'?json({error:'accounts-not-activated'},503):htmlResponse(notActivatedPage(),503);
 if(!rateLimit(clientKey(ctx.request,'gate'),120,60_000))return kind==='admin-api'?json({error:'rate-limited'},429):htmlResponse('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>طلبات كثيرة</title><p>طلبات كثيرة. انتظر دقيقة.</p>',429);
 const s=await verifySession(ctx.env,ctx.request.headers.get('cookie'));
 if(s?.role==='admin'){const r=await ctx.next();const h=new Headers(r.headers);h.set('cache-control','no-store');return new Response(r.body,{status:r.status,headers:h});}
 if(kind==='admin-api')return json({error:s?'forbidden':'unauthorized'},s?403:401);
 return htmlResponse(loginPage({next:kind==='connect'?'/connect':'/admin',notAdmin:!!s}),s?403:401);
}
