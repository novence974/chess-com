/**
 * Settings picker for the 2D board themes: one tile per theme with a live preview (its board
 * art and two of its pieces), as an accessible radio group (arrow keys move the choice).
 */
import { pieceUrl } from './pieces2d.ts';
import { boardArtUrl, theme2dById, THEMES_2D } from './themes2d.ts';

export function buildThemePicker(el: HTMLElement, current: string, onPick: (id: string) => void): void {
  let selected = theme2dById(current).id;
  const tiles = THEMES_2D.map((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-tile';
    b.setAttribute('role', 'radio');
    b.dataset.theme = t.id;
    const prev = document.createElement('span');
    prev.className = 'theme-prev';
    const art = boardArtUrl(t);
    if (art) prev.style.setProperty('--tp-bg', art);
    else {
      prev.classList.add('flat');
      prev.style.setProperty('--tp-light', t.light); prev.style.setProperty('--tp-dark', t.dark); prev.style.setProperty('--tp-frame', t.frame);
    }
    for (const code of ['wk', 'bn'] as const) {
      const img = document.createElement('img');
      img.src = pieceUrl(code, t.pieces); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
      prev.append(img);
    }
    const name = document.createElement('span');
    name.textContent = t.name;
    b.append(prev, name);
    b.onclick = () => pick(t.id, false);
    return b;
  });
  const sync = () => tiles.forEach((b) => {
    const on = b.dataset.theme === selected;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  const pick = (id: string, focus: boolean) => {
    selected = id; sync(); onPick(id);
    if (focus) tiles.find((b) => b.dataset.theme === id)?.focus();
  };
  el.onkeydown = (e) => {
    const i = THEMES_2D.findIndex((t) => t.id === selected);
    // The page is right-to-left: the right arrow goes back.
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    pick(THEMES_2D[(i + step + THEMES_2D.length) % THEMES_2D.length]!.id, true);
  };
  el.replaceChildren(...tiles);
  sync();
}
