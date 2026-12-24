/**
 * «استورد مبارياتك» on the player page: the player's own games from Lichess or Chess.com come
 * into this device's archive and are analysed like games played here.
 */
import { allRecords, saveRecord } from '../profile/archive.ts';
import { activePersonName } from '../profile/profiles.ts';
import { fetchChessCom, fetchLichess, importErrorText, newOnly, SITE_AR, type Site } from './import-games.ts';
import { t } from '../i18n/index.ts';
import { SESSION_KEYS, migrateValue } from '../token-storage.ts';

const LAST = 'arab-chess:import';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else e.setAttribute(k, v); }
  e.append(...kids);
  return e;
}

/** This device's player name (the one the game app uses), so imported games join that player's page. */
function myName(): string {
  let saved = 'أنا';
  try { saved = (JSON.parse(localStorage.getItem('arab-chess:nameMe') ?? 'null') as string | null) || 'أنا'; } catch { /* keep default */ }
  // The active person wins: imported games join their record, never somebody else's.
  return activePersonName(saved);
}

/** `guard` returns an error message when importing must not write now (e.g. the active record is PIN-locked). */
export function importPanel(onImported: (count: number) => void, guard?: () => string | null): HTMLElement {
  const last = (() => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}') as { site?: Site; user?: string; max?: string }; } catch { return {}; } })();
  const site = el('select', { 'aria-label': t('importPanel.site') },
    el('option', { value: 'lichess' }, 'Lichess'), el('option', { value: 'chesscom' }, 'Chess.com'));
  site.value = last.site ?? 'lichess';
  const user = el('input', { type: 'text', dir: 'ltr', autocomplete: 'username', placeholder: t('importPanel.username'), 'aria-label': t('importPanel.usernameSite') });
  user.value = last.user ?? (() => { try { return (JSON.parse(migrateValue(SESSION_KEYS.lichessUser) ?? 'null') as { username?: string } | null)?.username ?? ''; } catch { return ''; } })();
  const max = el('select', { 'aria-label': t('importPanel.count') }, ...['20', '50', '100'].map((n) => el('option', { value: n }, t('importPanel.lastN', { n }))));
  max.value = last.max ?? '20';
  const go = el('button', { type: 'button', class: 'button primary' }, t('importPanel.go'));
  const note = el('p', { class: 'note', role: 'status' });
  const box = el('section', { class: 'card import-card', id: 'import' },
    el('h2', {}, t('importPanel.title')),
    el('p', { class: 'note' }, t('importPanel.note')),
    el('div', { class: 'import-row' }, site, user, max, go), note);

  go.onclick = async () => {
    const blocked = guard?.();
    if (blocked) { note.textContent = blocked; return; }
    const name = user.value.trim();
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(name)) { note.textContent = t('importPanel.badName'); return; }
    localStorage.setItem(LAST, JSON.stringify({ site: site.value, user: name, max: max.value }));
    go.disabled = true;
    note.textContent = t('importPanel.reading', { site: SITE_AR[site.value as Site] });
    try {
      let skipped = 0;
      const o = { max: Number(max.value), myName: myName(), onProgress: (n: number) => { note.textContent = t('importPanel.found', { n }); }, onSkip: () => { skipped++; } };
      const found = site.value === 'lichess' ? await fetchLichess(name, o) : await fetchChessCom(name, o);
      const fresh = newOnly(found, new Set((await allRecords()).map((r) => r.id)));
      // One game that cannot be saved does not stop the others.
      let saved = 0;
      for (const r of fresh) { try { await saveRecord(r); saved++; } catch { skipped++; } }
      note.textContent = (!found.length ? t('importPanel.none')
        : saved ? t('importPanel.saved', { n: saved })
        : fresh.length ? t('importPanel.saveFail') : t('importPanel.allKnown'))
        + (skipped ? t('importPanel.skipped', { n: skipped }) : '');
      if (saved) onImported(saved);
    } catch (e) {
      note.textContent = importErrorText(e);
    } finally { go.disabled = false; }
  };
  return box;
}
