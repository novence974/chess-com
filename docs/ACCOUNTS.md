# حسابات شطرنج العرب

تسجيل الدخول وإنشاء الحساب خاصان بالموقع، بلا Supabase Auth وبلا رسائل بريد وبلا بطاقة.

- التخزين: Cloudflare D1 المجاني، قاعدة `arab-chess-accounts` مربوطة بـPages باسم `DB` في `wrangler.toml`.
- إنشاء حساب وتسجيل دخول بالبريد وكلمة مرور (١٠ أحرف على الأقل).
- كلمات المرور مجزأة بـPBKDF2-HMAC-SHA256 مع ملح عشوائي و310,000 تكرار؛ لا تُحفظ نصيًا أبدًا.
- الجلسة رمز عشوائي في كعكة HttpOnly/Secure/SameSite=Lax لمدة ٣٠ يومًا، ويُحفظ تجزئته فقط في D1. تسجيل الخروج يحذف الجلسة خادميًا.
- حماية التخمين: قفل ١٥ دقيقة بعد ٨ محاولات فاشلة لنفس البريد والعنوان، وحدود طلبات إضافية.
- `/admin` و`/connect` و`/api/admin/*` محمية خادميًا ولا تظهر إلا لحساب دوره `admin`.
- بريد المدير محجوز؛ أول إنشاء له يحتاج رمز تفعيل لمرة واحدة يُحفظ تجزئته فقط ثم يُحذف بعد الاستعمال.
- بيانات مشروع Supabase القديم لم تُحذف، لكن الموقع لم يعد يستخدم Supabase لتسجيل الدخول.

## English

Sign-in and sign-up are site-owned, with no Supabase Auth, no email messages, and no card. Accounts live in free Cloudflare D1 (`arab-chess-accounts`, Pages binding `DB`). Passwords use salted PBKDF2-HMAC-SHA256 with 310,000 iterations. Sessions are random HttpOnly/Secure/SameSite=Lax cookies for 30 days; only their hash is stored, and sign-out deletes the server session. Eight failed attempts lock that email/IP pair for 15 minutes. `/admin`, `/connect`, and `/api/admin/*` are server-gated to the `admin` role. The admin email is reserved and first registration requires a one-time setup code whose hash is deleted after use. Old Supabase project data was not deleted; the site simply no longer uses Supabase for sign-in.
