# تشغيل خادم المباريات وقاعدة البيانات

> **لصاحب المشروع:** الخطوات المطلوبة منك بالترتيب في [CONNECT.md](CONNECT.md). هذا الملف مرجع تقني.
>
> **النشر آلي:** `deploy-cloudrun.yml` ينشئ الجداول وينشر خدمتين على Google Cloud Run من صورة واحدة (`apps/server/Dockerfile`): خادم اللعب `arab-chess-server` (نسخة واحدة، WebSocket حتى 60 دقيقة ثم يعيد العميل الاتصال)، وخدمة التحليل `arab-chess-analysis` (`worker-main.ts`: Stockfish 19 عند الطلب، مباراة لكل نسخة، 3 نسخ بحد أقصى). الدخول إلى Google بلا مفاتيح عبر Workload Identity Federation، والإعداد مرة واحدة بـ `tools/gcp/setup-cloud-run.sh`. `deploy-netlify.yml` يبني الموقع بقيم Supabase وعنوان الخادم من أسرار GitHub. `deploy-server.yml` و`fly.toml` (Fly.io) احتياط يدوي حتى تنجح تجربة Cloud Run.

كل ما يلي جاهز في الكود ومُختبر محلياً. ما ينقص هو حسابات يملكها صاحب المشروع.

## ما يحتاجه صاحب المشروع (مرة واحدة)

1. **Supabase:** إنشاء مشروع مجاني على supabase.com، ثم نسخ «Connection string» من Project Settings ← Database (صيغة `postgres://…`). هذا هو `DATABASE_URL`.
2. **استضافة الخادم:** Google Cloud Run لخادم اللعب وخدمة التحليل (قرار المالك، 2026-12-11). Oracle Always Free احتياط إن احتجنا خادماً دائماً.
3. **الدخول بالبريد (Supabase Auth):** من Authentication ← Email Templates ← «Magic Link» أضف `{{ .Token }}` إلى نص الرسالة، ليصل للاعب رمز من ستة أرقام. الرابط في الرسالة يعمل أيضاً. ومن Authentication ← URL Configuration أضف عنوان الموقع إلى «Redirect URLs».
4. **Google (اختياري):** تفعيل مزود Google في Supabase يحتاج حساب Google Cloud. بعدها اضبط `VITE_AUTH_GOOGLE=1`.

## الإعداد بعدها (فريق التطوير)

| المتغير | أين | القيمة |
|---|---|---|
| `DATABASE_URL` | الخادم | من Supabase |
| `DATABASE_SSL` | الخادم | `1` |
| `ARAB_SECRET` | الخادم | سر عشوائي طويل (`openssl rand -hex 32`) |
| `ALLOWED_ORIGINS` | الخادم | `https://arab-chess-game.netlify.app` |
| `NODE_ENV` | الخادم | `production` |
| `VITE_GAME_SERVER` | بناء الموقع (من أسرار GitHub) | `wss://<عنوان الخادم>/ws` |
| `SUPABASE_URL` | الخادم | عنوان مشروع Supabase، مثل `https://xyz.supabase.co`. يفعّل الدخول، والخادم يتحقق من الرموز بمفاتيح المشروع العامة |
| `SUPABASE_JWT_SECRET` | الخادم | فقط للمشاريع القديمة التي ما زالت تستخدم سر JWT المشترك |
| `VITE_SUPABASE_URL` | بناء الموقع (من أسرار GitHub) | نفس عنوان المشروع |
| `VITE_SUPABASE_ANON_KEY` | بناء الموقع (من أسرار GitHub) | المفتاح العام (anon / publishable). ليس سراً، ولا تضع مفتاح service_role هنا أبداً |
| `STOCKFISH_PATH` | الخادم | مسار برنامج Stockfish 19. يفعّل تحليل المباريات المنتهية على الخادم |
| `ANALYSIS_MOVETIME_MS` · `STOCKFISH_THREADS` · `STOCKFISH_HASH_MB` | الخادم | الوقت لكل موقف (300) والخيوط (1) والذاكرة (64). مباراة من 80 نقلة تأخذ نحو 25 ثانية من نواة واحدة |

ثم:

```bash
DATABASE_URL=… DATABASE_SSL=1 npm run migrate -w apps/server   # ينشئ الجداول وسياسات RLS (آمن إعادة تشغيله)
npm start -w apps/server                                          # أمر التشغيل على الاستضافة
```

بعد إعادة بناء الموقع على Netlify يظهر «خوادم شطرنج العرب» في «العب أونلاين» تلقائياً.

## Stockfish 19 على الخادم

- **المصدر:** النسخة الرسمية من صفحة إصدارات Stockfish على GitHub (`official-stockfish/Stockfish`، الإصدار `sf_19`)، الملف المناسب لمعالج الخادم (مثل `stockfish-ubuntu-x86-64-avx2`). يُنزّل وقت بناء صورة الخادم، ولا يُحفظ في المستودع.
- **طريقة التشغيل:** برنامج منفصل غير معدّل، نكلمه عبر UCI من `apps/server/src/uci-process.ts`. لا نربط كوده ولا شبكته العصبية بكودنا، ولا نرسله لأي متصفح.
- **الترخيص:** Stockfish تحت GPLv3. تشغيله على خادمنا وإرسال نتائج التحليل فقط ليس توزيعاً، فلا يفرض شيئاً على كود المنصة. أي توزيع له لاحقاً (داخل تطبيق، أو WASM في المتصفح) يحتاج مراجعة قبلها: إتاحة كوده المصدري ونص الرخصة مع النسخة الموزعة.
- **الاستبدال:** أي محرك UCI آخر يعمل بتغيير `STOCKFISH_PATH`، ومنه محرك العرب. كل تحليل يُحفظ مع اسم المحرك وإصداره وإصدار المحلل وإعداداته.

## إثبات حسابات Lichess وChess.com

- يحتاج الخادم الوصول إلى `lichess.org` و`api.chess.com` (طلب واحد لكل إثبات). لا يحفظ رمز Lichess.
- رمز Chess.com مشتق من `ARAB_SECRET`، فتغيير السر يغيّر الرموز التي لم تُستخدم بعد فقط، ولا يمس الحسابات المثبتة.
- قد تتأخر Published-Data API في Chess.com في إظهار تعديل الملف بضع دقائق بسبب التخزين المؤقت؛ الواجهة تخبر اللاعب بذلك.

## التجربة محلياً

```bash
npm start -w apps/server                       # الخادم على :8787 (تخزين في الذاكرة)
npm run dev -w apps/web                        # ثم افتح ‎/?server=ws://localhost:8787/ws
```

مع Postgres محلي: `DATABASE_URL=postgres://… npm run migrate -w apps/server` ثم شغّل الخادم بنفس المتغير.
اختبار المتجر يشغّل Postgres مؤقتاً بنفسه إن وُجد مثبتاً (`apps/server/src/store.test.ts`).
اختبار Stockfish الحقيقي (`uci-process.test.ts`) يعمل إذا وُجد `stockfish` في PATH أو `STOCKFISH_PATH`، وإلا تُختبر الطبقة بمحرك UCI صغير بديل.

---

## English summary

Technical reference for running the game server and database. Deployment is automated:
GitHub Actions deploy two Google Cloud Run services from one image (the play server and an
on-demand analysis service), with keyless Google sign-in via Workload Identity Federation.
The owner provides a Supabase project and a Google Cloud project once; the step-by-step
checklist is in [CONNECT.md](CONNECT.md). Secrets live in GitHub/hosting settings only,
never in the repository. The Arabic text above is the reference.
