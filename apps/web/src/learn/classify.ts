/**
 * ECO opening book classification, split from the openings hub so the game screen can
 * load it lazily (idle time) instead of pulling the hub and the 660KB book into the
 * first download. The book itself (data/openings.json, lichess-org/chess-openings, CC0)
 * is fetched only when classify/bookDepth is first called.
 */
import { ChessGame, START_FEN } from '@arab-chess/chess-core';

// ------------------------------------------------------------ ECO book

type BookRow = [eco: string, name: string, uci: string, epd: string];
interface Book { byEpd: Map<string, BookRow>; rows: BookRow[] }
let book: Book | null = null;
let bookLoading: Promise<Book | null> | null = null;

export function loadBook(): Promise<Book | null> {
  if (book) return Promise.resolve(book);
  bookLoading ??= fetch(new URL('data/openings.json', document.baseURI)).then((r) => r.json() as Promise<BookRow[]>).then((rows) => {
    const byEpd = new Map<string, BookRow>();
    for (const r of rows) byEpd.set(r[3], r);
    const b: Book = { byEpd, rows };
    book = b;
    return b;
  }).catch(() => { bookLoading = null; return null; });
  return bookLoading;
}

export const epdOf = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** Arabic names for the main families; the rest keep the international name. */
const FAMILY_AR: Record<string, string> = {
  'Italian Game': 'الافتتاح الإيطالي', 'Sicilian Defense': 'الدفاع الصقلي', 'Ruy Lopez': 'روي لوبيز', "Queen's Gambit Declined": 'مناورة الوزير المرفوضة',
  "Queen's Gambit Accepted": 'مناورة الوزير المقبولة', "Queen's Gambit": 'مناورة الوزير', 'French Defense': 'الدفاع الفرنسي', 'Caro-Kann Defense': 'دفاع كارو-كان',
  "King's Indian Defense": 'الدفاع الهندي الملكي', 'Scandinavian Defense': 'الدفاع الإسكندنافي', 'English Opening': 'الافتتاح الإنجليزي',
  'London System': 'نظام لندن', 'Nimzo-Indian Defense': 'الدفاع الهندي نيمزو', 'Petrov\'s Defense': 'الدفاع الروسي', 'Russian Game': 'الدفاع الروسي', 'Slav Defense': 'الدفاع السلافي',
  'Semi-Slav Defense': 'الدفاع شبه السلافي', "King's Gambit": 'مناورة الملك', 'Scotch Game': 'الافتتاح الاسكتلندي', 'Four Knights Game': 'افتتاح الأحصنة الأربعة',
  'Two Knights Defense': 'دفاع الحصانين', 'Pirc Defense': 'دفاع بيرتس', 'Modern Defense': 'الدفاع الحديث', 'Alekhine Defense': 'دفاع أليخين',
  'Dutch Defense': 'الدفاع الهولندي', 'Grünfeld Defense': 'دفاع غرونفيلد', "Queen's Indian Defense": 'الدفاع الهندي للوزير', 'Catalan Opening': 'الافتتاح الكتالوني',
  'Benoni Defense': 'دفاع بينوني', 'Vienna Game': 'الافتتاح الفييني', "Philidor Defense": 'دفاع فيليدور', 'Bishop\'s Opening': 'افتتاح الفيل',
  'Réti Opening': 'افتتاح ريتي', "King's Pawn Game": 'افتتاح بيدق الملك', "Queen's Pawn Game": 'افتتاح بيدق الوزير', 'Indian Defense': 'الدفاع الهندي',
  'Evans Gambit': 'مناورة إيفانز', 'Bird Opening': 'افتتاح بيرد', 'Nimzo-Larsen Attack': 'هجوم نيمزو-لارسن', 'Trompowsky Attack': 'هجوم ترومبوفسكي',
  'Center Game': 'افتتاح المركز', 'Danish Gambit': 'المناورة الدنماركية', 'Budapest Defense': 'دفاع بودابست', 'Benko Gambit': 'مناورة بنكو',
};

export function arabicOpeningName(name: string): string {
  const [fam, rest] = name.split(': ');
  const ar = FAMILY_AR[fam!];
  return ar ? (rest ? `${ar}: ${rest}` : ar) : name;
}

/** Name of the deepest book position reached by a game. */
export async function classify(startFen: string, moves: string[]): Promise<{ eco: string; name: string } | null> {
  if (startFen !== START_FEN) return null;
  const b = await loadBook();
  if (!b) return null;
  const g = new ChessGame();
  let found: BookRow | undefined;
  for (const m of moves.slice(0, 40)) {
    if (!g.moveUci(m)) break;
    found = b.byEpd.get(epdOf(g.fen)) ?? found;
  }
  return found ? { eco: found[0], name: arabicOpeningName(found[1]) } : null;
}

/** How many plies from the start stay inside the opening book (known theory). */
export async function bookDepth(startFen: string, moves: string[]): Promise<number> {
  if (startFen !== START_FEN) return 0;
  const b = await loadBook();
  if (!b) return 0;
  const g = new ChessGame();
  let depth = 0;
  for (let i = 0; i < Math.min(moves.length, 40); i++) {
    if (!g.moveUci(moves[i]!)) break;
    if (b.byEpd.has(epdOf(g.fen))) depth = i + 1;
    else if (i - depth >= 2) break;
  }
  return depth;
}

