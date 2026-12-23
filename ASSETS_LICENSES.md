# رخص الأصول · Asset licenses

الأصول الخارجية تبقى برخصها الأصلية مع النسبة لأصحابها، ولا تشملها رخصة MIT الخاصة بكود المشروع وأصوله الأصلية.


| Asset | Path | License | Attribution |
| --- | --- | --- | --- |
| Chess set and board "A Beautiful Game" | `apps/web/public/packs/staunton-aswf/set.glb` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | © 2020 ASWF (MaterialX Project) original model; © 2022 Ed Mackey glTF conversion; from [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/ABeautifulGame). Simplified (meshoptimizer), textures resized to 1024 px WebP, quantized. |
| HDRI "Venice Sunset" 1k | `apps/web/public/env/venice_sunset_1k.hdr` | CC0 | Poly Haven (polyhaven.com), via the three.js examples. |
| 2D board themes and piece sets (12 boards, 10 sets) | `apps/web/src/board/themes2d.ts`, `pieces2d.ts`, `shapes2d.ts`, `pixel-sprites.ts` | MIT (see `LICENSE`) | Original vector art generated in code for Arab Chess. No third-party images or piece art. |
| Lichess puzzle database (ألغاز) | `apps/web/public/data/puzzles/*.json` (built by `tools/data/build-puzzles.mjs`) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | Lichess (database.lichess.org). Puzzle positions/ratings from the open Lichess puzzle database; selection and packaging are ours. |
| Lichess chess openings (الافتتاحيات) | `apps/web/public/data/openings.json`, `tools/data/openings-src/*.tsv` (built by `tools/data/build-openings.mjs`) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | lichess-org/chess-openings. Opening names/ECO/lines only; the Arabic explanations in the app are original. |
| Arab Engine (محرك العرب) | `engine/` (source), `apps/web/public/arab-engine/` (WASM build) | MIT (see `LICENSE`) | Original code written for Arab Chess. No third-party engine code. |

CC BY 4.0 requires visible credit: the app shows it in Settings.

Third-party assets above keep their own licenses and are not covered by the MIT License that applies to the project's own code and original assets.

بالعربية: مجسم القطع CC BY 4.0 ويتطلب نسبة ظاهرة لأصحابه (تظهر في إعدادات التطبيق)، وHDRI وبيانات Lichess (الألغاز والافتتاحيات) برخصة CC0، وأطقم 2D ومحرك العرب أصلية برخصة MIT.
