/** Generic sign-in page. Reveals nothing about what sits behind it. */
export interface LoginPageOpts { next: string; notAdmin?: boolean }
const STYLE = `:root{--bg:#16120F;--panel:#1E1813;--gold:#C0A483;--ivory:#E9DCC6;--line:rgba(192,164,131,.35)}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:repeating-conic-gradient(rgba(192,164,131,.045) 0% 25%,transparent 0% 50%) 0 0/96px 96px,var(--bg);color:var(--ivory);font-family:system-ui,sans-serif;line-height:1.8}
main{width:min(480px,100%);margin:auto;padding:42px 18px;text-align:center}.mark{display:grid;place-items:center;width:84px;height:84px;margin:auto;border:1px solid var(--gold);font-size:50px;color:var(--gold)}
h1{font-size:clamp(34px,8vw,48px);margin:8px 0}h1 span{color:var(--gold)}.card{background:rgba(30,24,19,.97);border:1px solid var(--line);padding:24px;margin-top:18px;text-align:start;box-shadow:0 18px 48px #0008}
button{font:inherit;cursor:pointer;border:1px solid var(--gold);background:var(--gold);color:#16120F;font-weight:800;padding:12px 16px;border-radius:3px}
label{display:block;margin:12px 0 4px}input{width:100%;padding:13px;background:#100C0A;color:var(--ivory);border:1px solid var(--line);border-radius:3px;font-size:16px}input:focus{outline:2px solid var(--gold)}
.wide{width:100%;margin-top:16px}.ghost{background:transparent;color:var(--ivory);border-color:var(--line);margin-top:10px}#msg{min-height:1.8em;font-weight:700;color:var(--gold)}
@media(max-width:420px){main{padding:24px 12px}.card{padding:18px 14px}}`;
function page(title: string, body: string, script: string): string {
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title} — شطرنج العرب</title>
<style>${STYLE}</style></head><body><main>
<div class="mark" aria-hidden="true">♞</div><h1>شطرنج <span>العرب</span></h1>
<p id="msg" role="status"></p>
<section class="card">${body}</section></main>
<script>${script}</script></body></html>`;
}
const ERR = `function errText(m){return m==='invalid_credentials'?'البريد أو كلمة المرور غير صحيحة.':m==='user_already_exists'?'هذا البريد مسجّل من قبل.':m==='weak_password'?'كلمة المرور ١٠ أحرف على الأقل.':m==='locked'||m==='rate-limited'?'محاولات كثيرة. انتظر ١٥ دقيقة ثم حاول.':'تعذّر إتمام الطلب. حاول مرة أخرى.'}`;
export function loginPage(o: LoginPageOpts): string {
  const next = o.next === '/connect' ? '/connect' : '/novence';
  return page('تسجيل الدخول', `
<form id="form">
<label for="email">البريد الإلكتروني</label><input id="email" type="email" autocomplete="email" dir="ltr" required>
<label for="password">كلمة المرور</label><input id="password" type="password" autocomplete="current-password" required>
<button id="submit" class="wide" type="submit">تسجيل الدخول</button>
</form>
${o.notAdmin ? '<button id="signOut" class="ghost wide" type="button">تسجيل الخروج</button>' : ''}`,
`var next=${JSON.stringify(next)},$=function(id){return document.getElementById(id)};
function msg(t){$('msg').textContent=t}
${ERR}
$('form').onsubmit=function(e){e.preventDefault();var btn=$('submit');btn.disabled=true;msg('جارٍ تسجيل الدخول…');
fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json','x-ac-request':'1'},body:JSON.stringify({email:$('email').value,password:$('password').value})})
.then(function(r){return r.json().catch(function(){return{}}).then(function(d){if(!r.ok)throw new Error(d.error||'error');return d})})
.then(function(){location.replace(next)})
.catch(function(e){msg(errText(e.message));btn.disabled=false})};
var so=$('signOut');if(so)so.onclick=function(){fetch('/api/session',{method:'DELETE',headers:{'x-ac-request':'1'}}).then(function(){location.replace(next)})};`);
}
/** One-time account creation, served only when the private setup link checks out. */
export function setupPage(code: string): string {
  return page('إنشاء حساب', `
<form id="form">
<label for="email">البريد الإلكتروني</label><input id="email" type="email" autocomplete="email" dir="ltr" required>
<label for="password">كلمة المرور</label><input id="password" type="password" autocomplete="new-password" minlength="10" required>
<button id="submit" class="wide" type="submit">إنشاء الحساب</button>
</form>`,
`var $=function(id){return document.getElementById(id)};
function msg(t){$('msg').textContent=t}
${ERR}
$('form').onsubmit=function(e){e.preventDefault();var btn=$('submit');btn.disabled=true;msg('جارٍ إنشاء الحساب…');
fetch('/api/auth/register',{method:'POST',headers:{'content-type':'application/json','x-ac-request':'1'},body:JSON.stringify({email:$('email').value,password:$('password').value,setupCode:${JSON.stringify(code)}})})
.then(function(r){return r.json().catch(function(){return{}}).then(function(d){if(!r.ok)throw new Error(d.error||'error');return d})})
.then(function(){location.replace('/novence')})
.catch(function(e){msg(errText(e.message));btn.disabled=false})};`);
}
export function notActivatedPage(): string {
  return '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>شطرنج العرب</title><body style="background:#16120F;color:#E9DCC6;font-family:system-ui;padding:40px"><h1>غير متاح حاليًا</h1></body></html>';
}
export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-robots-tag': 'noindex, nofollow',
  }});
}
