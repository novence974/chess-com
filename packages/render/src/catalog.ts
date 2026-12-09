/**
 * Pure catalogue data with no Babylon imports, so the 2D app can show names, sounds and
 * clock text without loading the 3D engine.
 */
export type VenueId = 'study' | 'majlis' | 'hall' | 'club';
export type Ambience = 'study' | 'majlis' | 'hall' | 'club';

export interface VenueInfo {
  id: VenueId;
  name: string;
  description: string;
  /** Reverb tail in seconds and wetness, for the synthesized room acoustics. */
  reverb: { seconds: number; wet: number; damp: number };
  ambience: Ambience;
  swatch: [string, string, string];
}

export const VENUES: readonly VenueInfo[] = [
  { id: 'study', name: 'مكتب البيت', description: 'مساء هادئ تحت ضوء مصباح المكتب، وكوب شاي بجانب الرقعة',
    reverb: { seconds: 0.5, wet: 0.12, damp: 3200 }, ambience: 'study', swatch: ['#3a2416', '#d9a55a', '#2b3a33'] },
  { id: 'majlis', name: 'مجلس القصر', description: 'أقواس ونقوش هندسية وفوانيس نحاسية، ودلة قهوة على الطاولة',
    reverb: { seconds: 1.4, wet: 0.2, damp: 4200 }, ambience: 'majlis', swatch: ['#6e1e1a', '#c9a24a', '#1d2a4a'] },
  { id: 'hall', name: 'قاعة البطولة', description: 'صمت البطولات: بقعة ضوء واحدة فوق الطاولة، ولوحة عرض للجمهور',
    reverb: { seconds: 2.4, wet: 0.24, damp: 5200 }, ambience: 'hall', swatch: ['#0c1018', '#e8e4da', '#24324a'] },
  { id: 'club', name: 'نادي المكتبة', description: 'غروب ممطر خلف النافذة، ورفوف كتب ومصباح أخضر عتيق',
    reverb: { seconds: 0.8, wet: 0.14, damp: 2600 }, ambience: 'club', swatch: ['#2a1b12', '#3f6b4a', '#c98a3a'] },
];

export function venueById(id: string): VenueInfo { return VENUES.find((v) => v.id === id) ?? VENUES[0]!; }


export function formatClock(ms: number | null): string {
  if (ms == null) return '–:––';
  const t = Math.max(0, ms);
  if (t < 20000) return (Math.floor(t / 100) / 10).toFixed(1);
  const s = Math.ceil(t / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
}
