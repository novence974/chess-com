# تشغيل خادم المباريات وقاعدة البيانات

كل ما يلي جاهز في الكود ومُختبر محلياً. ما ينقص هو حسابات يملكها صاحب المشروع.

## ما يحتاجه صاحب المشروع (مرة واحدة)

1. **Supabase:** إنشاء مشروع مجاني على supabase.com، ثم نسخ «Connection string» من Project Settings ← Database (صيغة `postgres://…`). هذا هو `DATABASE_URL`.
2. **استضافة الخادم:** القرار مؤجل. التوصية Fly.io (أرخص خيار دائم التشغيل يدعم WebSocket)، والبدائل Render وRailway.

## الإعداد بعدها (فريق التطوير)

| المتغير | أين | القيمة |
|---|---|---|
| `DATABASE_URL` | الخادم | من Supabase |
| `DATABASE_SSL` | الخادم | `1` |
| `ARAB_SECRET` | الخادم | سر عشوائي طويل (`openssl rand -hex 32`) |
| `ALLOWED_ORIGINS` | الخادم | `https://arab-chess-game.netlify.app` |
| `NODE_ENV` | الخادم | `production` |
| `VITE_GAME_SERVER` | Netlify (متغير بناء) | `wss://<عنوان الخادم>/ws` |

ثم:

```bash
DATABASE_URL=… DATABASE_SSL=1 npm run migrate -w apps/server   # ينشئ الجداول وسياسات RLS (آمن إعادة تشغيله)
npm start -w apps/server                                          # أمر التشغيل على الاستضافة
```

بعد إعادة بناء الموقع على Netlify يظهر «خوادم شطرنج العرب» في «العب أونلاين» تلقائياً.

## التجربة محلياً

```bash
npm start -w apps/server                       # الخادم على :8787 (تخزين في الذاكرة)
npm run dev -w apps/web                        # ثم افتح ‎/?server=ws://localhost:8787/ws
```

مع Postgres محلي: `DATABASE_URL=postgres://… npm run migrate -w apps/server` ثم شغّل الخادم بنفس المتغير.
اختبار المتجر يشغّل Postgres مؤقتاً بنفسه إن وُجد مثبتاً (`apps/server/src/store.test.ts`).
