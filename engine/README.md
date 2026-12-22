# محرك العرب (Arab Engine)

محرك شطرنج أصلي لـ«شطرنج العرب»، مكتوب من الصفر بلغة Rust. لا يحتوي أي كود أو جداول أو شبكات من Stockfish أو أي محرك آخر، فهو ملك للمشروع بالكامل ولا تلزمه رخصة GPL.

- **في المتصفح:** يُبنى إلى WebAssembly (نحو 140KB بدل 7MB لـ Stockfish Lite) ويعمل داخل Web Worker، ويتكلم بروتوكول UCI. الملف المبني محفوظ في `apps/web/public/arab-engine/`.
- **كبرنامج عادي:** نفس الكود يُبنى برنامج UCI يعمل مع أي واجهة شطرنج (Arena، Cute Chess، fastchess) لاختبار القوة.

## البنية الحالية (المرحلة 1)

| الجزء | الملف | المحتوى |
|---|---|---|
| الرقعة | `src/bitboard.rs`, `src/position.rs` | Bitboards بـ 64 بت، Magic bitboards تُحسب عند التشغيل، Zobrist hashing، copy-make |
| توليد النقلات | `src/movegen.rs` | نقلات شبه قانونية مع فحص القانونية بعد التنفيذ. مُتحقق منها بـ perft على 6 أوضاع مرجعية |
| التقييم | `src/nnue.rs`, `src/eval.rs` | شبكة NNUE خاصة (768→256×2) مدربة على 17.9 مليون موقع من مباريات المحرك ضد نفسه، مدمجة منذ v3. التقييم اليدوي يبقى احتياطاً |
| التقييم اليدوي | `src/eval.rs` | تقييم يدوي متدرج (وسط/نهاية): مادة، جداول مواقع، حركية، بنية البيادق، البيادق الحرة، أمان الملك، التهديدات، المواقع المتقدمة، تقليص النهايات المتعادلة |
| البحث | `src/search.rs` | تعميق تدريجي، نوافذ طموح، PVS، جدول تحويل، Null-move، Reverse futility، Razoring، LMR، LMP، تقليم بالتاريخ وSEE، تمديد الكش، Killers، Counter-move، تاريخ الأسر، بحث هادئ مع SEE، MultiPV |
| الواجهة | `src/uci.rs`, `src/wasm.rs` | UCI للبرنامج العادي، وUCI عبر postMessage للمتصفح |
| القياس | `src/bin/arab-match.rs` | مباريات آلية بين محركين مع تقدير الإيلو وهامش الخطأ وSPRT |

## الإصدارات والبصمة

- رقم إصدار المحرك في `Cargo.toml` (الحالي **3.0.0**) ويظهر في `id name` وفي `arab-engine --version`.
- الشبكة المدمجة لها رقم إصدار وبصمة: `nn6-279038ba6c21` (أول 12 خانة من SHA-256 لملف `nets/arab-nnue.bin`). يطبعها المحرك في `info string` عند أمر `uci`، واختبار `cargo test` يفشل لو تغير الملف بدون تحديث البصمة.

## الأوامر

```bash
npm run engine:test     # اختبارات perft والتقييم
npm run engine:wasm     # بناء نسخة المتصفح (SIMD128) ونسخها إلى apps/web/public/arab-engine/
npm run engine:wasm:scalar  # نسخة بلا SIMD للمتصفحات القديمة (Safari قبل 16.4)، يختارها الموقع تلقائياً عند غياب SIMD
cargo run --release --manifest-path engine/Cargo.toml -- bench 12   # سرعة البحث
```

## قياس القوة (الإيلو)

كل تحسين يُقبل فقط إذا أثبتت المباريات أنه أقوى:

```bash
# نسخة جديدة ضد القديمة، تتوقف تلقائياً عند حسم SPRT
engine/target/release/arab-match --engine ./arab-new --engine ./arab-old --tc 8+0.08 --concurrency 4 --games 4000 --sprt 0 5
```

للرقم المطلق: نلعب Gauntlet ضد محركات مفتوحة المصدر لها تقييم منشور في قوائم CCRL (مثل نسخ متعددة من محرك Stash، تغطي من 1500 إلى 3000+)، ونضيف الفرق إلى تقييمها. **على مقياس CCRL Blitz:** نحو 3050 إلى 3100 من 720 مباراة ضد نسخ Stash المصنفة (أقربها لمستوانا Stash 27 و29: نتيجة 51-53%)، بوقت 10+0.1، الأمر `engine/tools/ccrl_gauntlet.sh`. ضد Stockfish 19 المحدود (UCI_Elo، 10+0.1) يقدَّر v3 بنحو 2834 (هامش 95%: 2786 إلى 2882، 200 مباراة)؛ الأمر المعاد للاختبار: `engine/tools/sf19_rating.sh 3 2800:66 2850:68 2900:66` (التفاصيل في `docs/ELO_LOG.md`). التقدير الأولي للمرحلة 1: بين 2000 و2400 تقريباً.

## خارطة الطريق

| المرحلة | العمل | الهدف التقريبي |
|---|---|---|
| 1 (هذه) | Bitboards، بحث Alpha-Beta كامل، تقييم يدوي | 2000 إلى 2400 |
| 2 | ضبط معاملات التقييم آلياً (Texel tuning) على مواقع من مباريات المحرك ضد نفسه، تحسين إدارة الوقت، Lazy SMP متعدد الخيوط للنسخة العادية | 2500 إلى 2700 |
| 3 | شبكة NNUE خاصة: مدخلات HalfKAv2_hm (ملك + قطعة، مع عكس أفقي)، طبقة أولى مع Factorized features أثناء التدريب، ومخرجات بدلاء متعددة (Layer stacks) حسب عدد القطع. تُدرب فقط على بيانات مباريات المحرك ضد نفسه، بأدواتنا | 2800 إلى 3100 |
| 4 | دورات متكررة: بيانات أكثر (مليارات المواقع)، شبكات أكبر، تحسين البحث بـ SPRT | نحو 3300 إلى 3600 (طويل المدى، يحتاج حوسبة كبيرة) |

ملاحظة: نسخة المتصفح أحادية الخيط وأبطأ من النسخة العادية، وشبكة NNUE ستزيد حجم الملف (عادة 10 إلى 40MB)، لذلك قد نوفر نسختين: خفيفة للجوال وكاملة للتحليل.

---

## English summary

Arab Engine is an original chess engine written from scratch in Rust for Arab Chess. It
contains no code, tables, or networks from Stockfish or any other engine, so it is fully
owned by the project and covered by the MIT License. In the browser it compiles to
WebAssembly (about 140KB) and runs in a Web Worker speaking UCI; the same code builds a
native UCI program for strength testing. Move generation is verified with perft on six
reference positions. The Arabic text above is the reference.
