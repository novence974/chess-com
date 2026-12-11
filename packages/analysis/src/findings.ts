/**
 * Detectors (VISION: «المكتشفات»): one schema for everything the analysis finds in a game, so the
 * player profile, the academy and the review all read the same thing. Each finding names the
 * skill it measures; the profile tracks skills over games, the academy trains the weak ones.
 *
 * Version the detector set apart from the analyzer: a new detector changes findings, not grades.
 */
import type { Color } from '@arab-chess/chess-core';
import type { MistakeKind } from './explain.ts';
import type { GameReport, MoveAnalysis } from './report.ts';

export const DETECTORS_VERSION = '1.0.0';

export type Skill = 'threat-awareness' | 'opportunity' | 'calculation' | 'king-safety' | 'strategy';

export const SKILL_AR: Record<Skill, string> = {
  'threat-awareness': 'الانتباه لتهديدات الخصم',
  opportunity: 'استغلال الفرص',
  calculation: 'حساب التبادلات',
  'king-safety': 'أمان الملك',
  strategy: 'التمركز والخطة',
};

/** Which skill each kind of error shows a gap in. */
export const SKILL_OF: Record<MistakeKind, Skill> = {
  'ignored-threat': 'threat-awareness', 'allowed-mate': 'threat-awareness', 'allowed-tactic': 'threat-awareness', 'hung-piece': 'threat-awareness',
  'missed-opportunity': 'opportunity', 'missed-mate': 'opportunity', 'missed-tactic': 'opportunity', 'missed-capture': 'opportunity',
  'bad-trade': 'calculation', 'king-safety': 'king-safety', positional: 'strategy',
};

export interface Finding {
  skill: Skill;
  kind: MistakeKind;
  /** 1 inaccuracy, 2 mistake, 3 blunder. */
  severity: 1 | 2 | 3;
  side: Color;
  ply: number;
  san: string;
  /** What backs the finding: the better move and the opponent's answer to the played one. */
  evidence: { best: string; reply?: string; prev?: string; lossPct: number };
}

const SEVERITY = { inaccuracy: 1, mistake: 2, blunder: 3 } as const;

export function findingOf(m: MoveAnalysis, prev?: MoveAnalysis): Finding | null {
  if (!m.kind || !(m.grade in SEVERITY)) return null;
  return {
    skill: SKILL_OF[m.kind], kind: m.kind, severity: SEVERITY[m.grade as keyof typeof SEVERITY], side: m.mover, ply: m.ply, san: m.san,
    evidence: { best: m.bestSan, ...(m.replySan ? { reply: m.replySan } : {}), ...(prev ? { prev: prev.san } : {}), lossPct: Math.round(m.loss * 1000) / 10 },
  };
}

/** Every finding in a report (reports from before the detectors work too: findings derive from moves). */
export function findingsOf(r: GameReport, side?: Color): Finding[] {
  const out: Finding[] = [];
  r.moves.forEach((m, i) => {
    if (side && m.mover !== side) return;
    const f = findingOf(m, r.moves[i - 1]);
    if (f) out.push(f);
  });
  return out;
}

/** Findings per skill for one side of one game, weighted by severity. */
export function skillCounts(fs: Finding[]): Record<Skill, number> {
  const c = Object.fromEntries(Object.keys(SKILL_AR).map((k) => [k, 0])) as Record<Skill, number>;
  for (const f of fs) c[f.skill] += f.severity;
  return c;
}
