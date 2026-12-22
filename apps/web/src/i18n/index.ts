/**
 * نصوص التطبيق في قواميس لكل لغة، والعربية هي المرجع، والإنجليزية كاملة بجانبها.
 * App copy lives in per-language dictionaries; Arabic is the reference language and
 * English is complete beside it. Switching sets <html lang/dir> (RTL for Arabic, LTR
 * for English).
 * Static HTML uses data-i18n="key" (text) and data-i18n-aria="key" (aria-label).
 */
import { ar, type Dict } from './ar';
import { en } from './en';

const DICTS: Record<string, { dir: 'rtl' | 'ltr'; dict: Dict }> = {
  ar: { dir: 'rtl', dict: ar },
  en: { dir: 'ltr', dict: en },
};
let lang = 'ar';

export type Key = keyof Dict;

/** Translate a key, filling {name} placeholders. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  const s = (DICTS[lang]?.dict[key] ?? ar[key] ?? key) as string;
  return vars ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? '')) : s;
}

export function getLanguage(): string {
  return lang;
}

export function setLanguage(l: string): void {
  if (!DICTS[l]) return;
  lang = l;
  document.documentElement.lang = l;
  document.documentElement.dir = DICTS[l]!.dir;
  applyStatic();
}

export function applyStatic(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = t(el.dataset.i18n as Key);
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria as Key));
}

/** Eastern-Arabic-friendly number formatting stays Western digits for chess notation clarity. */
export const fmtInt = (n: number) => n.toLocaleString('en-US');
