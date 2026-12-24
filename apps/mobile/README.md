# شطرنج العرب — تطبيقات الجوال (أندرويد وآيفون)

تطبيقا أندرويد وآيفون يلفّان بناء الموقع نفسه (`apps/web/dist`) عبر
[Capacitor](https://capacitorjs.com) — لا نسخ ثانية من كود اللعبة، وأي تحديث
للموقع يصل التطبيقين بإعادة البناء والمزامنة.

- **الاسم:** شطرنج العرب · **المعرّف:** `com.novence974.arabchess`
- **الهوية:** فحمي `#0b0907` / كهرماني ذهبي، الأيقونة وشاشة البداية من أيقونات
  الموقع الموجودة (`apps/web/public/icons`).
- **الحسابات والبيانات: Supabase نفسه** — التطبيقان يعتمدان مشروع Supabase
  نفسه الخاص بالموقع (اختيار حمد المؤكد بعد مقارنة Supabase وFirebase)، فالحساب
  واحد على الموقع والجوال. يصل المشروعُ التطبيقَين وقت بناء الويب عبر متغيرين
  عامَّين فقط: `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` (anon key عام،
  والحماية بسياسات RLS). **ممنوع** وضع `service_role` أو أي سر في الكود أو
  المستودع. إن بُني الويب دون المتغيرين يعمل التطبيق كاملاً لكن دون قسم الحساب.

## البناء محلياً

المتطلبات: Node ‏≥20، ولأندرويد JDK 21 + Android SDK ‏(compileSdk 37،
minSdk 26)، ولآيفون macOS + Xcode (لا يمكن بناء IPA على لينكس).

```bash
# 1) بناء الويب (مع Supabase إن أردت الحسابات داخل التطبيق)
VITE_SUPABASE_URL=... VITE_SUPABASE_ANON_KEY=... npm run build   # من جذر المستودع

# 2) تثبيت أدوات الجوال والمزامنة
cd apps/mobile
npm ci --workspaces=false        # أو npm install --workspaces=false
./node_modules/.bin/cap sync     # ينسخ apps/web/dist إلى android/ وios/

# 3) أندرويد: APK تجريبي قابل للتثبيت مباشرة
cd android && ./gradlew assembleDebug
# الناتج: android/app/build/outputs/apk/debug/app-debug.apk

# 4) آيفون (على ماك فقط)
cd ../ios/App && open App.xcodeproj   # اختر فريق التوقيع ثم Run/Archive
```

ملاحظة عزل: `apps/mobile` **خارج workspaces الجذر عمداً** (الجذر يذكر
`apps/server` و`apps/web` صراحة) وله `package-lock.json` مستقل، حتى لا
يكسر `npm ci` من الجذر ولا تُثبَّت أدوات Capacitor مع كل نشر للموقع
(Cloudflare). إصدارات Capacitor المثبتة موجودة فعلاً في npm وتُثبَّت من
هنا فقط: `npm ci --workspaces=false`. واستخدم `./node_modules/.bin/cap`
أو سكربتات `npm run sync` إلخ من هذا المجلد.

الأيقونات وشاشات البداية مولّدة من `assets/` عبر
`./node_modules/.bin/capacitor-assets generate --android --ios`
(أيقونة 1024 مكبّرة من 512 الموجودة؛ استبدل `assets/icon.png` بنسخة 1024
أصلية متى توفرت وأعد التوليد).

## البناء المجاني على GitHub Actions

قالبا workflow جاهزان في [`ci/`](ci/): `mobile-android.yml` يبني APK على
Ubuntu، و`mobile-ios.yml` يبني IPA على macOS runner (مجاني للمستودعات
العامة). لتفعيلهما انسخهما إلى `.github/workflows/`. تنبيه: دفع ملفات
workflows قد يُرفض (403) إن لم يملك التوكن صلاحية `workflows`؛ عندها يضيفهما
حمد بنفسه من واجهة GitHub أو يمنح الصلاحية.

في CI تُقرأ قيم Supabase من أسرار المستودع الموجودة أصلاً
(`SUPABASE_URL` / `SUPABASE_ANON_KEY` — نفس أسماء نشر الموقع)، فتصل الحسابات
التطبيقين تلقائياً دون أي سر جديد في الكود.

## توقيع أندرويد (اختياري)

نسخة debug تُثبَّت كما هي (للتثبيت الجانبي على جهاز حمد). لنسخة release
موقّعة بمفتاحه: ينشئ keystore بنفسه خارج المستودع، ثم إما يضع
`android/keystore.properties` محلياً (مستثنى من git):

```properties
storeFile=/path/to/release.keystore
storePassword=...
keyAlias=...
keyPassword=...
```

أو يضيف أسرار GitHub ‏`ANDROID_KEYSTORE_BASE64` و`ANDROID_KEYSTORE_PASSWORD`
و`ANDROID_KEY_ALIAS` و`ANDROID_KEY_PASSWORD` فيبني الـworkflow نسختَي APK/AAB
موقّعتين. لا يُرسل المفتاح ولا كلمات سره في الشات أبداً.

## توقيع آيفون وIPA

على لينكس يتعذر بناء IPA (لا Xcode ولا macOS)، لكن مشروع `ios/` كامل وجاهز
(Swift Package Manager، بلا CocoaPods، iOS 16+). الطريقان:

1. **CI على macOS runner** (الأسهل): فعّل `ci/mobile-ios.yml`. دون أسرار
   ينتج `arab-chess-unsigned.ipa` (غير موقّع: لا يُثبَّت على آيفون عادي
   مباشرة، لكن يُعاد توقيعه بـAltStore/Sideloadly بحساب Apple ID الشخصي).
   ولـIPA موقّع بشهادة حمد يضيف **هو بنفسه** في إعدادات GitHub → Secrets:
   `IOS_CERTIFICATE_P12_BASE64` و`IOS_CERTIFICATE_PASSWORD` و
   `IOS_PROVISIONING_PROFILE_BASE64` و`IOS_TEAM_ID` (واختيارياً
   `IOS_EXPORT_METHOD`: ‏`development` افتراضياً أو `ad-hoc` أو
   `app-store-connect`). شرط: أن يغطي ملف التجهيز المعرّف
   `com.novence974.arabchess` (أو wildcard) وأن يشمل جهازه إن كان التوقيع
   تطويرياً/ad-hoc. الشهادة وكلمة سرها لا تُرسلان في الشات ولا تدخلان
   المستودع أبداً؛ تحويل الملفات إلى base64 يكون على جهازه هو.
2. **ماك + Xcode**: افتح `ios/App/App.xcodeproj`، اختر فريقه في
   Signing & Capabilities (توقيع تلقائي)، ثم Archive → Distribute.

## ملاحظات معروفة

- **تسجيل دخول Google داخل التطبيق**: البريد/كلمة السر عبر Supabase يعملان
  كما هما. أما Google OAuth فيفتح داخل WebView التطبيق، وGoogle عادة يرفض
  OAuth داخل WebView المضمّنة، كما يحتاج Supabase إضافة أصلَي التطبيق
  (`https://localhost` لأندرويد و`capacitor://localhost` لآيفون) إلى
  Redirect URLs في لوحة Supabase. الحل الكامل لاحقاً: متصفح النظام + رابط
  عميق (deep link) — لم يُنفَّذ بعد، ولم يُعدَّل كود الموقع لهذه المهمة.
- صفحة `/connect` الخاصة بالمالك موجودة داخل حزمة التطبيق كما هي على
  الموقع العام؛ لا تحمل أي توكن (التوكن مشفّر على جهاز حمد فقط).
- Service Worker الموقع يعمل داخل التطبيق (أصل https/capacitor آمن)،
  والتحديث يصل بإصدار تطبيق جديد لا بتحديث الموقع وحده.

---

# Arab Chess — Mobile apps (Android & iPhone)

Android and iPhone apps wrapping the very same web build (`apps/web/dist`)
with [Capacitor](https://capacitorjs.com) — no second copy of the game code;
any site update reaches both apps by rebuilding and re-syncing.

- **Name:** شطرنج العرب (Arab Chess) · **Id:** `com.novence974.arabchess`
- **Identity:** charcoal `#0b0907` / amber gold; icon and splash generated
  from the site's existing icons (`apps/web/public/icons`).
- **Accounts & data: the same Supabase** — both apps use the site's own
  Supabase project (Hamad's confirmed choice after comparing Supabase and
  Firebase), so one account works on site and mobile. The project reaches
  the apps at web-build time through two public variables only:
  `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the anon key is public;
  RLS policies are the protection). **Never** put `service_role` or any
  secret in code or the repo. Built without the variables, the app works
  fully but without the account section.

## Build locally

Requirements: Node ≥20; Android needs JDK 21 + Android SDK (compileSdk 37,
minSdk 26); iPhone needs macOS + Xcode (an IPA cannot be built on Linux).

```bash
# 1) Build the web (with Supabase if you want accounts in the app)
VITE_SUPABASE_URL=... VITE_SUPABASE_ANON_KEY=... npm run build   # repo root

# 2) Install mobile tooling and sync
cd apps/mobile
npm ci --workspaces=false        # or npm install --workspaces=false
./node_modules/.bin/cap sync     # copies apps/web/dist into android/ and ios/

# 3) Android: installable debug APK
cd android && ./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk

# 4) iPhone (Mac only)
cd ../ios/App && open App.xcodeproj   # pick the signing team, Run/Archive
```

Isolation note: `apps/mobile` is **deliberately outside the root
workspaces** (the root lists `apps/server` and `apps/web` explicitly) and
has its own `package-lock.json`, so root `npm ci` never breaks and
Capacitor tooling is not installed on every site deploy (Cloudflare). The
pinned Capacitor versions exist on npm and install from here only:
`npm ci --workspaces=false`. Use `./node_modules/.bin/cap` or this
folder's `npm run sync` scripts.

Icons/splashes are generated from `assets/` via
`./node_modules/.bin/capacitor-assets generate --android --ios`
(the 1024 icon is upscaled from the existing 512; replace `assets/icon.png`
with a native 1024 when available and regenerate).

## Free builds on GitHub Actions

Two ready workflow templates live in [`ci/`](ci/): `mobile-android.yml`
builds the APK on Ubuntu, `mobile-ios.yml` builds the IPA on a macOS runner
(free for public repos). Copy them to `.github/workflows/` to enable.
Warning: pushing workflow files can be refused (403) if the token lacks the
`workflows` permission; Hamad can then add them via the GitHub UI or grant
the permission.

In CI, Supabase values come from the repo's existing secrets
(`SUPABASE_URL` / `SUPABASE_ANON_KEY` — the same names the site deploy
uses), so accounts reach both apps with no new secret in code.

## Android signing (optional)

The debug build installs as-is (sideloading on Hamad's device). For a
release signed with his own key: he creates a keystore outside the repo,
then either places a local `android/keystore.properties` (git-ignored):

```properties
storeFile=/path/to/release.keystore
storePassword=...
keyAlias=...
keyPassword=...
```

or adds the GitHub secrets `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
and the workflow builds signed APK/AAB. The key and its passwords are
never sent in chat.

## iPhone signing & IPA

An IPA cannot be built on Linux (no Xcode/macOS), but the `ios/` project is
complete and ready (Swift Package Manager, no CocoaPods, iOS 16+). Two ways:

1. **CI on a macOS runner** (easiest): enable `ci/mobile-ios.yml`. With no
   secrets it produces `arab-chess-unsigned.ipa` (unsigned: not directly
   installable on a stock iPhone, but re-signable with AltStore/Sideloadly
   using a personal Apple ID). For an IPA signed with Hamad's certificate,
   **he himself** adds in GitHub Settings → Secrets:
   `IOS_CERTIFICATE_P12_BASE64`, `IOS_CERTIFICATE_PASSWORD`,
   `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID` (optionally
   `IOS_EXPORT_METHOD`: `development` by default, `ad-hoc`, or
   `app-store-connect`). The provisioning profile must cover
   `com.novence974.arabchess` (or a wildcard) and include his device for
   development/ad-hoc signing. The certificate and its password are never
   sent in chat and never enter the repo; base64 conversion happens on his
   own device.
2. **Mac + Xcode**: open `ios/App/App.xcodeproj`, pick his team under
   Signing & Capabilities (automatic signing), then Archive → Distribute.

## Known notes

- **Google sign-in inside the app**: Supabase email/password works as-is.
  Google OAuth opens inside the app WebView, which Google usually rejects,
  and Supabase would need the app origins (`https://localhost` for Android,
  `capacitor://localhost` for iPhone) added to Redirect URLs in the
  Supabase dashboard. The full fix later is system browser + deep link —
  not done yet, and the site code was not modified for this task.
- The owner-only `/connect` page ships inside the app bundle exactly as on
  the public site; it carries no token (the token is encrypted on Hamad's
  device only).
- The site's service worker runs inside the app (secure https/capacitor
  origin); updates arrive with a new app release, not a site deploy alone.
