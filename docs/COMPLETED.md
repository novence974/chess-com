# ما خلصناه في شطرنج العرب

توثيق لما أُنجز ونُشر حيًا حتى 2026-12-25، وما تبقى. الموقع: https://arab-chess.pages.dev — المستودع: github.com/novence974/chess-com (مفتوح المصدر، MIT © novence974).

## الحسابات والمدير

- مشروع Supabase ‏`arab-chess` مفعّل: قاعدة بيانات بجداول الملفات والسجلات والمباريات والأخطاء، وحماية صفوف صارمة (RLS) تمنع أي مستخدم من تغيير دوره.
- التسجيل والدخول بالبريد وكلمة المرور ورمز البريد وGoogle، وGoogle منشور للإنتاج لكل المستخدمين.
- صفحة المدير `/admin` وصفحة ربط البوت `/connect` محميتان من الخادم: الزائر يرى صفحة الدخول (401)، والمستخدم العادي يُرفض (403)، والمدير فقط يدخل.
- صفحة خصوصية عربية أولًا وإنجليزية كاملة على `/privacy`.

## الأمان

- فحص أمني شامل وإعادة فحص بعد الإغلاق: لا ثغرات حرجة أو عالية معروفة.
- الرموز في تخزين الجلسة فقط وتموت بإغلاق التبويب، وروابط الخادم الخارجية بقائمة سماح صارمة.
- ترويسات أمان كاملة وCSP ببصمات صحيحة، وخطوط مستضافة ذاتيًا، ولا أسرار في المستودع؛ المفتاح المنشور عام بتصميمه ومحمي بـRLS، والمفتاح السري لا يغادر Supabase أبدًا.
- اختبار آلي يعيد حساب بصمات CSP ويطالب بها في `_headers` حتى لا تتكرر بصمة قديمة.

## الألوان والتصميم

- الألوان الحقيقية المعتمدة: `#16120F` خلفية، `#C0A483` ذهبي، `#5F4730` بني، `#67A25D` أخضر التمييز.
- التصميم يتكيف تلقائيًا مع شكل الصفحة والجهاز: سطح مكتب ولابتوب وتابلت وجوال، بلا تداخلات أو قص أو تمرير أفقي، متحقق بلقطات وقياسات عند مقاسات متعددة.

## إصلاح التداخلات ونقلات اللاعب

- السبب الجذري كان بصمة CSP قديمة حجبت سكربت السكن في المتصفح الحي، فانهار التخطيط وطفَت الرقعة فوق العنوان ولم تُحسب نقرات النقلات على هندسة صحيحة.
- حُذف عمود السجل المتراكب فوق الرقعة نهائيًا، والرئيسية تختفي أثناء اللعبة وفتح الأوراق، والكاش يُحدَّث فورًا عند كل نشر.
- الاختبار الحقيقي في المتصفح الحي نجح: نقلة e4 سُجلت ورد المحرك e6، والألغاز والبوت بلا رقعة عائمة.

## البوت والمحرك

- بوت Lichess ‏`chessarab-bot` يعمل 24/7 عبر Worker ‏`arab-bot-24h`، يبحث عن خصوم 2600–3800 كل 30 ثانية، ويتحدى ذكاء Lichess مستوى 8 تلقائيًا عند عدم قبول بوت أو عند حد المعدل.
- بطاقة حالة البوت تأخذ حالتها من Worker عبر `/api/bot-status` أولًا، وLichess للتفاصيل فقط، فلا تعلق على «نجلب الحالة» ولا تتعذر بسبب حد معدل Lichess.
- المحرك لم يُمس أبدًا في عمل الموقع: `arab-engine.wasm` بحجم 555,852 بايت وبصمة SHA-256 ‏`fd6001769aebed3f3c7293b2f0d173b3078b3a2d6e497d72e55e072664948f56`.
- تدريب نسخة منفصلة على Kaggle وصل 22,446,206 موقف، والمرشح تفوق على الأصلي بـ+43.7 Elo في 800 مباراة، ولم يُركَّب بانتظار قرار صاحب المشروع.

## التطبيقات

