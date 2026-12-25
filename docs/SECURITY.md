# الأمان في شطرنج العرب: ما هو محمي، وما حدوده بصراحة

العربية أولاً، وملخص إنجليزي كامل في آخر الملف. تفعيل الحسابات خطوة بخطوة في
[ACCOUNTS.md](ACCOUNTS.md).

## بصراحة أولاً: لا يوجد أمان ١٠٠٪

لا موقع ولا تطبيق آمن بنسبة ١٠٠٪، ومن يعد بذلك لا يصدق. الذي نفعله هنا:
نضيّق سطح الهجوم قدر الإمكان، ونحمي الأشياء الحساسة فعلاً (توكن البوت،
بيانات الحسابات، صلاحية المدير) بطبقات مستقلة، ونقول بوضوح ما الذي لا
نستطيع حمايته:

- **المحرك مفتوح المصدر** برخصة MIT، وكود الموقع المنشور ظاهر لأي زائر
  (هذا طبيعي في أي موقع). التعتيم الخفيف في البناء يصعّب القراءة ولا يخفي
  شيئاً حقيقياً. لا سرّ في الكود أصلاً، فلا شيء يُسرق منه.
- **ملفات JS تحت `/assets/`** قابلة للجلب برابط مباشر إن عُرف اسمها، حتى
  ملفات صفحتي المدير والربط. المحمي خادمياً هو **الصفحة نفسها وبيانات
  المدير**، لا ملفات الكود المفتوحة المصدر.
- **جلسة الحساب في المتصفح**: توكنات Supabase وLichess وتوكن ضيف خادم
  اللعب محفوظة في `sessionStorage`، فتموت مع إغلاق التبويب ولا تبقى على
  الجهاز (النسخ القديمة في `localStorage` تُرحَّل إليها وتُحذف عند أول
  زيارة بعد التحديث، فلا يُسجَّل خروج أحد بسبب التحديث نفسه؛ جلسة المدير
  وحدها في كوكيز HttpOnly). هذا يضيّق التعرض ولا يلغيه: أي ثغرة XSS
  داخل التبويب نفسه ما زالت تصل إلى التوكنات، وسياسة CSP الصارمة أدناه
  تقلل هذا الخطر كثيراً ولا تلغيه. الحل الكامل لاحقاً وسيط (proxy)
  بكوكيز HttpOnly بحيث لا تصل التوكنات إلى جافاسكربت الصفحة أصلاً.
  لا تستخدم حساب المدير على جهاز لا تثق به.
- **عنوان خادم اللعب من رابط**: `?server=` لا يقبل إلا عنواني خادمنا
  (`wss://arab-chess-server.fly.dev/ws` ونمط Cloud Run في
  `europe-west1`)، وأي قيمة محفوظة غير مطابقة تُحذف ولا تُستخدم، حتى لا
  يوجّه رابط مصطنع اتصال اللعب — الذي يحمل توكن الضيف وتوكن الحساب في
  تحيته — إلى خادم غريب. أما `VITE_GAME_SERVER` وقت البناء فموثوق كما
  هو، لأنه قرار من ينشر الموقع لا من يرسل رابطاً.
- **توكن البوت** لا يغادر جهاز المالك: مشفّر بـ AES-GCM بمفتاح مشتق من
  كلمة سر المالك (PBKDF2)، وصفحة `/connect` فوق ذلك محجوبة خادمياً عن
  غير المدير بعد تفعيل الحسابات. لكن من يملك الجهاز وكلمة السر يملك
  التوكن؛ كلمة سر ضعيفة أو جهاز مخترق يهزم الطبقتين.
- **مفتاح Supabase العام (anon/publishable) ليس سراً** بتصميم Supabase؛
  يظهر في المتصفح عمداً. الحماية الحقيقية هي قواعد RLS في قاعدة البيانات:
  كل مستخدم يرى صفوفه فقط، ولا طريق من العميل لمنح دور `admin`.
  أما مفتاح `service_role`/`secret` فيتجاوز RLS كلها: **لا يوضع أبداً**
  في المستودع ولا Cloudflare Pages ولا المتصفح ولا المحادثة.
