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
