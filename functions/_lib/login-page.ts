/**
 * The login page the middleware serves INSTEAD of /admin or /connect HTML
 * when the visitor is not a verified admin. The real page (and the bot
 * tools on it) never reaches a guest or a normal user.
 *
 * Sign-in happens directly against Supabase Auth (email+password, emailed
 * code, Google, password reset); the resulting tokens are handed to
 * /api/session, which validates them server-side and stores them in
 * HttpOnly cookies. Only public values (project URL + anon key) are here.
 */

export interface LoginPageOpts {
  supabaseUrl: string;
  anonKey: string;
  google: boolean;
  /** Where to go after sign-in: /admin or /connect. */
  next: string;
  /** True when signed in but not admin: explain instead of a bare form. */
  notAdmin?: boolean;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function loginPage(o: LoginPageOpts): string {
  const cfg = JSON.stringify({ url: o.supabaseUrl, anon: o.anonKey, next: o.next, google: o.google })
    .replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>دخول المدير — شطرنج العرب</title>
<style>
  :root{--felt:#16211d;--panel:#1d2b26;--panel2:#22332c;--copper:#d3b078;--ivory:#f0eadb;--sage:#c9cfc0;--line:#3d4f45}
  *{box-sizing:border-box}
  body{font-family:system-ui,sans-serif;margin:0;background:var(--felt);color:var(--ivory);line-height:1.9}
  .topbar{display:flex;justify-content:space-between;align-items:center;padding:14px 22px;border-bottom:2px solid var(--copper);background:var(--panel)}
  .brand{font-weight:800;font-size:20px;color:var(--ivory);text-decoration:none}
  .brand span{color:var(--copper)}
  .ledger-no{color:var(--sage);font-size:13px;letter-spacing:1px}
  main{max-width:520px;margin:0 auto;padding:36px 18px 56px}
  h1{font-size:30px;margin:6px 0 2px}
  .sub{color:var(--sage);margin:0 0 8px}
  a{color:var(--copper)}
  .card{background:var(--panel);border:1px solid var(--line);border-top:3px solid var(--copper);border-radius:4px;padding:22px;margin:16px 0;box-shadow:0 12px 32px rgba(0,0,0,.35)}
  .tabs{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--line);border-radius:4px;overflow:hidden;margin-bottom:14px}
  .tabs button{margin:0;border-radius:0;background:var(--panel2);color:var(--sage);padding:12px;font-size:16px}
  .tabs button.active{background:var(--copper);color:#1d2419}
  label{display:block;margin:12px 0 4px;color:var(--sage)}
  input{width:100%;padding:12px;border-radius:4px;border:1px solid var(--line);background:#101814;color:var(--ivory);font-size:16px}
  input:focus{outline:2px solid var(--copper);outline-offset:1px}
  button{padding:12px 18px;margin:10px 4px 6px 0;border:0;border-radius:4px;background:var(--copper);color:#1d2419;font-size:16px;font-weight:800;cursor:pointer}
  button.ghost{background:var(--panel2);color:var(--ivory);border:1px solid var(--line)}
  .wide{width:100%;margin-inline:0}
  .row{display:flex;flex-wrap:wrap;gap:6px}
  #msg{font-weight:700;min-height:1.9em;color:var(--copper)}
  .note{border-inline-start:4px solid var(--copper);background:var(--panel2);padding:10px 14px;border-radius:4px}
  .foot{color:var(--sage);font-size:13px;text-align:center}
</style>
</head>
<body>
<header class="topbar"><a class="brand" href="./">شطرنج <span>العرب</span></a><span class="ledger-no">سجل المدير · ADMIN LEDGER</span></header>
<main>
  <h1>دخول المدير</h1>
  <p class="sub">Admin sign-in · لوحة المدير لصاحب الموقع فقط</p>
  ${o.notAdmin
    ? '<p class="note">أنت مسجّل الدخول، لكن حسابك ليس مديراً. هذه الصفحة لمدير الموقع فقط. سجّل الخروج ثم ادخل بحساب المدير إن كان لك حساب آخر.</p>'
    : '<p>هذه الصفحة لمدير الموقع فقط، ولا تظهر أدواتها إلا بعد تسجيل الدخول بحساب المدير.</p>'}
  <p id="msg" role="status"></p>

  <section class="card" id="loginCard">
    <div class="tabs" role="tablist">
      <button id="tabIn" type="button" class="active">تسجيل الدخول</button>
      <button id="tabUp" type="button">إنشاء حساب جديد</button>
    </div>
    <label for="email">البريد الإلكتروني</label>
    <input id="email" type="email" autocomplete="email" dir="ltr">
    <label for="password">كلمة المرور</label>
    <input id="password" type="password" autocomplete="current-password">
    <button id="signIn" type="button" class="wide">تسجيل الدخول</button>
    <button id="signUp" type="button" class="wide" hidden>إنشاء الحساب</button>
    <div class="row">
      <button id="sendCode" type="button" class="ghost">أرسل رمزاً إلى بريدي</button>
      <button id="reset" type="button" class="ghost">نسيت كلمة المرور</button>
    </div>
    <div id="codeRow" hidden>
      <label for="code">الرمز المرسل إلى بريدك</label>
      <input id="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr">
      <button id="verifyCode" type="button">تأكيد الرمز</button>
    </div>
    <div id="googleRow" hidden>
      <button id="google" type="button" class="ghost wide">المتابعة بحساب Google</button>
    </div>
    <div id="signOutRow" hidden>
      <button id="signOut" type="button" class="ghost">تسجيل الخروج من هذا الحساب</button>
    </div>
  </section>

  <section class="card" id="recoveryCard" hidden>
    <h2>كلمة مرور جديدة</h2>
    <label for="newPassword">كلمة المرور الجديدة (٨ أحرف على الأقل)</label>
    <input id="newPassword" type="password" autocomplete="new-password">
    <button id="setPassword" type="button">حفظ كلمة المرور</button>
  </section>
  <p class="foot">أول مرة؟ أنشئ حسابك من تبويب «إنشاء حساب جديد» أو بـGoogle، ثم يُمنح حسابك دور المدير. · New here? Create your account first.</p>
</main>
<script>
var CFG = ${cfg};
var $ = function (id) { return document.getElementById(id); };
function msg(t) { $('msg').textContent = t; }
function email() { return $('email').value.trim(); }
function validEmail() { return /^\\S+@\\S+\\.\\S+$/.test(email()); }

function supa(path, body, bearer, method) {
  return fetch(CFG.url + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: Object.assign({ apikey: CFG.anon, 'content-type': 'application/json' },
      bearer ? { authorization: 'Bearer ' + bearer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body)
  }).then(function (r) {
    return r.text().then(function (t) {
      var d = null; try { d = t ? JSON.parse(t) : null; } catch (e) {}
      if (!r.ok) throw new Error((d && (d.error_code || d.msg || d.message)) || ('http-' + r.status));
      return d;
    });
  });
}

function finish(tokens) {
  return fetch('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-ac-request': '1' },
    body: JSON.stringify({ access_token: tokens.access_token, refresh_token: tokens.refresh_token })
  }).then(function (r) {
    if (!r.ok) throw new Error('session-' + r.status);
    location.replace(CFG.next);
  });
}

function fail(e) {
  var m = String(e && e.message || e);
  if (/invalid_credentials|invalid_grant/.test(m)) msg('البريد أو كلمة المرور غير صحيحة.');
  else if (/user_already_exists|already registered/.test(m)) msg('هذا البريد مسجّل من قبل؛ سجّل الدخول أو استرجع كلمة المرور.');
  else if (/weak_password|password/.test(m)) msg('كلمة المرور قصيرة؛ ٨ أحرف على الأقل.');
  else if (/rate|429/.test(m)) msg('طلبات كثيرة. انتظر دقيقة ثم حاول.');
  else if (/otp|token.*expired|403/.test(m)) msg('الرمز غير صحيح أو انتهت صلاحيته. اطلب رمزاً جديداً.');
  else msg('تعذّر إتمام الطلب. حاول مرة أخرى.');
}

// Back from Google or a password-reset link: tokens arrive in the URL hash.
var hash = new URLSearchParams(location.hash.replace(/^#/, ''));
var hashAccess = hash.get('access_token'), hashRefresh = hash.get('refresh_token');
if (hashAccess && hashRefresh && hash.get('type') === 'recovery') {
  history.replaceState(null, '', location.pathname);
  $('loginCard').hidden = true;
  $('recoveryCard').hidden = false;
  msg('اختر كلمة مرور جديدة لحسابك.');
  $('setPassword').onclick = function () {
    var pw = $('newPassword').value;
    if (pw.length < 8) { msg('كلمة المرور ٨ أحرف على الأقل.'); return; }
    supa('/auth/v1/user', { password: pw }, hashAccess, 'PUT')
      .then(function () { return finish({ access_token: hashAccess, refresh_token: hashRefresh }); })
      .catch(fail);
  };
} else if (hashAccess && hashRefresh) {
  history.replaceState(null, '', location.pathname);
  msg('جارٍ تسجيل الدخول…');
  finish({ access_token: hashAccess, refresh_token: hashRefresh }).catch(fail);
}

if (CFG.google) $('googleRow').hidden = false;
function setMode(up) {
  $('tabIn').className = up ? '' : 'active';
  $('tabUp').className = up ? 'active' : '';
  $('signIn').hidden = up;
  $('signUp').hidden = !up;
  $('password').autocomplete = up ? 'new-password' : 'current-password';
  msg(up ? 'أنشئ حسابك ببريدك وكلمة مرور من ٨ أحرف على الأقل.' : '');
}
$('tabIn').onclick = function () { setMode(false); };
$('tabUp').onclick = function () { setMode(true); };
if (${o.notAdmin ? 'true' : 'false'}) $('signOutRow').hidden = false;

$('signIn').onclick = function () {
  if (!validEmail()) { msg('اكتب بريدك الإلكتروني.'); return; }
  msg('جارٍ تسجيل الدخول…');
  supa('/auth/v1/token?grant_type=password', { email: email(), password: $('password').value })
    .then(finish).catch(fail);
};
$('signUp').onclick = function () {
  if (!validEmail()) { msg('اكتب بريدك الإلكتروني.'); return; }
  if ($('password').value.length < 8) { msg('كلمة المرور ٨ أحرف على الأقل.'); return; }
  msg('جارٍ إنشاء الحساب…');
  supa('/auth/v1/signup', { email: email(), password: $('password').value,
    options: { emailRedirectTo: location.origin + CFG.next } })
    .then(function (d) {
      if (d && d.access_token) return finish(d);
      msg('أُنشئ الحساب. أكّد بريدك من الرسالة التي وصلتك، ثم سجّل الدخول.');
    }).catch(fail);
};
$('sendCode').onclick = function () {
  if (!validEmail()) { msg('اكتب بريدك الإلكتروني.'); return; }
  msg('نرسل الرمز…');
  supa('/auth/v1/otp', { email: email(), create_user: true })
    .then(function () { $('codeRow').hidden = false; msg('أرسلنا رمز الدخول إلى ' + email()); $('code').focus(); })
    .catch(fail);
};
$('verifyCode').onclick = function () {
  supa('/auth/v1/verify', { type: 'email', email: email(), token: $('code').value.trim() })
    .then(finish).catch(fail);
};
$('reset').onclick = function () {
  if (!validEmail()) { msg('اكتب بريدك الإلكتروني أولاً، ثم اضغط الاسترجاع.'); return; }
  supa('/auth/v1/recover', { email: email(), options: { redirectTo: location.origin + CFG.next } })
    .then(function () { msg('إن كان هذا البريد مسجّلاً، ستصلك رسالة لتعيين كلمة مرور جديدة.'); })
    .catch(fail);
};
$('google').onclick = function () {
  location.href = CFG.url + '/auth/v1/authorize?provider=google&redirect_to=' +
    encodeURIComponent(location.origin + CFG.next);
};
$('signOut').onclick = function () {
  fetch('/api/session', { method: 'DELETE', headers: { 'x-ac-request': '1' } })
    .then(function () { location.replace(CFG.next); });
};
</script>
</body>
</html>`;
}

/** Shown at /admin before Supabase env vars exist: accounts not activated. */
export function notActivatedPage(): string {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>الحسابات غير مفعّلة بعد — شطرنج العرب</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#16211d;color:#f0eadb;line-height:1.9}main{max-width:560px;margin:0 auto;padding:32px 18px}a{color:#d3b078}</style>
</head>
<body><main>
<p><a href="./">← شطرنج العرب</a></p>
<h1>الحسابات غير مفعّلة بعد</h1>
<p>لوحة المدير تعمل بعد تفعيل حسابات Supabase (خطوات التفعيل في
<code>apps/server/db/README-accounts.md</code> بالمستودع). حتى ذلك الحين
يبقى الموقع كما هو، وصفحة الربط محمية بقفل كلمة سر المالك المحلي فقط.</p>
<p>Accounts are not activated yet. See <code>apps/server/db/README-accounts.md</code>.</p>
</main></body></html>`;
}

export function htmlResponse(body: string, status = 200, setCookies: string[] = []): Response {
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex, nofollow',
    'content-security-policy':
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
      "connect-src 'self' https://ptwopgpbygrdwdwpngdz.supabase.co; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  });
  for (const c of setCookies) headers.append('set-cookie', c);
  return new Response(body, { status, headers });
}

export { esc as escapeHtml };