- **حدود المعدل** في Pages Functions داخل ذاكرة كل isolate: مصدّ تخمين
  لا حصة عالمية. Supabase Auth وLichess لهما حدودهما أيضاً.
- **الخطوط من Google Fonts** حالياً (ليست مستضافة ذاتياً بعد): طلب الخط
  يكشف عنوان IP الزائر لـ Google. الاستضافة الذاتية تحسين معروف مؤجل.
- **إمكانية الوصول ناقصة**: دعم لوحة المفاتيح وقارئ الشاشة في اللوحة
  غير مكتمل. هذا نقص حقيقي معروف، لا نخفيه.

## رؤوس الأمان (Cloudflare Pages)

المصدر: [`apps/web/public/_headers`](../apps/web/public/_headers)، ونسخة
مطابقة في `vercel.json` لمن ينشر هناك. تنطبق على الملفات الثابتة؛ ردود
Pages Functions (صفحة دخول المدير) تحمل رؤوسها الخاصة في الكود.

| الرأس | القيمة | لماذا |
| --- | --- | --- |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | HTTPS دائماً سنة كاملة. بلا `preload` لأننا لم نقدّم النطاق لقائمة المتصفحات. |
| `X-Content-Type-Options` | `nosniff` | المتصفح لا يخمّن نوع الملف. |
| `X-Frame-Options` + `frame-ancestors 'none'` | `DENY` / `'none'` | لا أحد يضمّن الموقع في إطار (ضد clickjacking). |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | لا تتسرب مسارات/استعلامات لمواقع أخرى؛ أبقينا الأصل فقط حتى لا تنكسر واجهات Lichess/Chess.com. |
| `Permissions-Policy` | منع الكاميرا/المايك/الموقع/الدفع/USB وغيرها، وإبقاء `fullscreen` و`clipboard` و`screen-wake-lock` و`web-share` و`autoplay` و`gamepad` للموقع نفسه (Babylon يستدعي `navigator.getGamepads` عند إقلاع 3D ومنعه يكسر الطاولة) | الموقع لا يحتاج أي حساس؛ وما يحتاجه (ملء الشاشة، النسخ، إبقاء الشاشة أثناء عمل البوت) باقٍ له وحده. |
| `Cross-Origin-Opener-Policy` | `same-origin` | عزل نافذة الموقع عن النوافذ الأخرى. الدخول عبر Lichess/Google إعادة توجيه في نفس التبويب فلا ينكسر. |
| `Cross-Origin-Resource-Policy` | `same-origin` | لا موقع آخر يضمّن ملفاتنا كموارد. |
| `X-Permitted-Cross-Domain-Policies` | `none` | لا سياسات Flash/PDF قديمة. |

لم نضف `Cross-Origin-Embedder-Policy`: لا نحتاج `SharedArrayBuffer`
(المحرك أحادي الخيط)، وفرضها يكسر خطوط Google. نضيفها فقط إن احتجنا
خيوط WASM يوماً، مع استضافة الخطوط ذاتياً.

### سياسة CSP: ما حُذف وما بقي ولماذا

قبل هذا التحصين كانت CSP تسمح بـ `'unsafe-inline'` للسكربت والستايل
و`blob:` للسكربت ونطاقَي صور خارجيين و`wss://*.supabase.co`. الآن:

