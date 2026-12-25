import {clientKey,configured,gatedKind,json,rateLimit,sha256Hex,verifySession,type Env} from './_lib/guard.ts';
import {htmlResponse,loginPage,notActivatedPage,setupPage} from './_lib/login-page.ts';
interface Ctx{request:Request;env:Env;next:()=>Promise<Response>}
const notFound=()=>htmlResponse('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>شطرنج العرب</title><body style="background:#16120F;color:#E9DCC6;font-family:system-ui;padding:40px"><h1>الصفحة غير موجودة</h1></body></html>',404);
export async function onRequest(ctx:Ctx):Promise<Response>{
 const url=new URL(ctx.request.url);
 const kind=gatedKind(url.pathname); if(!kind)return ctx.next();
 if(kind==='gone')return notFound();
 if(!configured(ctx.env))return kind==='admin-api'?json({error:'accounts-not-activated'},503):htmlResponse(notActivatedPage(),503);
 if(!rateLimit(clientKey(ctx.request,'gate'),120,60_000))return kind==='admin-api'?json({error:'rate-limited'},429):htmlResponse('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>شطرنج العرب</title><p>طلبات كثيرة. انتظر دقيقة.</p>',429);
 const s=await verifySession(ctx.env,ctx.request.headers.get('cookie'));
 if(s?.role==='admin'){const r=await ctx.next();const h=new Headers(r.headers);h.set('cache-control','no-store');h.set('x-robots-tag','noindex, nofollow');return new Response(r.body,{status:r.status,headers:h});}
 if(kind==='admin-api')return json({error:s?'forbidden':'unauthorized'},s?403:401);
 // Private one-time setup link: only a correct code reveals the creation form.
 if(kind==='admin'&&!s){
   const k=url.searchParams.get('k')??'';
   if(k){
     const hash=(await ctx.env.DB!.prepare("SELECT value FROM settings WHERE key='admin_setup_hash'").first<any>())?.value;
     if(hash&&await sha256Hex(k.trim().toUpperCase())===String(hash).toLowerCase())return htmlResponse(setupPage(k.trim().toUpperCase()));
   }
 }
 return htmlResponse(loginPage({next:kind==='connect'?'/connect':'/novence',notAdmin:!!s}),s?403:401);
}
