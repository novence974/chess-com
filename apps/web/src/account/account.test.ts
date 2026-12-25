import {test} from 'node:test';import assert from 'node:assert/strict';
import {SiteAuth,authErrorText,AuthError} from './auth.ts';
test('site auth register/login/logout uses same-origin API only',async()=>{
 const calls:string[]=[];
 const f=async(url:string,init?:RequestInit)=>{calls.push(url);const d=url==='/api/session'&&init?.method==='DELETE'?{ok:true}:{ok:true,user:{id:'u1',email:'sara@x.com',role:'user'}};return new Response(JSON.stringify(d),{status:200,headers:{'content-type':'application/json'}});};
 const a=new SiteAuth({fetch:f as typeof fetch});
 assert.equal((await a.signUp('sara@x.com','correct-horse-1')).user.email,'sara@x.com');
 await a.signOut();assert.equal(a.signedIn,false);
 assert.equal((await a.signInPassword('sara@x.com','correct-horse-1')).user.id,'u1');
 assert.deepEqual(calls,['/api/auth/register','/api/session','/api/auth/login']);
});
test('arabic errors',()=>{assert.match(authErrorText(new AuthError('invalid_credentials')),/غير صحيحة/);assert.match(authErrorText(new AuthError('locked')),/انتظر/);});