- **لا `'unsafe-inline'` في `script-src` ولا `style-src`**: السكربت
  المضمّن الوحيد (ثيم ما قبل الرسم في `index.html`) ومعالج `onload`
  الوحيد (تحميل الخط) وكتلتا `<style>` المضمّنتان (`404.html` و
  `novence.html`) مسموحة ببصمة `sha256` دقيقة لنصها. أي سكربت مضمّن آخر
  يُرفض. ⚠️ إن تغيّر نص أي منها (حتى لون واحد) يجب تحديث البصمة في
  `_headers` و`vercel.json` وإلا توقف الثيم/تبديل الخط/ستايل الصفحة
  (الموقع نفسه يبقى يعمل). أمر إعادة الحساب أسفل هذا القسم.
- **لا `blob:` في `script-src`**: لا كود يبني سكربتاً من blob.
- **حُذف `lichess.org` و`chess.com` من `img-src`**: لا صور خارجية في
  الموقع؛ قطع الشطرنج SVG من `data:` وصور الأخطاء من `blob:`.
- **حُذف `data:` من `font-src` و`media-src`** وحُذف `lichess.org` من
  `form-action` (لا نماذج خارجية؛ OAuth إعادة توجيه لا نموذج) وحُذف
  `wss://*.supabase.co` (لا Realtime في الكود؛ REST فقط).
- **أُضيف `frame-src 'none'` و`manifest-src 'self'`** صراحة بدل الاعتماد
  على `default-src`.

وما بقي، وكلٌّ لسبب في الكود:

- `'wasm-unsafe-eval'`: لازم لترجمة WASM محرك العرب ومفكّك meshopt.
  لا يوجد `'unsafe-eval'`؛ لا `eval()` ولا `new Function` في الكود.
- `worker-src 'self' blob:`: مفكّك meshopt (حزم القطع ثلاثية الأبعاد)
  يشغّل عامل فكّه من رابط blob. عامل المحرك نفسه ملف من نفس الأصل.
- `style-src-attr 'unsafe-inline'`: الواجهة تضبط ستايلات عناصر وقت
  التشغيل. خطرها أقل بكثير من سكربت مضمّن، وإزالتها تحتاج إعادة عمل
  في الواجهة.
- `connect-src blob:`: نسيج بيئة الاستوديو HDR يُولّد في المتصفح
  ويجلبه Babylon من رابط blob.
- `https://*.supabase.co`: حتى يُنشأ مشروع Supabase لا نعرف نطاقه
  الدقيق. **بعد التفعيل ضيّقه** إلى `https://<project-ref>.supabase.co`
  (خطوة في [ACCOUNTS.md](ACCOUNTS.md)).
- `fonts.googleapis.com` / `fonts.gstatic.com`: الخطوط غير مستضافة
  ذاتياً بعد.
- خادم المباريات الاختياري (`VITE_GAME_SERVER`) **غير مسموح** في CSP
  حالياً: عند نشره أضف نطاقه الدقيق `wss://<host>` إلى `connect-src`،
  ولا تضف `wss:` وحدها أبداً (تفتح أي خادم).

الأفضل مستقبلاً نقل ستايل `novence.html` إلى ملف CSS خارجي (كما حدث مع
`connect.html`) فلا تبقى بصمة هشّة تتغير مع كل تعديل تصميم.

إعادة حساب البصمات بعد أي تغيير في النصوص المضمّنة. ⚠️ احسبها من
**ناتج البناء** `apps/web/dist/` لا من المصدر: Vite يصغّر CSS المضمّن
في HTML فيتغير نصه وبصمته (السكربت والمعالج لا يتغيران):

```bash
npm run build
python3 - <<'PY'
import re, hashlib, base64
def h(s): return 'sha256-' + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
for p in ['apps/web/dist/index.html', 'apps/web/dist/player.html',
          'apps/web/dist/connect.html', 'apps/web/dist/novence.html',
          'apps/web/dist/404.html']:
    t = open(p).read()
    for m in re.finditer(r'<script>(.*?)</script>', t, re.S): print(p, 'script', h(m.group(1)))
    for m in re.finditer(r'<style>(.*?)</style>', t, re.S): print(p, 'style', h(m.group(1)))
    for m in re.finditer(r'\bon\w+="([^"]*)"', t): print(p, 'handler', h(m.group(1)))
PY
```

