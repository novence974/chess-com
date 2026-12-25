import {SiteAuth,authErrorText} from './auth.ts';
import {clearServerToken} from '../online/arab-server.ts';
import {syncAccount} from './sync.ts';
import {allRecords,allReports,playerKey,saveRecord,saveReport} from '../profile/archive.ts';
import {loadCards,saveCards} from '../coach/memory-store.ts';
export interface AccountDeps{gameServer:string;openSheet(id:string):void;toast(text:string,ms?:number):void;myName():string;onSignedChange():void}
export interface AccountApi{readonly enabled:boolean;readonly auth:SiteAuth|null;open():void;sync(quiet?:boolean):Promise<unknown>}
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
 async function syncNow(){if(!auth.signedIn)return null;try{return await syncAccount({
   api:async(path,body)=>{const r=await fetch(path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json','x-ac-request':'1'},body:body===undefined?undefined:JSON.stringify(body)});if(!r.ok)throw new Error(String(r.status));return r.json();},
   allRecords,allReports,saveRecord,saveReport,loadCards,saveCards},playerKey(d.myName()));}catch{return null;}}
 async function done(){msg('تم تسجيل الدخول.');d.onSignedChange();await render();void syncNow();}
 $('acctPwIn').onclick=guard(async()=>{try{await auth.signInPassword(email(),pw());await done();}catch(e){msg(authErrorText(e));}});
 $('acctPwUp').onclick=guard(async()=>{try{await auth.signUp(email(),pw());await done();}catch(e){msg(authErrorText(e));}});
 for(const id of['acctEmail','acctPassword'])$(id).addEventListener('keydown',e=>{if((e as KeyboardEvent).key==='Enter'){e.preventDefault();$('acctPwIn').click();}});
 $('acctOutBtn').onclick=async()=>{await auth.signOut();clearServerToken();d.onSignedChange();msg('سجّلت الخروج. سجل هذا الجهاز باقٍ عليه.');await render();};
 void render().then(()=>syncNow());
 return{enabled:true,auth,open(){msg('');void render();d.openSheet('accountSheet');},sync:syncNow};
}
