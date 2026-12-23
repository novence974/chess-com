/**
 * نصوص التطبيق في قواميس لكل لغة، والعربية هي المرجع، والإنجليزية كاملة بجانبها.
 * App copy lives in per-language dictionaries; Arabic is the reference language and
 * English is complete beside it. Switching sets <html lang/dir> (RTL for Arabic, LTR
 * for English), retranslates static and already-rendered dynamic text, and notifies
 * listeners so dynamic views re-render in the new language.
 * Static HTML uses data-i18n="key" (text), data-i18n-aria="key" (aria-label),
 * data-i18n-placeholder and data-i18n-title. Plain Arabic UI strings that match a
 * dictionary value exactly are also translated in place (and restored in Arabic),
 * which covers sheets and panels built as HTML or DOM without data attributes.
 * Deep Arabic coaching/opening content is intentionally Arabic-first and is not
 * machine-translated string by string.
 */
import { ar, type Dict } from './ar.ts';
import { en } from './en.ts';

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

// Exact Arabic UI string -> key, for in-place translation of rendered text.
const BY_ARABIC = new Map<string, Key>();
for (const [k, v] of Object.entries(ar)) if (!BY_ARABIC.has(v)) BY_ARABIC.set(v, k as Key);

/** Translate one exact UI string; unknown strings (names, notation, deep Arabic content) pass through. */
export function translateExact(text: string, language: string = lang): string {
  const trimmed = text.trim();
  const key = BY_ARABIC.get(trimmed);
  if (!key) return text;
  const dict = DICTS[language]?.dict ?? ar;
  return text.replace(trimmed, dict[key]);
}

const listeners = new Set<(language: string) => void>();
/** Register a dynamic view to re-render when the language changes. Returns an unsubscribe fn. */
export function onLanguageChange(fn: (language: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setLanguage(l: string): void {
  if (!DICTS[l]) return;
  lang = l;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = l;
    document.documentElement.dir = DICTS[l]!.dir;
    document.title = translateExact(document.title, l);
    applyStatic();
    watchDynamic();
  }
  for (const fn of [...listeners]) fn(l);
}

const originalText = new WeakMap<Text, string>();
const originalAttr = new WeakMap<Element, Map<string, string>>();
let applying = false;
let observer: MutationObserver | null = null;

function translateNode(node: Text): void {
  const raw = originalText.get(node) ?? node.data;
  const trimmed = raw.trim();
  if (!trimmed || !BY_ARABIC.has(trimmed)) return;
  originalText.set(node, raw);
  const next = lang === 'ar' ? raw : raw.replace(trimmed, translateExact(trimmed, lang));
  if (node.data !== next) node.data = next;
}

function translateAttrs(el: Element): void {
  for (const attr of ['aria-label', 'placeholder', 'title']) {
    const value = el.getAttribute(attr);
    if (!value) continue;
    let saved = originalAttr.get(el);
    const raw = saved?.get(attr) ?? value;
    if (!BY_ARABIC.has(raw.trim())) continue;
    if (!saved) { saved = new Map(); originalAttr.set(el, saved); }
    saved.set(attr, raw);
    const next = lang === 'ar' ? raw : translateExact(raw, lang);
    if (value !== next) el.setAttribute(attr, next);
  }
}

export function applyStatic(root: ParentNode = document): void {
  if (applying || typeof document === 'undefined') return;
  applying = true;
  // Never let our own writes retrigger the dynamic observer: rewriting identical
  // text still creates mutations, and an unguarded observer loops in microtasks
  // forever, starving rendering (both pages hung after their title loaded).
  observer?.disconnect();
  try {
    const setText = (el: HTMLElement, value: string) => { if (el.textContent !== value) el.textContent = value; };
    const setAttr = (el: HTMLElement, attr: string, value: string) => { if (el.getAttribute(attr) !== value) el.setAttribute(attr, value); };
    for (const el of root.querySelectorAll<HTMLElement>('[data-i18n]')) setText(el, t(el.dataset.i18n as Key));
    for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-aria]')) setAttr(el, 'aria-label', t(el.dataset.i18nAria as Key));
    for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-placeholder]')) setAttr(el, 'placeholder', t(el.dataset.i18nPlaceholder as Key));
    for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-title]')) setAttr(el, 'title', t(el.dataset.i18nTitle as Key));
    const scope: Node | null = root instanceof Document ? root.body : (root as Node);
    if (!scope) return;
    if (scope instanceof Element) translateAttrs(scope);
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        const parent = node instanceof Text ? node.parentElement : (node as Element);
        if (parent?.closest('script, style, textarea, [data-i18n], .movelist')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (node instanceof Text) translateNode(node);
      else if (node instanceof Element) translateAttrs(node);
    }
  } finally {
    applying = false;
    if (observer && document.body) observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
}

/** Translate panels rendered after the language was chosen (sheets, lists, toasts). */
function watchDynamic(): void {
  if (observer || typeof MutationObserver === 'undefined' || !document.body) return;
  let queued = false;
  observer = new MutationObserver(() => {
    if (applying || queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; applyStatic(); });
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

/** Eastern-Arabic-friendly number formatting stays Western digits for chess notation clarity. */
export const fmtInt = (n: number) => n.toLocaleString('en-US');
