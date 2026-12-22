# ملاحظات المطوّر (novence974) · Developer notes (novence974)

- لوحة المتابعة: `roadmap/arab-chess-roadmap.html` (انظر `roadmap/README.md`). مع كل طلب دمج يُدمج، حدّث حالات المهام في `SEED.phases`، وأضف مدخلاً في أول `SEED.log`، واضبط `SEED.updated` على تاريخ اليوم. المجلد خارج بناء التطبيق ونشره، وخلّه كذا.
- العربية أولاً في الواجهة والوثائق، والإنجليزية كاملة بجانبها. أي نص واجهة جديد يدخل قاموسي `apps/web/src/i18n/ar.ts` و`en.ts` معاً، والاختبار يمنع نقص المفاتيح.
- لا تضع أي مفاتيح أو أسرار في المستودع.

- Roadmap tracker: `roadmap/arab-chess-roadmap.html` (see `roadmap/README.md`). With every PR you merge, update the task statuses in `SEED.phases`, prepend an entry to `SEED.log`, and set `SEED.updated` to today. The folder is outside the app build and deploy; keep it that way.
- Arabic first in the UI and documentation, with complete English beside it. Every new UI string goes into both `apps/web/src/i18n/ar.ts` and `en.ts`; the test prevents missing keys.
- Never commit keys or secrets.
