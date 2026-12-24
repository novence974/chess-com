# تفعيل الحسابات ولوحة المدير: خطوة خطوة لصاحب الموقع

العربية أولاً، وملخص إنجليزي في آخر الملف. كل شيء هنا **مجاني وبلا بطاقة**:
Supabase بالخطة المجانية + Cloudflare Pages المجاني. حدود الأمان بصراحة في
[SECURITY.md](SECURITY.md)، والمرجع التقني المختصر بجانب ملف SQL في
[`apps/server/db/README-accounts.md`](../apps/server/db/README-accounts.md).

## قبل التفعيل: لا ينكسر شيء

الموقع يعمل كما هو الآن: اللعب والسجلات المحلية على الجهاز، وصفحة
`/connect` محمية بقفل كلمة سر المالك وتشفير التوكن على جهازه، وصفحة
`/admin` تظهر رسالة «الحسابات غير مفعّلة بعد». التفعيل يضيف: حسابات
اللاعبين (بريد/كلمة مرور، رمز بالبريد، أو Google اختيارياً)، مزامنة
السجلات مع الحساب، وحجب `/admin` و`/connect` خادمياً عن غير المدير.

> قاعدة ذهبية طوال الخطوات: **لا تلصق أي قيمة سرية في المحادثة ولا في
> المستودع.** كلمة مرور قاعدة البيانات ومفتاح `service_role` لا يغادران
> لوحة Supabase أبداً. الذي ينتقل إلى Cloudflare هو العنوان والمفتاح
> العام فقط، وأنت من يلصقهما هناك بنفسك.

## الخطوة ١: مشروع Supabase مجاني (٥ دقائق)

