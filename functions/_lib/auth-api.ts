import {clientKey,createSession,csrfOk,hashPassword,json,normalizeEmail,rateLimit,sessionCookie,sha256Hex,validEmail,verifyPassword,type Env} from './guard.ts';
async function body(r:Request){const t=await r.text();if(t.length>8192)throw new Error('large');return JSON.parse(t);}
const fail=(code:string,status:number)=>json({error:code},status);
export async function register(ctx:{request:Request;env:Env}){
 if(!ctx.env.DB)return fail('accounts-not-activated',503); if(!csrfOk(ctx.request))return fail('csrf',403);
 if(!rateLimit(clientKey(ctx.request,'register'),10,3600_000))return fail('rate-limited',429);
 let b:any;try{b=await body(ctx.request);}catch{return fail('bad-json',400);}
 const email=normalizeEmail(b?.email),pw=typeof b?.password==='string'?b.password:'';
 if(!validEmail(email))return fail('email_address_invalid',400);
 if(pw.length<10||pw.length>256)return fail('weak_password',400);
 const db=ctx.env.DB,now=Date.now();
 const adminEmail=(await db.prepare("SELECT value FROM settings WHERE key='admin_email'").first<any>())?.value;
 let role='user';
 if(email===adminEmail){
   const setupHash=(await db.prepare("SELECT value FROM settings WHERE key='admin_setup_hash'").first<any>())?.value;
   const code=typeof b?.setupCode==='string'?b.setupCode.trim().toUpperCase():'';
   if(!setupHash||await sha256Hex(code)!==setupHash.toLowerCase())return fail('admin_setup_required',403);
   role='admin';
 }
 const existing=await db.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
 if(existing)return fail('user_already_exists',409);
 const id=crypto.randomUUID();
 try{await db.prepare('INSERT INTO users(id,email,password_hash,role,created_at,last_login_at) VALUES(?,?,?,?,?,?)').bind(id,email,await hashPassword(pw),role,now,now).run();}
 catch{return fail('user_already_exists',409);}
 if(role==='admin')await db.prepare("DELETE FROM settings WHERE key='admin_setup_hash'").run();
 const token=await createSession(ctx.env,id,now);
 return json({ok:true,user:{id,email,role}},201,[sessionCookie(token)]);
}
export async function login(ctx:{request:Request;env:Env}){
 if(!ctx.env.DB)return fail('accounts-not-activated',503); if(!csrfOk(ctx.request))return fail('csrf',403);
 if(!rateLimit(clientKey(ctx.request,'login'),30,900_000))return fail('rate-limited',429);
 let b:any;try{b=await body(ctx.request);}catch{return fail('bad-json',400);}
 const email=normalizeEmail(b?.email),pw=typeof b?.password==='string'?b.password:'';
 if(!validEmail(email)||!pw)return fail('invalid_credentials',401);
 const db=ctx.env.DB,now=Date.now(),key=`${email}|${ctx.request.headers.get('cf-connecting-ip')??'local'}`;
 const att=await db.prepare('SELECT failures,window_started_at,locked_until FROM login_attempts WHERE key=?').bind(key).first<any>();
 if(att&&att.locked_until>now)return fail('locked',429);
 const user=await db.prepare('SELECT id,email,password_hash,role FROM users WHERE email=?').bind(email).first<any>();
 const ok=user?await verifyPassword(pw,user.password_hash):(await hashPassword(pw,new Uint8Array(16)),false);
 if(!ok){
   const fresh=!att||now-att.window_started_at>900_000; const failures=fresh?1:att.failures+1;
   const locked=failures>=8?now+900_000:0;
   await db.prepare('INSERT INTO login_attempts(key,failures,window_started_at,locked_until) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET failures=excluded.failures,window_started_at=excluded.window_started_at,locked_until=excluded.locked_until').bind(key,failures,fresh?now:att.window_started_at,locked).run();
   return fail(locked?'locked':'invalid_credentials',locked?429:401);
 }
 await db.prepare('DELETE FROM login_attempts WHERE key=?').bind(key).run();
 await db.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now,user.id).run();
 const token=await createSession(ctx.env,user.id,now);
 return json({ok:true,user:{id:user.id,email:user.email,role:user.role}},200,[sessionCookie(token)]);
}
