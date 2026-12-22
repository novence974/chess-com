# المساهمة في شطرنج العرب · Contributing to Arab Chess

أهلاً بك! المشروع مفتوح المصدر برخصة MIT وحقوق النشر لـ novence974، ومساهمتك مرحّب بها.

Welcome! This project is open source under the MIT License (Copyright (c) 2026 novence974), and contributions are welcome.

## البدء · Getting started

```bash
npm install
npm run dev
npm test
npm run typecheck
```

- Node.js >= 20. محرك الشطرنج في `engine/` بلغة Rust ويُبنى إلى WebAssembly (`npm run engine:wasm`).
- The chess engine in `engine/` is Rust compiled to WebAssembly (`npm run engine:wasm`).

## قواعد بسيطة · Ground rules

- افتح Issue قبل التغييرات الكبيرة عشان نتناقش، وخلّ الـ PR صغيراً ومركّزاً.
- شغّل `npm test` و`npm run typecheck` قبل الإرسال، واذكر ما اختبرته فعلاً.
- لا تضف أصولاً أو كوداً من طرف ثالث إلا برخصة واضحة، ووثّقها في `ASSETS_LICENSES.md` أو `engine/docs/LICENSES.md` مع النسبة لأصحابها.
- لا تضع أي مفاتيح أو أسرار في الكود أو الـ PR.
- بمساهمتك توافق أن تُنشر مساهمتك برخصة MIT نفسها.

- Open an issue before large changes, and keep pull requests small and focused.
- Run `npm test` and `npm run typecheck` before submitting, and say what you actually tested.
- Only add third-party code or assets with a clear license, documented with attribution.
- Never commit keys or secrets.
- By contributing, you agree your contribution is licensed under the MIT License.

## خطوة بخطوة للمبتدئ · Step by step for beginners

١. سوِّ Fork للمستودع من زر Fork في GitHub.
٢. نزّل نسختك وشغّلها: `git clone` ثم `npm install` ثم `npm run dev` وافتح `http://localhost:5173`.
٣. سوِّ تغييراً صغيراً واحداً، وجرّبه بنفسك في المتصفح.
٤. شغّل `npm test` و`npm run typecheck` وتأكد أنها ناجحة.
٥. ادفع تغييرك وافتح Pull Request، واكتب بالعربية أو الإنجليزية وش غيّرت ووش اختبرت.

1. Fork the repository with the Fork button on GitHub.
2. Clone your copy and run it: `git clone`, then `npm install`, then `npm run dev`, and open `http://localhost:5173`.
3. Make one small change and try it yourself in the browser.
4. Run `npm test` and `npm run typecheck` and make sure they pass.
5. Push your change and open a Pull Request describing, in Arabic or English, what you changed and what you tested.

## الترجمة · Translation

العربية هي الأصل، والإنجليزية كاملة بجانبها. أي نص واجهة جديد يدخل القاموسين معاً: `apps/web/src/i18n/ar.ts` و`apps/web/src/i18n/en.ts`، واختبار الاكتمال يمنع نقص أي مفتاح.

Arabic is primary and English is complete beside it. Every new UI string goes into both dictionaries, `apps/web/src/i18n/ar.ts` and `apps/web/src/i18n/en.ts`; the completeness test prevents missing keys.