- مشروعا أندرويد وiOS جاهزان بنفس واجهة الويب والألوان، وحزمة APK تجريبية موجودة لكنها قبل آخر إصلاحات الواجهة.
- ملف IPA يحتاج بناء وتوقيع بشهادة صاحب المشروع عبر GitHub Secrets، ولا تُرسل الشهادة أو كلمتها في المحادثة أبدًا.

## ما تبقى

1. تسجيل صاحب المشروع مرة واحدة في الموقع ثم منح ملفه دور المدير من Supabase واختبار المدير والمستخدم العادي حيًا.
2. إعادة بناء APK محدث، وبناء IPA موقّع بشهادته.
3. إثبات قبول تحدي وارد حقيقي للبوت وهو خامل (المحاكاة نجحت).
4. قرار المحرك: جولة تدريب ثالثة نحو 100 مليون موقف أو اعتماد المرشح بعد اختبار أوسع، ولا استبدال دون إثبات وموافقة.
5. تثبيت إصدارات GitHub Actions ببصمات SHA (يحتاج إذن workflows) وHSTS preload عند ربط نطاق خاص.

---

# What we completed in Arab Chess

A record of what was built and published live as of 2026-12-25, and what remains. Site: https://arab-chess.pages.dev — Repository: github.com/novence974/chess-com (open source, MIT © novence974).

## Accounts and admin

- Supabase project `arab-chess` is live: profiles, records, games and mistakes tables with strict row-level security; no user can change their own role.
- Sign-up and sign-in by email/password, email code and Google; Google OAuth is in production for everyone.
- `/admin` and the bot connect page `/connect` are server-guarded: visitors get the login page (401), ordinary users are refused (403), only the admin enters.
- Arabic-first, fully English privacy page at `/privacy`.

## Security

- Full security audit and re-audit after closure: no known critical or high vulnerabilities.
- Tokens live in session storage only and die with the tab; external server links are strictly allowlisted.
- Full security headers, CSP with correct hashes, self-hosted fonts, no secrets in the repository; the publishable key is public by design and protected by RLS, the secret key never leaves Supabase.
- An automated test recomputes CSP hashes and requires them in `_headers` so a stale hash cannot recur.

## Colours and design

- Approved real colours: `#16120F` background, `#C0A483` gold, `#5F4730` brown, `#67A25D` accent green.
- The design adapts automatically to page shape and device: desktop, laptop, tablet and phone, with no overlaps, clipping or horizontal scrolling, verified by screenshots and measurements at multiple sizes.

## Overlap and player-move fixes

- The root cause was a stale CSP hash blocking the skin script in the live browser, collapsing the layout, floating the board over the title and miscomputing move clicks.
- The ledger column overlaid on the board was removed entirely, home hides during games and open sheets, and the cache updates immediately on every deploy.
- The real live-browser test passed: e4 registered and the engine replied e6, with no floating board over puzzles or bot pages.

## Bot and engine

- Lichess BOT `chessarab-bot` runs 24/7 via the `arab-bot-24h` Worker, seeking 2600–3800 opponents every 30 seconds and automatically challenging Lichess AI level 8 when no bot accepts or during rate limits.
- The bot-status card reads the Worker through `/api/bot-status` first and Lichess only for details, so it never sticks on loading or fails from Lichess rate limits.
- The engine was never touched by site work: `arab-engine.wasm`, 555,852 bytes, SHA-256 `fd6001769aebed3f3c7293b2f0d173b3078b3a2d6e497d72e55e072664948f56`.
- Separate Kaggle training reached 22,446,206 positions; the candidate beat the original by +43.7 Elo over 800 games and is not installed, awaiting the owner's decision.

## Apps

- Android and iOS projects are ready with the same web UI and colours; a debug APK exists but predates the latest UI fixes.
- An IPA needs building and signing with the owner's certificate via GitHub Secrets; the certificate and its password are never sent in chat.

## Remaining

1. The owner registers once, his profile is granted admin in Supabase, and admin vs ordinary user is tested live.
2. Rebuild an updated APK and build a signed IPA with his certificate.
3. Prove acceptance of a real incoming challenge while the bot is idle (simulation passed).
4. Engine decision: a third training round toward 100M positions or adopt the candidate after wider testing; no replacement without proof and approval.
5. SHA-pin GitHub Actions (needs workflows permission) and HSTS preload once a custom domain is attached.
