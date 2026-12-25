/** Site-owned accounts on Cloudflare D1. No Supabase Auth dependency. */
export interface D1Prepared { bind(...v: unknown[]): D1Prepared; first<T=any>(): Promise<T|null>; all<T=any>(): Promise<{results:T[]}>; run(): Promise<any>; }
export interface D1DB { prepare(sql:string): D1Prepared; batch?(s:D1Prepared[]):Promise<any[]>; }
export interface Env { DB?: D1DB; }
export const SESSION_COOKIE='ac_session';
const SESSION_MS=30*24*3600_000;
export const configured=(env:Env)=>!!env.DB;
export function parseCookies(h:string|null){const o:Record<string,string>={};for(const p of (h??'').split(';')){const i=p.indexOf('=');if(i>0)o[p.slice(0,i).trim()]=decodeURIComponent(p.slice(i+1).trim());}return o;}
const cookie=(v:string,max:number)=>`${SESSION_COOKIE}=${encodeURIComponent(v)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${max}`;
export const sessionCookie=(t:string)=>cookie(t,SESSION_MS/1000);
export const clearedCookies=()=>[cookie('',0),'ac_access=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0','ac_refresh=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0'];
const enc=new TextEncoder();
const b64=(b:ArrayBuffer|Uint8Array)=>{const u=b instanceof Uint8Array?b:new Uint8Array(b);let s='';for(const x of u)s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
const unb64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
export async function sha256(s:string){return b64(await crypto.subtle.digest('SHA-256',enc.encode(s)));}
export async function sha256Hex(s:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
const ITER=100_000;
export async function hashPassword(pw:string,salt=crypto.getRandomValues(new Uint8Array(16)),iter=ITER){
 const key=await crypto.subtle.importKey('raw',enc.encode(pw),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:iter},key,256);
 return `pbkdf2-sha256$${iter}$${b64(salt)}$${b64(bits)}`;
}
function timingSafe(a:Uint8Array,b:Uint8Array){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=(a[i]??0)^(b[i]??0);return d===0;}
export async function verifyPassword(pw:string,stored:string){
 const p=stored.split('$'); if(p.length!==4||p[0]!=='pbkdf2-sha256')return false;
 const iter=Number(p[1]); if(!Number.isInteger(iter)||iter<100_000||iter>1_000_000)return false;
 const calc=await hashPassword(pw,unb64(p[2]!),iter); return timingSafe(enc.encode(calc),enc.encode(stored));
}
export interface SessionUser{id:string;email:string;role:'user'|'admin'}
export async function createSession(env:Env,userId:string,now=Date.now()){
 const token=b64(crypto.getRandomValues(new Uint8Array(32)));
 await env.DB!.prepare('INSERT INTO sessions(token_hash,user_id,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)').bind(await sha256(token),userId,now,now+SESSION_MS,now).run();
 return token;
}
export async function verifySession(env:Env,cookieHeader:string|null,now=Date.now()):Promise<{user:SessionUser;role:'user'|'admin';setCookies:string[]}|null>{
 if(!env.DB)return null; const token=parseCookies(cookieHeader)[SESSION_COOKIE]; if(!token||token.length>200)return null;
 const row=await env.DB.prepare(`SELECT u.id,u.email,u.role,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`).bind(await sha256(token)).first<any>();
 if(!row)return null;
 if(row.expires_at<=now){await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(token)).run();return null;}
 await env.DB.prepare('UPDATE sessions SET last_seen_at=? WHERE token_hash=?').bind(now,await sha256(token)).run();
 const user={id:String(row.id),email:String(row.email),role:row.role==='admin'?'admin':'user'} as SessionUser;
 return {user,role:user.role,setCookies:[]};
}
export async function destroySession(env:Env,cookieHeader:string|null){const t=parseCookies(cookieHeader)[SESSION_COOKIE];if(env.DB&&t)await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(t)).run();}
const buckets=new Map<string,{count:number;resetAt:number}>();
export function rateLimit(key:string,limit:number,windowMs:number,now=Date.now()){const b=buckets.get(key);if(!b||b.resetAt<=now){buckets.set(key,{count:1,resetAt:now+windowMs});return true;}b.count++;return b.count<=limit;}
export const clientKey=(r:Request,scope:string)=>`${scope}:${r.headers.get('cf-connecting-ip')??'local'}`;
export function csrfOk(r:Request){if(r.headers.get('x-ac-request')!=='1')return false;const o=r.headers.get('origin');if(!o)return true;try{return new URL(o).host===new URL(r.url).host;}catch{return false;}}
export function json(body:unknown,status=200,setCookies:string[]=[]){const h=new Headers({'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','strict-transport-security':'max-age=31536000; includeSubDomains','referrer-policy':'strict-origin-when-cross-origin','permissions-policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()','x-frame-options':'DENY'});for(const c of setCookies)h.append('set-cookie',c);return new Response(JSON.stringify(body),{status,headers:h});}
export function gatedKind(pathname:string):'admin'|'connect'|'admin-api'|'gone'|null{const p=pathname.replace(/\/+$/,'')||'/';if(p==='/novence'||p==='/novence.html')return'admin';if(p==='/admin'||p==='/admin.html')return'gone';if(p==='/connect'||p==='/connect.html')return'connect';if(p.startsWith('/api/admin/'))return'admin-api';return null;}
export const normalizeEmail=(e:unknown)=>typeof e==='string'?e.trim().toLowerCase():'';
export const validEmail=(e:string)=>/^\S+@\S+\.\S+$/.test(e)&&e.length<=254;
