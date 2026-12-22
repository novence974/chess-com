# مستويات الكمبيوتر وحدود أرقامها

أرقام القوة المعروضة بجانب المستويات الثمانية **تقريبية للاسترشاد فقط**: ليست تصنيفاً رسمياً، ولا هي على مقياس FIDE أو CCRL أو Lichess، ولم تُعايَر المستويات في مباريات مصنّفة ضد خصوم معروفين. فائدتها ترتيب المستويات للاعب فقط، والقوة الفعلية تتغير مع سرعة الجهاز وضبط الوقت.

الفصل بين المستويات العليا ليس بزمن البحث وحده:

| المستوى | الاسم | الرقم التقريبي | كيف يلعب |
| --- | --- | --- | --- |
| 6 | خبير | ≈2150 | بحث حتى عمق 12 / 700ms، ويختار بين أفضل 3 خطوط باحتمالات بشرية، فقد يخطئ خطأً صغيراً |
| 7 | أستاذ | ≈2450 | أفضل نقلة دائماً، بحث حتى عمق 16 / 1400ms |
| 8 | أقصى قوة | محرك العرب كامل | أفضل نقلة دائماً، بلا سقف عمق، 2500ms لكل نقلة في المتصفح |

قوة المحرك الكامل نفسها مقاسة منفصلة في `engine/docs/ELO_LOG.md` (نحو 3050–3100 على مقياس CCRL Blitz تقديراً من 720 مباراة، و2834 ضد Stockfish المحدود UCI_Elo)؛ تلك أرقام المحرك الأصلي بوقت 10+0.1، لا أرقام مستويات المتصفح.

المعايرة الحقيقية للمستويات تحتاج مباريات كثيرة ضد خصوم مصنّفين لكل مستوى، وهي عمل لاحق لم يُنجز بعد؛ حتى يحدث، لا تُقرأ الأرقام المعروضة كتصنيف.

## English summary

The strength numbers beside the eight computer levels are **rough guides only**: not official ratings, not on the FIDE, CCRL or Lichess scale, and not calibrated in rated games. They only order the levels; actual strength varies with device speed and time control. Levels 6/7/8 differ by more than search time: 6 still picks among the best three lines human-style (depth 12 / 700ms), 7 always plays its best move at capped depth 16 / 1400ms, and 8 is the uncapped full engine at 2500ms per move in the browser. The full engine's own measured strength is documented separately in `engine/docs/ELO_LOG.md`. Real per-level calibration needs many games against rated opponents and has not been done yet.
