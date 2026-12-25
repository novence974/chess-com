# إصدارات المحرك · Engine versions

## الحالي على الموقع: nn7 (الجولة الثانية) · Live on the site: nn7 (round 2)

- رُفعت للاختبار على الموقع بتاريخ 2026-12-25 بأمر صاحب المشروع.
- الشبكة: `engine/nets/arab-nnue.bin` (نسخة نصية مرافقة: `engine/nets/arab-nnue.bin.b64`)،
  394,754 بايت، SHA-256:
  `c0293777a9baa3c2923af25ff6b184cc89c4276a7d6e63a99c7c9b06e3c39396`
- التدريب: 22,446,206 وضعية متراكمة (الجولة الأولى 6,408,435 + الجولة الثانية 16,037,771)،
  بداية دافئة من شبكة nn6، لعب ذاتي بمحرك العرب فقط.
- بوابة الاعتماد: 800 مباراة ضد nn6 — 192 فوزًا / 516 تعادلًا / 92 خسارة،
  **+43.7 ± 13.8 Elo**، بلا نهايات وقت أو نقلات غير قانونية أو أعطال.
- بناء الموقع (يُفك من base64 وقت البناء، انظر `apps/web/scripts/copy-engine.mjs`):
  - SIMD: `apps/web/arab-engine.wasm.b64` ← `arab-engine.wasm`، 560,078 بايت،
    SHA-256 `a4a73d47cee0b86339a819dad37e14ab59b978e54361c947476273fe0ed54908`
  - Scalar: `apps/web/arab-engine-scalar.wasm.b64` ← `arab-engine-scalar.wasm`،
    559,726 بايت،
    SHA-256 `9efe76ac00b894692c8886393036978b23ae5e626d2ebc9d18c4cfe919d4be50`
- الجولة الثالثة (نحو 100 مليون وضعية) جارية على Kaggle ولم تتوقف؛ لا استبدال
  قادم إلا بفوز مثبت وموافقة صاحب المشروع.

## المؤرشفة: nn6 · Archived: nn6

- الشبكة السابقة محفوظة في `engine/nets/archive/nn6-17.9M.nnue.b64`
  (base64، فكّها يعطي الملف الأصلي حرفيًا)، 394,754 بايت، SHA-256:
  `279038ba6c21f8cd8d7350413ce66da74b631e92cba581c2ad2a42f1bb510d03`
- تدريبها: 17.9 مليون وضعية لعب ذاتي، 768×256×2 CReLU.
- بناء الموقع القديم (SIMD) كان 555,852 بايت، SHA-256:
  `fd6001769aebed3f3c7293b2f0d173b3078b3a2d6e497d72e55e072664948f56`
  وباقٍ في تاريخ Git قبل كوميت رفع nn7.
- للرجوع إليها: فك base64 إلى `engine/nets/arab-nnue.bin`، وأعد
  `NET_VERSION`/`NET_SHA256`/`NET_INFO` في `engine/src/nnue.rs` إلى
  `nn6` / `279038ba6c21`، ثم `npm run engine:wasm` وترميز البناءين base64.

---

## Live on the site: nn7 (round 2)

- Published to the site for testing on 2026-12-25 at the project owner's order.
- Network: `engine/nets/arab-nnue.bin` (text copy: `engine/nets/arab-nnue.bin.b64`),
  394,754 bytes, SHA-256
  `c0293777a9baa3c2923af25ff6b184cc89c4276a7d6e63a99c7c9b06e3c39396`.
- Training: 22,446,206 accumulated positions (round 1: 6,408,435 + round 2:
  16,037,771), warm-started from the nn6 network, self-play by Arab Engine only.
- Adoption gate: 800 games vs nn6 — 192W / 516D / 92L, **+43.7 ± 13.8 Elo**,
  no time, illegal-move, or crash endings.
- Site builds (decoded from base64 at build time, see
  `apps/web/scripts/copy-engine.mjs`):
  - SIMD: `apps/web/arab-engine.wasm.b64` → `arab-engine.wasm`, 560,078 bytes,
    SHA-256 `a4a73d47cee0b86339a819dad37e14ab59b978e54361c947476273fe0ed54908`
  - Scalar: `apps/web/arab-engine-scalar.wasm.b64` → `arab-engine-scalar.wasm`,
    559,726 bytes,
    SHA-256 `9efe76ac00b894692c8886393036978b23ae5e626d2ebc9d18c4cfe919d4be50`
- Round 3 (toward 100M positions) is running on Kaggle and was not stopped; no
  future swap without a proven win and the owner's approval.

## Archived: nn6

- The previous network is kept at `engine/nets/archive/nn6-17.9M.nnue.b64`
  (base64; decoding gives the original file byte-for-byte), 394,754 bytes,
  SHA-256 `279038ba6c21f8cd8d7350413ce66da74b631e92cba581c2ad2a42f1bb510d03`.
- Its training: 17.9M self-play positions, 768×256×2 CReLU.
- The old site SIMD build was 555,852 bytes, SHA-256
  `fd6001769aebed3f3c7293b2f0d173b3078b3a2d6e497d72e55e072664948f56`,
  and remains in Git history before the nn7 publish commit.
- To roll back: decode the base64 into `engine/nets/arab-nnue.bin`, restore
  `NET_VERSION`/`NET_SHA256`/`NET_INFO` in `engine/src/nnue.rs` to
  `nn6` / `279038ba6c21`, then `npm run engine:wasm` and re-encode both builds.
