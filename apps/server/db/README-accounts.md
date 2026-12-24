# تفعيل الحسابات ولوحة المدير (Supabase) · Activating accounts & the admin gate

العربية أولاً، والإنجليزية بعدها. كل الخطوات مجانية وبلا بطاقة.
Arabic first, English below. Every step is free, no card.

## ما الذي يعمل قبل التفعيل؟

الموقع كما هو: اللعب والسجلات المحلية على الجهاز، وصفحة `/connect` محمية
بقفل كلمة سر المالك وتشفير التوكن على جهازه فقط. صفحة `/admin` تظهر رسالة
«الحسابات غير مفعّلة بعد». لا ينكسر شيء.

## خطوات التفعيل (مرة واحدة)

1. **أنشئ مشروع Supabase**: من [supabase.com](https://supabase.com) ←
   **New project** (الخطة المجانية). اختر اسماً وكلمة مرور لقاعدة البيانات
   واحفظها عندك — لا تلصقها في المحادثة ولا في المستودع.
2. **شغّل SQL**: من المشروع ← **SQL Editor** ← الصق محتوى
   `apps/server/db/accounts.sql` كاملاً ← **Run**. ينشئ `profiles`
   (بدورَي `user`/`admin`) و`player_records` و`account_games` و`mistakes`
   مع RLS صارمة: كل مستخدم يرى بياناته فقط، والمدير يرى الكل.
3. **إعدادات Auth**: من **Authentication ← URL Configuration**:
   - **Site URL**: `https://arab-chess.pages.dev`
   - **Redirect URLs**: أضف
     `https://arab-chess.pages.dev/admin` و
     `https://arab-chess.pages.dev/connect` و
     `https://arab-chess.pages.dev/` (و`http://localhost:8788/admin`
     إن جرّبت محلياً بـ wrangler).
   - من **Authentication ← Providers ← Email**: فعّل البريد، وفعّل
     «Confirm email» إن أردت تأكيداً قبل أول دخول (موصى به).
4. **Google (اختياري)**: من **Authentication ← Providers ← Google** فعّله،
   وأنشئ OAuth Client في Google Cloud Console (نوع Web) وضع فيه رابط
   الرد الذي يعرضه Supabase (`https://<project>.supabase.co/auth/v1/callback`)،
   ثم الصق Client ID/Secret في Supabase فقط. بعدها اضبط متغير
   `AUTH_GOOGLE=1` في Cloudflare (الخطوة التالية) ليظهر زر Google.
5. **متغيرات Cloudflare Pages**: من مشروع Pages ← **Settings ←
   Environment variables** (Production) أضف:
   - `SUPABASE_URL` = Project URL من Supabase ← **Project Settings ← Data API**
   - `SUPABASE_ANON_KEY` = المفتاح **anon public / publishable** من
     **Project Settings ← API Keys**. ⚠️ لا تضع `service_role` ولا
     `secret` أبداً — لا في Cloudflare ولا في المستودع ولا في المحادثة.
   - `AUTH_GOOGLE` = `1` (فقط إن فعّلت Google في الخطوة 4)
   - وللمتصفح (بناء الموقع): `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY`
     بنفس القيمتين العامتين، و`VITE_AUTH_GOOGLE=1` عند تفعيل Google.
   ثم أعد النشر (**Deployments ← Retry deployment** أو ادفع commit جديداً).
6. **امنح نفسك دور المدير**: سجّل حسابك في الموقع أولاً (من `/admin`:
   إنشاء حساب بالبريد وكلمة المرور، أو Google)، ثم في Supabase ←
   **SQL Editor** شغّل (ببريد حسابك أنت):

   ```sql
   update public.profiles set role = 'admin'
   where email = 'YOUR-EMAIL@example.com';
   ```

   هذا هو الطريق الوحيد لمنح الدور؛ لا زر في الموقع يمنحه، والعميل لا
   يستطيع تعديل عمود `role` أصلاً (صلاحيات أعمدة في SQL).
7. **اختبر**: افتح `/admin` و`/connect` في نافذة خاصة (زائر): يجب أن ترى
   صفحة دخول المدير فقط، لا أدوات البوت. سجّل بحساب عادي: يجب أن تُرفض
   (403). سجّل بحساب المدير: تفتح اللوحة و`/connect`، ويبقى قفل كلمة سر
   المالك وتشفير التوكن طبقة إضافية فوقها.

## كيف يعمل الفرض الخادمي؟

الموقع ثابت، لكن Cloudflare Pages Functions (`functions/_middleware.ts`)
تعترض طلبَي `/admin` و`/connect` قبل تسليم أي HTML: تتحقق من جلسة
Supabase في كوكيز HttpOnly (يضعها `/api/session` بعد التحقق من التوكنات
عند Supabase) ومن `profiles.role = 'admin'` عبر PostgREST بتوكن المستخدم
نفسه (RLS هي التي تسمح). الزائر يرى صفحة دخول بدل الصفحة الحقيقية،
والمستخدم العادي يُرفض 403، و`/api/admin/*` محمي بنفس الطريقة. لا يوجد
مفتاح `service_role` في أي مكان في هذا النشر.

حدود بصراحة:

- ملفات JS ذات الأسماء المبعثرة تحت `/assets/` تبقى قابلة للجلب برابط
  مباشر إن عُرف اسمها. لا أسرار فيها ولا توكن (توكن البوت لا يغادر جهاز
  المالك مشفراً)، والمستودع مفتوح المصدر أصلاً. المحمي هو الصفحة
  وبيانات المدير وأدوات البوت كصفحة عاملة.
- حدود المعدل في Functions داخل ذاكرة كل isolate (مصدّ تخمين، لا حصّة
  عالمية)؛ وSupabase Auth له حدوده الخاصة أيضاً.
- قبل التفعيل (بلا متغيرات) `/connect` بقفل المالك المحلي فقط كما كان،
  حتى لا يُقفل المالك خارج صفحته.

---

## English summary

Before activation nothing breaks: local records keep working, `/connect`
keeps its owner-password lock, `/admin` says accounts are not activated.

1. Create a free Supabase project; keep its database password to yourself.
2. Run `apps/server/db/accounts.sql` once in the SQL Editor (profiles with
   `user`/`admin` roles, player_records, account_games, mistakes, strict RLS).
3. Auth → URL Configuration: Site URL `https://arab-chess.pages.dev`;
   redirect URLs `/admin`, `/connect`, `/` on that origin.
4. Optional Google provider in Supabase Auth (+ Google Cloud OAuth client
   pointing at the Supabase callback), then `AUTH_GOOGLE=1`.
5. Cloudflare Pages env (Production): `SUPABASE_URL`, `SUPABASE_ANON_KEY`
   (anon/publishable only — never `service_role`), optional `AUTH_GOOGLE=1`;
   build vars `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
   optional `VITE_AUTH_GOOGLE=1`. Redeploy.
6. Register your own account on the site, then grant admin manually in the
   SQL Editor with the `update public.profiles set role = 'admin' ...`
   statement above. That is the only path; clients cannot write `role`.
7. Test as guest (login page only), as a normal user (403), as admin (opens).

Enforcement: Pages Functions middleware withholds the `/admin` and
`/connect` HTML itself until a Supabase session in HttpOnly cookies is
verified and `profiles.role = 'admin'`; `/api/admin/*` is gated the same
way; no `service_role` exists in this deployment. Hashed `/assets/` JS
stays fetchable by direct URL (no secrets in it; open source anyway), and
rate limits are per-isolate. Pre-activation, `/connect` relies on the
owner-password lock only, so the owner is never locked out.
