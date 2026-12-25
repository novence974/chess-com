/** Site-owned account client. Session is an HttpOnly cookie set by Pages Functions + D1. */
export interface AuthUser{id:string;email:string;role:'user'|'admin'}
export interface AuthSession{user:AuthUser}
export class AuthError extends Error{readonly code:string;constructor(code:string){super(code);this.code=code;}}
export class SiteAuth{
 session:AuthSession|null=null; private http:typeof fetch;
 constructor(o:{fetch?:typeof fetch}={}){this.http=o.fetch??((...a)=>fetch(...a));}
 get signedIn(){return !!this.session;}
 async refresh():Promise<AuthSession|null>{try{const r=await this.http('/api/session',{headers:{accept:'application/json'}});const d=await r.json().catch(()=>null);this.session=r.ok&&d?.signedIn?{user:d.user??{id:'',email:d.email??'',role:d.role??'user'}}:null;}catch{this.session=null;}return this.session;}
 async signUp(email:string,password:string,setupCode=''){assertEmail(email);assertPassword(password);return this.call('/api/auth/register',{email:email.trim(),password,setupCode});}
 async signInPassword(email:string,password:string){assertEmail(email);if(!password)throw new AuthError('invalid_credentials');return this.call('/api/auth/login',{email:email.trim(),password});}
 async signOut(){this.session=null;try{await this.http('/api/session',{method:'DELETE',headers:{'x-ac-request':'1'}});}catch{}}
 async accessToken(){return null;}
 private async call(path:string,body:unknown):Promise<AuthSession>{
  let r:Response;try{r=await this.http(path,{method:'POST',headers:{'content-type':'application/json','x-ac-request':'1'},body:JSON.stringify(body)});}catch{throw new AuthError('network');}
  const d=await r.json().catch(()=>null);if(!r.ok)throw new AuthError(d?.error??`http-${r.status}`);
  this.session={user:d.user};return this.session;
 }
}
export function assertEmail(email:string){if(!/^\S+@\S+\.\S+$/.test(email.trim())||email.trim().length>254)throw new AuthError('email_address_invalid');}
export function assertPassword(password:string){if(password.length<10||password.length>256)throw new AuthError('weak_password');}
export function authErrorText(e:unknown):string{const c=e instanceof AuthError?e.code:'';
 if(c==='network')return'لا يوجد اتصال. حاول مرة أخرى.';
 if(c==='invalid_credentials')return'البريد أو كلمة المرور غير صحيحة.';
 if(c==='user_already_exists')return'هذا البريد مسجّل من قبل؛ سجّل الدخول.';
 if(c==='weak_password')return'كلمة المرور ١٠ أحرف على الأقل.';
 if(c==='admin_setup_required')return'هذا بريد المدير؛ اكتب رمز تفعيل المدير الصحيح.';
 if(c==='locked'||c==='rate-limited'||c==='http-429')return'محاولات كثيرة. انتظر ١٥ دقيقة ثم حاول.';
 if(c==='email_address_invalid')return'البريد الإلكتروني غير صالح.';
 return'تعذّر تسجيل الدخول. حاول مرة أخرى.';}