1. ادخل [supabase.com](https://supabase.com) وأنشئ حساباً، ثم **New project**.
2. الاسم: `arab-chess`. المنطقة: الأقرب لك (مثل Frankfurt).
3. **Database Password**: كلمة مرور قوية من عندك. احفظها في مدير كلمات
   مرور؛ لن تحتاجها في هذا التفعيل، لكن استرجاعها لاحقاً مزعج.
4. انتظر تجهيز المشروع (دقيقة أو دقيقتان). الخطة المجانية لا تطلب بطاقة.

**كيف تتأكد:** صفحة المشروع تفتح في لوحة Supabase دون تحذيرات.

## الخطوة ٢: تشغيل SQL الحسابات (دقيقتان)

1. في مشروعك: **SQL Editor** ← **New query**.
2. الصق محتوى
   [`apps/server/db/accounts.sql`](../apps/server/db/accounts.sql) كاملاً
   واضغط **Run**. تكرار التشغيل آمن إن احتجته.
3. هذا ينشئ: `profiles` (بدورَي `user`/`admin`، والافتراضي دائماً
   `user`)، و`player_records`، و`account_games`، و`mistakes`، كلها
   بقواعد RLS: كل مستخدم يرى صفوفه فقط، والمدير يقرأ الكل، ولا يستطيع
   أي عميل تعديل عمود `role`. لا تشغّل `player-records.sql` بعده؛
   `accounts.sql` يشمله.

**كيف تتأكد:** في **Table Editor** تظهر الجداول الأربعة، وكلها عليها
علامة RLS مفعّلة.

## الخطوة ٣: إعدادات الدخول بالبريد (٣ دقائق)

1. **Authentication ← URL Configuration**:
   - **Site URL**: `https://arab-chess.pages.dev`
   - **Redirect URLs**: أضف كلاً من:
     - `https://arab-chess.pages.dev/admin`
     - `https://arab-chess.pages.dev/connect`
     - `https://arab-chess.pages.dev/`
2. **Authentication ← Providers ← Email**: تأكد أنه مفعّل. فعّل
   **Confirm email** إن أردت تأكيد البريد قبل أول دخول (موصى به).
3. **Authentication ← Emails ← Magic Link**: أضف سطراً في نص الرسالة:

   ```
   رمز الدخول: {{ .Token }}
   ```

   بهذا يصل اللاعب رمز من ستة أرقام يكتبه في الموقع، بجانب الرابط.

تنبيه حدّ مجاني: بريد Supabase المدمج له حد إرسال منخفض (مناسب للبداية
والتجربة). إن كبر عدد اللاعبين، اربط SMTP خاصاً من
**Project Settings ← Auth ← SMTP Settings** لاحقاً.

## الخطوة ٤ (اختيارية): الدخول بحساب Google

تخطَّها إن أردت البدء بالبريد فقط؛ يمكن إضافتها أي وقت.

1. في Supabase: **Authentication ← Providers ← Google**، فعّله وانسخ
   رابط الرد الذي يعرضه، ويشبه:
   `https://<project-ref>.supabase.co/auth/v1/callback`
2. في [Google Cloud Console](https://console.cloud.google.com): أنشئ
   مشروعاً (أو استخدم موجوداً)، ثم **APIs & Services ← OAuth consent
   screen**: نوع **External**، اسم التطبيق «شطرنج العرب»، وبريدك
   للتواصل، وانشر الشاشة (Publish) حتى لا يقتصر الدخول على حسابات
   اختبار.
3. **APIs & Services ← Credentials ← Create credentials ← OAuth client
   ID**: النوع **Web application**، وفي **Authorized redirect URIs**
   الصق رابط رد Supabase من الخطوة ١ بالضبط.
4. انسخ **Client ID** و**Client Secret** والصقهما في صفحة Google في
   Supabase فقط (لا في Cloudflare ولا المستودع ولا المحادثة)، واحفظ.
5. في الخطوة التالية ستضبط `AUTH_GOOGLE=1` و`VITE_AUTH_GOOGLE=1`
   ليظهر زر Google في الموقع وصفحة دخول المدير.

## الخطوة ٥: متغيرات Cloudflare Pages (٥ دقائق)

انسخ من Supabase قيمتين عامتين فقط:

| من أين | القيمة |
| --- | --- |
| **Project Settings ← Data API ← Project URL** | تشبه `https://abcd1234.supabase.co` |
| **Project Settings ← API Keys** | المفتاح **anon public** أو **publishable**. ⚠️ لا تنسخ `service_role` ولا `secret` أبداً |

ثم في Cloudflare: مشروع Pages ‏`arab-chess` ← **Settings ← Environment
variables** (بيئة **Production**) أضف:

| المتغير | القيمة | لمن |
| --- | --- | --- |
| `SUPABASE_URL` | Project URL | حارس `/admin` و`/connect` (Pages Functions) |
| `SUPABASE_ANON_KEY` | المفتاح العام | الحارس نفسه |
| `VITE_SUPABASE_URL` | Project URL نفسه | بناء الموقع (حسابات اللاعبين في المتصفح) |
| `VITE_SUPABASE_ANON_KEY` | المفتاح العام نفسه | بناء الموقع |
| `AUTH_GOOGLE` | `1` | فقط إن فعلت الخطوة ٤ |
| `VITE_AUTH_GOOGLE` | `1` | فقط إن فعلت الخطوة ٤ |

ملاحظتان مهمتان:

- متغيرات `VITE_*` تُقرأ **وقت البناء**، فبعد إضافتها أعد النشر:
  **Deployments ← Retry deployment** (أو ادفع commit جديداً). متغيرات
  الحارس تعمل من النشر التالي أيضاً.
- المفتاح العام يظهر في كود الموقع المنشور؛ هذا مقصود بتصميم Supabase
  والحماية بـ RLS (انظر [SECURITY.md](SECURITY.md)).

**تضييق CSP بعد التفعيل:** في
[`apps/web/public/_headers`](../apps/web/public/_headers) و`vercel.json`
استبدل `https://*.supabase.co` بنطاق مشروعك الدقيق
`https://<project-ref>.supabase.co` حتى لا يستطيع الموقع الاتصال بأي
مشروع Supabase آخر. أخبرنا برقم المشروع (الجزء قبل `.supabase.co`، وهو
ليس سراً) ونضيّقه، أو عدّله بنفسك وادفعه.

## الخطوة ٦: منح نفسك دور المدير (دقيقتان)

1. افتح `https://arab-chess.pages.dev/admin` وأنشئ حسابك (بريد وكلمة
   مرور من ٨ أحرف على الأقل، أو Google). ستُرفض أول مرة برسالة أنك لست
   مديراً؛ هذا طبيعي، حسابك أُنشئ بدور `user`.
2. في Supabase ← **SQL Editor** شغّل، ببريد حسابك أنت:

   ```sql
   update public.profiles set role = 'admin'
   where email = 'YOUR-EMAIL@example.com';
   ```

3. حدّث صفحة `/admin` وسجّل دخولك: يجب أن تفتح لوحة المدير.

هذا هو **الطريق الوحيد** لمنح الدور: لا زر في الموقع يمنحه، والعميل لا
يستطيع تعديل عمود `role` أصلاً. للإلغاء: نفس الأمر بـ `role = 'user'`.

## الخطوة ٧: اختبار القبول (٥ دقائق)

- [ ] نافذة خاصة (زائر): `/admin` و`/connect` يعرضان صفحة دخول المدير
      فقط، لا أدوات البوت ولا بيانات.
- [ ] حساب عادي جديد: يُرفض بـ 403 على الصفحتين.
- [ ] حساب المدير: تفتح اللوحة و`/connect`، ويبقى قفل كلمة سر المالك
      وتشفير التوكن طبقة إضافية فوق حارس المدير.
- [ ] حسابان لاعبان: سجّل دخولك من صفحة اللاعب، زامن سجلك، ثم ادخل
      بالحساب الثاني وتأكد أن سجل الأول لا يظهر له.
- [ ] اللعب دون حساب ما زال يعمل كما كان.

## الإيقاف أو التراجع

- **إيقاف الحسابات والحارس فوراً**: احذف متغيرات Supabase الأربعة من
  Cloudflare Pages وأعد النشر. يعود الموقع لما قبل التفعيل: `/connect`
  بقفل المالك المحلي، و`/admin` برسالة «غير مفعّلة»، والسجلات المحلية
  على الأجهزة لا تُمس. بيانات Supabase تبقى مكانها حتى تعيد التفعيل.
- **إيقاف Google فقط**: عطّل مزود Google في Supabase واحذف
  `AUTH_GOOGLE` و`VITE_AUTH_GOOGLE` ثم أعد النشر. حسابات البريد تبقى.
- **سحب مدير**: `role = 'user'` بنفس SQL الخطوة ٦.
- **حذف مستخدم**: Supabase ← **Authentication ← Users** ← حذف؛ صفوفه
  في الجداول تُحذف معه (cascade).
- **حذف كل شيء**: احذف مشروع Supabase من إعداداته. لا رجعة بعدها،
  فخذ نسخة قبلها إن كانت فيه بيانات تهمك.
- تنبيه الخطة المجانية: مشاريع Supabase المجانية قد تُوقَف مؤقتاً بعد
  فترة خمول طويلة وتحتاج إعادة تشغيل من اللوحة؛ إن توقفت الحسابات
  فجأة، افتح لوحة Supabase أولاً.

## English summary

Everything is free and card-free: Supabase free tier plus Cloudflare
Pages. Before activation nothing breaks — the site plays as today,
`/connect` stays behind the owner-password lock, and `/admin` shows an
"accounts not activated yet" page. Never paste secrets into chat or the
repo; the database password and `service_role` key never leave Supabase.

1. Create a free Supabase project named `arab-chess`; save its database
   password in a password manager.
2. Run [`apps/server/db/accounts.sql`](../apps/server/db/accounts.sql)
   once in the SQL Editor (idempotent). It creates `profiles`
   (`user`/`admin`, default always `user`), `player_records`,
   `account_games`, and `mistakes`, all under row-level security; clients
   cannot change the `role` column. Do not run `player-records.sql`
   afterwards — `accounts.sql` includes it.
3. Auth settings: Site URL `https://arab-chess.pages.dev`; redirect URLs
   for `/admin`, `/connect`, and `/`; Email provider on (confirm-email
   recommended); add `رمز الدخول: {{ .Token }}` to the Magic Link email
   so players get a six-digit code. Built-in email has a low free send
   limit; add custom SMTP later if the player base grows.
4. Optional Google sign-in: enable the Google provider in Supabase, copy
   its callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`)
   into a Google Cloud OAuth **Web** client (publish the consent screen),
   and paste the Client ID/Secret into Supabase only.
5. Cloudflare Pages → project `arab-chess` → Settings → Environment
   variables (Production): `SUPABASE_URL` and `SUPABASE_ANON_KEY` for the
   `/admin` + `/connect` gate (Pages Functions), the same two values as
   `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` for the site build, and
   `AUTH_GOOGLE=1` / `VITE_AUTH_GOOGLE=1` only if Google is on. Use the
   anon/publishable key, never `service_role`. Redeploy afterwards
   (`VITE_*` are build-time). Then narrow the CSP in `_headers` and
   `vercel.json` from `https://*.supabase.co` to your exact project host.
6. Register your own account at `/admin` (first visit is refused as
   non-admin; the account is created as `user`), then grant admin in the
   SQL Editor: `update public.profiles set role = 'admin' where email =
   'YOUR-EMAIL@example.com';` This is the only path to the role; revoke
   with `role = 'user'`.
7. Acceptance test: guest sees only the admin login page on `/admin` and
   `/connect`; a normal account gets 403; the admin gets in (owner lock
   and token encryption remain as an extra layer); two player accounts
   cannot see each other's synced records; guest play still works.

Rollback: delete the four Supabase variables in Cloudflare and redeploy
to return to pre-activation behaviour (local records untouched, Supabase
data kept). Disable Google separately by turning the provider off and
removing the two `*_GOOGLE` variables. Delete users in Supabase Auth
(their rows cascade). Free Supabase projects may pause after long
inactivity and need a manual resume from the dashboard.
