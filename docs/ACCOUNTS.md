# حسابات شطرنج العرب

تسجيل الدخول وإنشاء الحساب خاصان بالموقع، بلا Supabase Auth وبلا رسائل بريد وبلا بطاقة.

- التخزين: Cloudflare D1 المجاني، قاعدة `arab-chess-accounts` مربوطة بـPages باسم `DB` في `wrangler.toml`.
- إنشاء حساب وتسجيل دخول بالبريد وكلمة مرور (١٠ أحرف على الأقل).
- كلمات المرور مجزأة بـPBKDF2-HMAC-SHA256 مع ملح عشوائي و310,000 تكرار؛ لا تُحفظ نصيًا أبدًا.
- الجلسة رمز عشوائي في كعكة HttpOnly/Secure/SameSite=Lax لمدة ٣٠ يومًا، ويُحفظ تجزئته فقط في D1. تسجيل الخروج يحذف الجلسة خادميًا.
- حماية التخمين: قفل ١٥ دقيقة بعد ٨ محاولات فاشلة لنفس البريد والعنوان، وحدود طلبات إضافية.
- الصفحات الخاصة و`/connect` محمية خادميًا ولا تظهر إلا لحساب دوره `admin`.
- حساب صاحب الموقع يُفعَّل مرة واحدة بطريقة خاصة لا تظهر للزوار.
- بيانات اللاعبين (المباريات وتقاريرها وبطاقات الأخطاء) تُزامَن إلى جدول `player_data` في نفس قاعدة D1 عند تسجيل الدخول.
- مشاهدة البيانات: لوحة Cloudflare ← Workers & Pages ← D1 SQL Database ← `arab-chess-accounts` ← Console، ثم استعلامات مثل `SELECT email, role, created_at, last_login_at FROM users;` و`SELECT kind, count(*) FROM player_data GROUP BY kind;`
- بيانات مشروع Supabase القديم لم تُحذف، لكن الموقع لم يعد يستخدم Supabase لتسجيل الدخول ولا لبيانات اللاعبين.

## English

Sign-in and sign-up are site-owned, with no Supabase Auth, no email messages, and no card. Accounts live in free Cloudflare D1 (`arab-chess-accounts`, Pages binding `DB`). Passwords use salted PBKDF2-HMAC-SHA256 with 310,000 iterations. Sessions are random HttpOnly/Secure/SameSite=Lax cookies for 30 days; only their hash is stored, and sign-out deletes the server session. Eight failed attempts lock that email/IP pair for 15 minutes. private pages and `/connect` are server-gated to the `admin` role. The owner account is activated once through a private method that is never shown to visitors. Player data (games, their reports, and mistake cards) syncs into the `player_data` table in the same D1 database on sign-in. To view the data: Cloudflare dashboard → Workers & Pages → D1 SQL Database → `arab-chess-accounts` → Console, then queries such as `SELECT email, role, created_at, last_login_at FROM users;` and `SELECT kind, count(*) FROM player_data GROUP BY kind;` Old Supabase project data was not deleted; the site simply no longer uses Supabase for sign-in or player data.
