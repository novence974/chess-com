/**
 * Adapter from any engine with the `ChessEngine` search shape (structural: no dependency on
 * the engine package) to the analysis `Evaluator`. Uses MultiPV 2 so "Great" moves (the only
 * move that holds) can be recognised.
 */
import { turnOf } from './board.ts';
import { whiteCp } from './score.ts';
import type { Evaluator, PositionEval } from './report.ts';

interface Line { scoreCp?: number; mate?: number; pv: string[]; depth: number }
export interface SearchingEngine {
  readonly name: string;
  readonly id?: string;
  search(fen: string, o: { movetimeMs?: number; depth?: number; multiPv?: number; skill?: number }): Promise<{ bestMove: string; info?: Line; lines: Line[] }>;
}

export function engineEvaluator(engine: SearchingEngine, o: { movetimeMs: number; depth?: number; multiPv?: number }): Evaluator {
  const multiPv = o.multiPv ?? 2;
  return {
    // Read live: a process engine learns its name and build only once it has started.
    get engine() { return { name: engine.name, version: engine.id || 'unknown' }; },
    settings: { movetimeMs: o.movetimeMs, multiPv, depth: o.depth },
    async evaluate(fen: string): Promise<PositionEval> {
      const turn = turnOf(fen);
      const r = await engine.search(fen, { movetimeMs: o.movetimeMs, depth: o.depth, multiPv, skill: 20 });
      const main = r.lines[0] ?? r.info;
      const second = r.lines[1];
      return {
        eval: whiteCp(main, turn) ?? 0,
        best: r.bestMove,
        pv: main?.pv?.length ? main.pv : [r.bestMove],
        mate: main?.mate,
        second: second ? whiteCp(second, turn) : null,
        depth: main?.depth,
      };
    },
  };
}
