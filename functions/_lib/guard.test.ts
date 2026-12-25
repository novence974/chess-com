import {test} from 'node:test';import assert from 'node:assert/strict';
import {gatedKind,hashPassword,rateLimit,verifyPassword} from './guard.ts';
import {loginPage} from './login-page.ts';
test('password hashing is salted PBKDF2 and verifies',async()=>{const h=await hashPassword('correct-horse-1');assert.match(h,/^pbkdf2-sha256\$100000\$/);assert.equal(await verifyPassword('correct-horse-1',h),true);assert.equal(await verifyPassword('wrong-password',h),false);});
test('gate paths and rate limit',()=>{assert.equal(gatedKind('/admin'),'admin');assert.equal(gatedKind('/connect.html'),'connect');assert.equal(gatedKind('/api/admin/overview'),'admin-api');assert.equal(gatedKind('/'),null);assert.equal(rateLimit('t',1,1000,0),true);assert.equal(rateLimit('t',1,1000,1),false);});
test('login page has site colours and no Supabase/Google/code',()=>{const h=loginPage({next:'/admin'});assert.match(h,/#16120F/);assert.match(h,/#C0A483/);assert.doesNotMatch(h,/supabase|Google|رمز الدخول/i);});