### عامل الخدمة (Service Worker)

`sw.js` لا يخزّن أبداً: الصفحات الخاصة و`/connect`، أي `/api/`، وأي
رابط يحمل `code` أو `token` (روابط عودة OAuth). صفحتا المالك/المدير
تذهبان للشبكة مباشرة، فلا تُقدَّم نسخة مخزنة ولا صفحة بديلة عند انقطاع
الشبكة. بقية الموقع يعمل دون اتصال كما كان.

## تدقيق التبعيات (٢٠٢٦-١٢-٢٤)

- `npm audit` لم يعمل في بيئة الفحص: نقطة تدقيق سجل npm ردّت
  `403 policy_denied`. لم نتظاهر بنتيجة لم نحصل عليها؛ فحصنا بدلاً منه
  قاعدة [OSV](https://osv.dev) بكل الحزم المثبتة من `package-lock.json`:
  **٦٨ حزمة خارجية، صفر ثغرات معروفة** وقت الفحص.
- إصدارات أحدث موجودة بلا ثغرات معروفة: Babylon ‏9.38.1 ← 9.40.0،
  Vite ‏8.4.1 ← 8.4.6، `ws` ‏8.23.2 ← 8.23.4 (داخل النطاق المسموح،
  يكفي `npm update ws`)، Playwright وTypeScript بإصدارات رئيسية أحدث
  (7.x) لا نرقّيها عشوائياً. الخطة: ترقيات patch/minor في دفعة واحدة
  مع تشغيل الاختبارات والبناء، والإصدارات الرئيسية وحدها بقرار منفصل.
- ⚠️ `apps/mobile` (عمل جارٍ) يطلب `@capacitor/*@^9.2.1` وهو إصدار
  غير موجود في سجل npm وقت الفحص، فيفشل `npm ci` من جذر المستودع.
  يجب إصلاحه (إصدار موجود فعلياً) قبل الدمج، وإلا انكسر بناء Cloudflare
  أيضاً. حزم الجوال غير داخلة في `package-lock.json` فلم تُدقَّق.

## فحص تسرّب الأسرار (٢٠٢٦-١٢-٢٤)

بحثنا في شجرة العمل بأنماط مفاتيح معروفة (مفاتيح خاصة، GitHub/AWS/
Google/Stripe/Slack، JWT، `sb_secret_`، روابط قواعد بيانات بكلمة مرور،
توكنات Lichess): **لا سرّ حقيقي**. خمس نتائج كلها إيجابيات كاذبة
(قيم اختبار في ملفات `*.test.ts` واسم مفتاح تخزين). لا ملفات `.env`
ولا مفاتيح متتبعة في Git. حدود الفحص: نسخة المستودع المحلية ضحلة
(التزام واحد)، فتاريخ Git الكامل على GitHub لم يُفحص هنا؛ فعّل
**Secret scanning** و**Push protection** من إعدادات المستودع على
GitHub (مجاني للمستودعات العامة) ليُفحص كل دفع.

إن تسرّب سرّ يوماً: ألغِه/دوّره أولاً من مصدره (حذفه من Git لا يكفي،
فالتاريخ يحتفظ به)، ثم نظّف التاريخ، واعتبر كل ما وصل إليه مكشوفاً.

## English summary

No site is 100% secure, and we do not claim otherwise. The engine and the
site code are open source (MIT); the published JS under `/assets/` is
fetchable by direct URL. What is actually protected, in independent
layers: the bot token (AES-GCM-encrypted on the owner's device only,
behind the owner password and, once accounts are activated, a server-side
gate on private pages and `/connect`); account data (Supabase row-level
security — each user sees only their own rows, and clients cannot grant
themselves the `admin` role); and the admin session (HttpOnly cookies).
The Supabase anon/publishable key is public by design; `service_role`
must never appear in the repo, Cloudflare Pages, the browser, or chat.
Player session tokens (Supabase, Lichess, and the game-server guest token)
live in `sessionStorage`, so they die with the tab; legacy `localStorage`
copies are migrated in and deleted on the first visit after the change, so
the upgrade itself signs nobody out. That narrows the exposure, it does not
erase it: an XSS in the tab itself could still reach them, and the strict
CSP below reduces that risk without removing it. The full fix, later, is an
HttpOnly-cookie proxy so tokens never reach page JavaScript. A `?server=`
link may only name our own Fly/Cloud Run (`europe-west1`) game-server
addresses, and a stored non-matching value is deleted unused, so a crafted
link cannot point the token-bearing game connection at a stranger's server;
the build-time `VITE_GAME_SERVER` remains trusted as the publisher's choice.
Fonts still come from Google Fonts (visitors' IPs reach Google), and
keyboard/screen-reader support on the board is incomplete; both are known
gaps, stated plainly.

Headers (`apps/web/public/_headers`, mirrored in `vercel.json`): HSTS
(one year, subdomains, no preload), `nosniff`, frame denial, strict
referrer policy, a Permissions-Policy that denies every sensor while
keeping fullscreen/clipboard/screen-wake-lock/web-share/autoplay/gamepad
for the site itself (Babylon calls `navigator.getGamepads` on 3D startup;
denying it breaks the 3D table — verified in a real browser), COOP and CORP `same-origin`. COEP is deliberately absent:
no `SharedArrayBuffer` is needed and it would break Google Fonts.

CSP: no `'unsafe-inline'` in `script-src` or `style-src` — the single
inline theme script, the single font-preload `onload` handler, and the
two inline `<style>` blocks (404, admin) are allowed by exact sha256
hash (recompute command in the Arabic section; changing those texts
without updating the hashes disables the theme/font swap, not the site).
No `blob:` in `script-src`, no external image origins, no
`wss://*.supabase.co` (REST only, no Realtime), `frame-src 'none'`.
What remains, each because the code uses it: `'wasm-unsafe-eval'` (engine
and meshopt WASM; there is no `'unsafe-eval'`), `worker-src blob:`
(meshopt decode worker for 3D packs), `style-src-attr 'unsafe-inline'`
(runtime element styles), `connect-src blob:` (generated studio HDR
texture), Google Fonts hosts, and `https://*.supabase.co` until the
project exists — narrow it to the exact project host after activation
(see [ACCOUNTS.md](ACCOUNTS.md)). The optional game server is not in
`connect-src`; add its exact `wss://` host when deployed, never a bare
`wss:`. The service worker never caches private pages, `/connect`, `/api/`,
or URLs carrying an auth code/token.

Dependency audit (2026-12-24): `npm audit` was blocked in the checking
environment (registry audit endpoint returned `403 policy_denied`), so
all 68 external packages from the lockfile were checked against the OSV
database instead: zero known vulnerabilities at check time. Newer
non-vulnerable releases exist (Babylon 9.40.0, Vite 8.4.6, `ws` 8.23.4);
plan: patch/minor upgrades in one batch with tests and build, major
upgrades (TypeScript 7, Playwright) as separate decisions. Warning:
`apps/mobile` requests `@capacitor/*@^9.2.1`, which did not exist on npm
at check time, so `npm ci` from the repo root fails; fix that before
merging or the Cloudflare build breaks too. Mobile packages are not in
the lockfile and were not audited.

Secret scan (2026-12-24): pattern search over the working tree found no
real secret (five false positives: test fixtures and a storage-key name);
no tracked `.env` or key files. The local clone is shallow, so full
GitHub history was not scanned here — enable GitHub secret scanning and
push protection. If a secret ever leaks, revoke/rotate it at the source
first; deleting it from Git is not enough.
