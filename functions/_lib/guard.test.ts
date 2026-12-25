import {test} from 'node:test';import assert from 'node:assert/strict';
import {gatedKind,hashPassword,rateLimit,sha256Hex,verifyPassword} from './guard.ts';
import {loginPage} from './login-page.ts';
import {register} from './auth-api.ts';
test('password hashing is salted PBKDF2 and verifies',async()=>{const h=await hashPassword('correct-horse-1');assert.match(h,/^pbkdf2-sha256\$100000\$/);assert.equal(await verifyPassword('correct-horse-1',h),true);assert.equal(await verifyPassword('wrong-password',h),false);});
test('gate paths and rate limit',()=>{assert.equal(gatedKind('/novence'),'admin');assert.equal(gatedKind('/novence.html'),'admin');assert.equal(gatedKind('/admin'),'gone');assert.equal(gatedKind('/admin.html'),'gone');assert.equal(gatedKind('/connect.html'),'connect');assert.equal(gatedKind('/api/admin/overview'),'admin-api');assert.equal(gatedKind('/'),null);assert.equal(rateLimit('t',1,1000,0),true);assert.equal(rateLimit('t',1,1000,1),false);});
test('login page is generic: colours, sign-in only, no hints',()=>{const h=loginPage({next:'/novence'});assert.match(h,/#16120F/);assert.match(h,/#C0A483/);assert.doesNotMatch(h,/مدير|إنشاء حساب|رمز|تفعيل|supabase|Google|setup/i);});
test('setup code hash is hex sha256',async()=>{assert.match(await sha256Hex('AC-TEST'),/^[0-9a-f]{64}$/);});
function mockDb(setupHash:string){
  const users:any[]=[];let hash:string|null=setupHash;
  return {users,get hash(){return hash},prepare(sql:string){let args:any[]=[];const st={bind(...v:any[]){args=v;return st;},
    async first(){if(sql.includes("key='admin_email'"))return{value:'owner@example.com'};if(sql.includes("key='admin_setup_hash'"))return hash?{value:hash}:null;if(sql.includes('FROM users'))return users.find(u=>u.email===args[0])??null;return null;},
    async run(){if(sql.startsWith('INSERT INTO users'))users.push({id:args[0],email:args[1],role:args[3]});if(sql.startsWith('DELETE FROM settings'))hash=null;return{};}};return st;}};
}
const req=(body:any)=>new Request('https://x.test/api/auth/register',{method:'POST',headers:{'content-type':'application/json','x-ac-request':'1'},body:JSON.stringify(body)});
test('owner registration: wrong code refused, correct hex-hashed code accepted once',async()=>{
  const code='AC-0123456789-ABCDEF01';const db=mockDb(await sha256Hex(code));
  const bad=await register({request:req({email:'owner@example.com',password:'long-password-1',setupCode:'AC-WRONG'}),env:{DB:db as any}});
  assert.equal(bad.status,403);assert.equal(db.users.length,0);
  const ok=await register({request:req({email:'owner@example.com',password:'long-password-1',setupCode:code.toLowerCase()}),env:{DB:db as any}});
  assert.equal(ok.status,201);assert.equal(db.users[0].role,'admin');assert.equal(db.hash,null);
});
test('ordinary user registers without any code',async()=>{
  const db=mockDb(await sha256Hex('AC-X'));
  const ok=await register({request:req({email:'sara@example.com',password:'long-password-1'}),env:{DB:db as any}});
  assert.equal(ok.status,201);assert.equal(db.users[0].role,'user');
});
