import {SiteAuth,authErrorText} from './auth.ts';
import {clearServerToken} from '../online/arab-server.ts';
export interface AccountDeps{gameServer:string;openSheet(id:string):void;toast(text:string,ms?:number):void;myName():string;onSignedChange():void}
export interface AccountApi{readonly enabled:boolean;readonly auth:SiteAuth|null;open():void;sync(quiet?:boolean):Promise<null>}
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export function httpBase(wsUrl:string){return wsUrl.replace(/^ws/,'http').replace(/\/ws\/?$/,'').replace(/\/+$/,'');}
export function initAccount(d:AccountDeps):AccountApi{
 const auth=new SiteAuth();let ready=false;
 const msg=(t:string)=>{$('acctMsg').textContent=t;};
 async function render(){if(!ready){await auth.refresh();ready=true;}
  const s=auth.session;$('acctOut').hidden=!!s;$('acctIn').hidden=!s;
  if(s)$('acctWho').textContent=`مسجّل الدخول: ${s.user.email}${s.user.role==='admin'?' — مدير':''}`;}
 const busy=(on:boolean)=>{for(const id of['acctPwIn','acctPwUp']){const b=document.getElementById(id)as HTMLButtonElement|null;if(b)b.disabled=on;}};
 const guard=(fn:()=>Promise<void>)=>async()=>{busy(true);try{await fn();}finally{busy(false);}};
 const email=()=>($('acctEmail')as HTMLInputElement).value.trim();
 const pw=()=>($('acctPassword')as HTMLInputElement).value;
 async function done(){msg('تم تسجيل الدخول.');d.onSignedChange();await render();}
 $('acctPwIn').onclick=guard(async()=>{try{await auth.signInPassword(email(),pw());await done();}catch(e){msg(authErrorText(e));}});
 $('acctPwUp').onclick=guard(async()=>{try{await auth.signUp(email(),pw());await done();}catch(e){msg(authErrorText(e));}});
 for(const id of['acctEmail','acctPassword'])$(id).addEventListener('keydown',e=>{if((e as KeyboardEvent).key==='Enter'){e.preventDefault();$('acctPwIn').click();}});
 $('acctOutBtn').onclick=async()=>{await auth.signOut();clearServerToken();d.onSignedChange();msg('سجّلت الخروج. سجل هذا الجهاز باقٍ عليه.');await render();};
 void render();
 return{enabled:true,auth,open(){msg('');void render();d.openSheet('accountSheet');},sync:async()=>null};
}
