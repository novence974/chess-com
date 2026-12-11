/**
 * @arab-chess/analysis: Track 2 of the architecture (Analysis Intelligence & Performance
 * Evaluation). Turns engine output into grades, explanations and reports. It never searches:
 * the engine is a separate system reached through `Evaluator` (doc 6: computation, analysis
 * and teaching stay separate).
 */
export * from './score.ts';
export * from './classify.ts';
export * from './tactics.ts';
export * from './explain.ts';
export * from './report.ts';
export * from './insights.ts';
export * from './findings.ts';
export { boardFromFen, attackersOf, attacksFrom, sqName, sqIndex, VALUE } from './board.ts';
export * from './evaluator.ts';
