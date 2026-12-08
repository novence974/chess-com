# شطرنج العرب · Arab Chess

لعبة شطرنج ثلاثية الأبعاد واقعية تحاكي اللعب على طاولة حقيقية (Over-The-Board)، تعمل من المتصفح على الكمبيوتر والجوال، ولاحقاً كتطبيق Android وiOS عبر Capacitor.

Realistic 3D over-the-board chess for desktop and mobile browsers (Babylon.js + TypeScript), later wrapped for Android/iOS with Capacitor.

**الحالة:** المرحلة 1، تجربة لعب كاملة ضد الكمبيوتر وبين لاعبَين على جهاز واحد.

ما تحتويه المرحلة 1: أربع قاعات (مكتب منزلي، مجلس، قاعة بطولة، نادٍ ومكتبة)، خمس رقع، خمس تشطيبات للقطع، ساعة شطرنج ثلاثية الأبعاد، ثمانية مستويات للكمبيوتر بطابع بشري، أنظمة وقت من الرصاصي إلى الكلاسيكي، التراجع والاستسلام وعرض التعادل، الحفظ والاستئناف التلقائي، سجل النقلات وPGN، صوت إجرائي، وتطبيق قابل للتثبيت (PWA) يعمل دون اتصال بعد أول زيارة. كل الأصول البصرية والصوتية تُولَّد برمجياً، ما عدا مجسم القطع المرخّص (انظر `ASSETS_LICENSES.md`).

## البنية (Monorepo)

| المسار | الدور |
| --- | --- |
| `packages/chess-core` | نواة الشطرنج: القوانين والحالة وFEN/PGN. بلا رسوميات، وتعمل لاحقاً على الخادم أيضاً |
| `packages/protocol` | رسائل الشبكة بين العميل والخادم (مُصممة الآن، والخادم يأتي بعد المرحلة 1) |
| `packages/game-controller` | جلسة المباراة: الساعة، التراجع، الاستسلام، التعادل، الحفظ والاستعادة، PGN |
| `packages/engine` | واجهة `ChessEngine` موحدة، وتنفيذ Stockfish داخل Web Worker، ومستويات الذكاء البشرية (`levels.ts`) |
| `packages/render` | المشهد ثلاثي الأبعاد: Babylon.js، حزم الأصول عند الطلب، الإضاءة، الظلال، السحب والإفلات، مقياس الأداء |
| `apps/web` | تطبيق المتصفح (Vite) |
| `tools/assets` | خط إنتاج الأصول: ضغط المجسمات والخامات إلى حزم خفيفة |
| `docs` | القرارات المعتمدة |

## التشغيل

```bash
npm install
npm run dev        # http://localhost:5173 (and on your LAN for phone testing)
npm run build      # apps/web/dist, a static site
npm test           # chess-core, engine levels, game-controller tests
npm run typecheck
```

`?gl=webgl2` في الرابط يفرض WebGL2 بدل WebGPU، و`?model=full|lite` يختار نموذج القطع الكامل أو الخفيف.

مؤشر الأداء مخفي افتراضياً، ويُفعَّل من الإعدادات.

## النشر للتجربة على الجوال

الموقع ثابت بالكامل بعد البناء. أسهل طريقة: ربط المستودع الخاص بـ Vercel أو Netlify أو Cloudflare Pages (مجانية وتدعم المستودعات الخاصة)، فيُنشر تلقائياً مع كل دفع إلى `main`.

- **Vercel:** استيراد المستودع، والإعدادات تُقرأ من `vercel.json`.
- **Netlify:** استيراد المستودع، والإعدادات تُقرأ من `netlify.toml`.
- **Cloudflare Pages:** أمر البناء `npm run build`، ومجلد الإخراج `apps/web/dist`.

## التراخيص

- الكود: مغلق المصدر، جميع الحقوق محفوظة.
- محرك Stockfish 18 Lite (GPL-3.0) يُنسخ من npm وقت البناء ولا يُحفظ في المستودع، وهو معزول خلف `packages/engine`. انظر `docs/decisions.md`.
- الأصول: انظر `ASSETS_LICENSES.md`.
