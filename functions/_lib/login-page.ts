/** Admin login page served instead of /admin or /connect for non-admins. Site-owned D1 accounts. */
export interface LoginPageOpts { next: string; notAdmin?: boolean }
export function loginPage(o: LoginPageOpts): string {
  const next = o.next === '/connect' ? '/connect' : '/admin';
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>دخول المدير — شطرنج العرب</title>
<style>
:root{--bg:#16120F;--panel:#1E1813;--panel2:#2A211A;--gold:#C0A483;--brown:#5F4730;--green:#67A25D;--ivory:#E9DCC6;--line:rgba(192,164,131,.35)}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:repeating-conic-gradient(rgba(192,164,131,.045) 0% 25%,transparent 0% 50%) 0 0/96px 96px,var(--bg);color:var(--ivory);font-family:system-ui,sans-serif;line-height:1.8}
main{width:min(560px,100%);margin:auto;padding:42px 18px;text-align:center}.mark{display:grid;place-items:center;width:84px;height:84px;margin:auto;border:1px solid var(--gold);font-size:50px;color:var(--gold)}
h1{font-size:clamp(34px,8vw,48px);margin:8px 0}h1 span,.sub{color:var(--gold)}.card{background:rgba(30,24,19,.97);border:1px solid var(--line);padding:24px;margin-top:18px;text-align:start;box-shadow:0 18px 48px #0008}
.tabs{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--line);margin-bottom:14px}button{font:inherit;cursor:pointer;border:1px solid var(--gold);background:var(--gold);color:#16120F;font-weight:800;padding:12px 16px;border-radius:3px}
.tabs button{background:transparent;color:var(--ivory);border:0}.tabs button.active{background:rgba(192,164,131,.18);box-shadow:inset 0 -2px var(--gold)}
label{display:block;margin:12px 0 4px}input{width:100%;padding:13px;background:#100C0A;color:var(--ivory);border:1px solid var(--line);border-radius:3px;font-size:16px}input:focus{outline:2px solid var(--gold)}
.wide{width:100%;margin-top:16px}.ghost{background:transparent;color:var(--ivory);border-color:var(--line);margin-top:10px}#msg{min-height:1.8em;font-weight:700;color:var(--gold)}.note{border-inline-start:3px solid var(--gold);background:var(--panel2);padding:10px 14px;text-align:start}
@media(max-width:420px){main{padding:24px 12px}.card{padding:18px 14px}}
</style></head><body><main>
<div class="mark" aria-hidden="true">♞</div><h1>شطرنج <span>العرب</span></h1><p class="sub">— دخول المدير —</p>
${o.notAdmin ? '<p class="note">أنت مسجّل الدخول، لكن حسابك ليس مديرًا. سجّل الخروج ثم ادخل بحساب المدير.</p>' : '<p>هذه الصفحة لمدير الموقع فقط.</p>'}
<p id="msg" role="status"></p>
<section class="card"><div class="tabs"><button id="tabIn" class="active" type="button">تسجيل الدخول</button><button id="tabUp" type="button">إنشاء حساب</button></div>
<form id="form">
<label for="email">البريد الإلكتروني</label><input id="email" type="email" autocomplete="email" dir="ltr" required>
<label for="password">كلمة المرور</label><input id="password" type="password" autocomplete="current-password" minlength="10" required>
<div id="setupRow" hidden><label for="setupCode">رمز تفعيل المدير (أول مرة فقط)</label><input id="setupCode" dir="ltr" autocomplete="one-time-code"></div>
<button id="submit" class="wide" type="submit">تسجيل الدخول</button>
</form>
${o.notAdmin ? '<button id="signOut" class="ghost wide" type="button">تسجيل الخروج من هذا الحساب</button>' : ''}
<p>حساب الموقع نفسه، بلا Supabase وبلا رسائل بريد. كلمة المرور ١٠ أحرف على الأقل.</p>
</section></main>
<script>
var next=${JSON.stringify(next)},mode='login',$=function(id){return document.getElementById(id)};
function msg(t){$('msg').textContent=t}
function setMode(m){mode=m;$('tabIn').className=m==='login'?'active':'';$('tabUp').className=m==='register'?'active':'';$('submit').textContent=m==='login'?'تسجيل الدخول':'إنشاء الحساب';$('setupRow').hidden=m!=='register';$('password').autocomplete=m==='login'?'current-password':'new-password';msg('')}
$('tabIn').onclick=function(){setMode('login')};$('tabUp').onclick=function(){setMode('register')};
$('form').onsubmit=function(e){e.preventDefault();var btn=$('submit');btn.disabled=true;msg(mode==='login'?'جارٍ تسجيل الدخول…':'جارٍ إنشاء الحساب…');
fetch('/api/auth/'+mode,{method:'POST',headers:{'content-type':'application/json','x-ac-request':'1'},body:JSON.stringify({email:$('email').value,password:$('password').value,setupCode:$('setupCode').value})})
.then(function(r){return r.json().catch(function(){return{}}).then(function(d){if(!r.ok)throw new Error(d.error||'error');return d})})
.then(function(d){if(d.user&&d.user.role!=='admin'){msg('تم، لكن هذا الحساب ليس مديرًا.');btn.disabled=false;return}location.replace(next)})
.catch(function(e){var m=e.message;msg(m==='invalid_credentials'?'البريد أو كلمة المرور غير صحيحة.':m==='user_already_exists'?'هذا البريد مسجّل من قبل؛ سجّل الدخول.':m==='weak_password'?'كلمة المرور ١٠ أحرف على الأقل.':m==='admin_setup_required'?'هذا بريد المدير؛ اكتب رمز تفعيل المدير الصحيح.':m==='locked'||m==='rate-limited'?'محاولات كثيرة. انتظر ١٥ دقيقة ثم حاول.':'تعذّر إتمام الطلب. حاول مرة أخرى.');btn.disabled=false})};
var so=$('signOut');if(so)so.onclick=function(){fetch('/api/session',{method:'DELETE',headers:{'x-ac-request':'1'}}).then(function(){location.replace(next)})};
</script></body></html>`;
}
export function notActivatedPage(): string {
  return '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>الحسابات غير مفعلة</title><body style="background:#16120F;color:#E9DCC6;font-family:system-ui;padding:40px"><h1>الحسابات غير مفعلة بعد</h1><p>قاعدة حسابات الموقع غير مربوطة.</p></body></html>';
}
export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
  }});
}
