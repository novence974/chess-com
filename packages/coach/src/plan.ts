/**
 * Adaptive training plan (doc 5.4 and 5.5): turns the profile and the mistake memory into a
 * short, ordered list of exercises, each tied to a measured problem. The coach only suggests
 * what the data supports, and says why.
 */
import { KIND_AR, type MistakeKind, type MotifKind } from '@arab-chess/analysis';
import type { MemoryStats } from './memory.ts';
import type { PlayerProfile } from './profile.ts';

/** Puzzle themes available in the app's puzzle packs. */
export type Theme = 'mix' | 'mate1' | 'mate2' | 'mate3' | 'fork' | 'pin' | 'skewer' | 'discovered' | 'sacrifice' | 'hanging' | 'backrank' | 'deflection' | 'endgame';

export type TrainingItem =
  | { type: 'mistakes'; count: number; reason: string }
  | { type: 'puzzles'; theme: Theme; count: number; reason: string };

const KIND_THEME: Record<MistakeKind, Theme> = {
  'missed-mate': 'mate2', 'allowed-mate': 'backrank', 'hung-piece': 'hanging', 'missed-capture': 'hanging',
  'bad-trade': 'hanging', 'king-safety': 'backrank', 'missed-tactic': 'fork', 'allowed-tactic': 'fork', positional: 'mix',
  'ignored-threat': 'hanging', 'missed-opportunity': 'mix',
};
const MOTIF_THEME: Partial<Record<MotifKind, Theme>> = {
  fork: 'fork', pin: 'pin', skewer: 'skewer', 'discovered-attack': 'discovered', 'discovered-check': 'discovered', 'double-check': 'discovered',
};
export const THEME_AR: Record<Theme, string> = {
  mix: 'تكتيك منوّع', mate1: 'كش مات في نقلة', mate2: 'كش مات في نقلتين', mate3: 'كش مات في ثلاث', fork: 'الشوكة', pin: 'التثبيت',
  skewer: 'السيخ', discovered: 'الهجوم المكشوف', sacrifice: 'التضحية', hanging: 'القطع غير المحمية', backrank: 'الصف الأخير',
  deflection: 'الإبعاد', endgame: 'النهايات',
};

/** Most frequent tactical motif behind the player's errors, if any. */
function topMotif(p: PlayerProfile): MotifKind | null {
  const e = Object.entries(p.motifs).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
  return e && (e[1] ?? 0) >= 2 ? (e[0] as MotifKind) : null;
}

export function trainingPlan(p: PlayerProfile, mem: MemoryStats, o: { maxItems?: number } = {}): TrainingItem[] {
  const items: TrainingItem[] = [];
  if (mem.due > 0) items.push({ type: 'mistakes', count: Math.min(10, mem.due), reason: `${mem.due} من أخطائك السابقة حان موعد مراجعتها: حلّها من جديد حتى لا تتكرر.` });

  const used = new Set<Theme>();
  const motif = topMotif(p);
  if (motif && MOTIF_THEME[motif]) {
    const th = MOTIF_THEME[motif]!;
    used.add(th);
    items.push({ type: 'puzzles', theme: th, count: 10, reason: `أخطاؤك ارتبطت ${p.motifs[motif]} مرات بنمط «${THEME_AR[th]}».` });
  }
  for (const w of p.weaknesses) {
    if (w.trend === 'gone' || w.trend === 'stable') continue;
    const th = KIND_THEME[w.kind];
    if (used.has(th) || th === 'mix') continue;
    used.add(th);
    const trend = w.trend === 'improving' ? ' (يتحسن، واصل)' : w.trend === 'new' ? ' (ظهر مؤخراً)' : '';
    items.push({ type: 'puzzles', theme: th, count: 8, reason: `«${KIND_AR[w.kind]}» تكرر ${w.total} مرة${trend}.` });
  }
  const ph = p.phases;
  if (ph.endgame != null && ph.middlegame != null && ph.endgame < ph.middlegame - 8 && !used.has('endgame')) {
    items.push({ type: 'puzzles', theme: 'endgame', count: 6, reason: `دقتك في النهايات ${Math.round(ph.endgame)}% مقابل ${Math.round(ph.middlegame)}% في وسط اللعب.` });
  }
  if (!items.length) items.push({ type: 'puzzles', theme: 'mix', count: 10, reason: 'لا توجد مشكلة متكررة بعد: تدريب تكتيكي منوّع يحافظ على مستواك.' });
  return items.slice(0, o.maxItems ?? 4);
}

/** Learning measurement (doc 5.8): one line per problem that has data across time. */
export function progressNotes(p: PlayerProfile): string[] {
  const out: string[] = [];
  if (p.accuracyChange != null) out.push(p.accuracyChange >= 0 ? `دقتك في آخر المباريات ارتفعت ${p.accuracyChange} نقطة عن السابق.` : `دقتك في آخر المباريات انخفضت ${Math.abs(p.accuracyChange)} نقطة عن السابق.`);
  for (const w of p.weaknesses) {
    if (w.trend === 'gone') out.push(`«${KIND_AR[w.kind]}» اختفى من مبارياتك الأخيرة.`);
    else if (w.trend === 'improving') out.push(`«${KIND_AR[w.kind]}» قلّ من ${w.earlier.toFixed(1)} إلى ${w.recent.toFixed(1)} لكل مباراة.`);
    else if (w.trend === 'new') out.push(`«${KIND_AR[w.kind]}» ظهر في مبارياتك الأخيرة.`);
  }
  if (p.hastyShare != null && p.hastyShare >= 0.4) out.push(`${Math.round(p.hastyShare * 100)}% من أخطائك الكبيرة لُعبت في أقل من ثلاث ثوانٍ.`);
  return out;
}
