/**
 * Piece silhouettes for the 2D sets, viewBox 0 0 100 100, all original geometry.
 * STAUNTON: the app's own Staunton outline (most sets dress it differently).
 * FLAT: the retro set's geometric pieces (head on a cone, I-beam rook, arrow bishop).
 * No imports: the pixel-sprite builder (tools/assets/build-pixel-pieces.mjs) reads this file too.
 */
export interface Shape { body: string[]; detail?: string[]; dots?: [number, number, number][]; eye?: [number, number] }
export type Kind = 'k' | 'q' | 'r' | 'b' | 'n' | 'p';

const BASE = 'M22 92 Q22 84 30 83 L70 83 Q78 84 78 92 Z';
const STEP = 'M30 83 Q30 77 36 76 L64 76 Q70 77 70 83 Z';

export const STAUNTON: Record<Kind, Shape> = {
  p: {
    body: [
      BASE, STEP,
      'M37 76 C38 66 42 58 44 51 L56 51 C58 58 62 66 63 76 Z',
      'M36 51 Q36 46 41 46 L59 46 Q64 46 64 51 Q64 53 61 53 L39 53 Q36 53 36 51 Z',
    ],
    dots: [[50, 33, 12.5]],
  },
  r: {
    body: [
      BASE, STEP,
      'M34 76 L36 43 L64 43 L66 76 Z',
      'M30 43 L70 43 L70 38 L30 38 Z',
      'M28 38 L28 17 L37 17 L37 24 L45.5 24 L45.5 17 L54.5 17 L54.5 24 L63 24 L63 17 L72 17 L72 38 Z',
    ],
    detail: ['M36 70 L64 70', 'M35 49 L65 49'],
  },
  b: {
    body: [
      BASE, STEP,
      'M38 76 C40 68 43 61 44 56 L56 56 C57 61 60 68 62 76 Z',
      'M35 56 Q35 51 40 51 L60 51 Q65 51 65 56 Q65 58 62 58 L38 58 Q35 58 35 56 Z',
      'M50 15 C41 22 34 31 35 39 C36 46 42 50 50 50 C58 50 64 46 65 39 C66 31 59 22 50 15 Z',
    ],
    detail: ['M53 26 L45 39'],
    dots: [[50, 12, 4.5]],
  },
  q: {
    body: [
      BASE, STEP,
      'M35 76 C38 66 40 60 40 55 L60 55 C60 60 62 66 65 76 Z',
      'M33 55 Q33 50 38 50 L62 50 Q67 50 67 55 Q67 57 64 57 L36 57 Q33 57 33 55 Z',
      'M36 50 L23 25 L37 39 L41 19 L50 37 L59 19 L63 39 L77 25 L64 50 Z',
    ],
    detail: ['M38 70 L62 70'],
    dots: [[23, 22, 4.6], [41, 16, 4.6], [59, 16, 4.6], [77, 22, 4.6]],
  },
  k: {
    body: [
      BASE, STEP,
      'M35 76 C38 66 40 60 40 55 L60 55 C60 60 62 66 65 76 Z',
      'M33 55 Q33 50 38 50 L62 50 Q67 50 67 55 Q67 57 64 57 L36 57 Q33 57 33 55 Z',
      'M37 50 C31 44 29 36 34 31 C39 26 46 29 50 35 C54 29 61 26 66 31 C71 36 69 44 63 50 Z',
      'M47 31 L47 22 L41 22 L41 16 L47 16 L47 9 L53 9 L53 16 L59 16 L59 22 L53 22 L53 31 Z',
    ],
    detail: ['M38 70 L62 70', 'M50 36 L50 49'],
  },
  n: {
    body: [
      BASE, STEP,
      'M33 76 C31 66 36 58 44 52 C38 52 31 55 25 59 C20 62 15 59 16 53 C17 47 25 39 33 31 C36 27 38 21 39 14 L45 21 C49 18 55 18 60 21 C73 28 78 46 74 62 C73 68 70 72 69 76 Z',
    ],
    detail: ['M46 22 C58 26 66 38 67 54', 'M19 55 L23 54'],
    eye: [36, 33],
  },
};

const FBASE = 'M26 90 L26 84 Q26 80 30 80 L70 80 Q74 80 74 84 L74 90 Z';

export const FLAT: Record<Kind, Shape> = {
  k: { body: [FBASE, 'M32 80 L50 32 L68 80 Z', 'M46 18 L54 18 L54 10 L46 10 Z M41 13 L59 13 L59 17 L41 17 Z'], dots: [[50, 30, 12]] },
  q: { body: [FBASE, 'M33 80 L50 34 L67 80 Z'], dots: [[50, 32, 11], [50, 15, 4.5]] },
  r: { body: [FBASE, 'M38 80 L38 36 L62 36 L62 80 Z', 'M29 38 L29 16 L38 16 L38 22 L46 22 L46 16 L54 16 L54 22 L62 22 L62 16 L71 16 L71 38 Z'] },
  b: { body: [FBASE, 'M42 80 L42 46 L58 46 L58 80 Z', 'M28 50 L50 12 L72 50 Z'] },
  n: { body: [FBASE, 'M34 80 L34 62 Q34 52 46 46 L28 50 L24 38 L44 20 L50 10 L56 20 Q72 30 72 52 L72 80 Z'], eye: [44, 30] },
  p: { body: [FBASE, 'M37 80 L50 46 L63 80 Z'], dots: [[50, 40, 11]] },
};
