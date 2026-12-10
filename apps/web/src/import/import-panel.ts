/**
 * «استورد مبارياتك» on the player page: the player's own games from Lichess or Chess.com come
 * into this device's archive and are analysed like games played here.
 */
import { allRecords, saveRecord } from '../profile/archive.ts';
import { fetchChessCom, fetchLichess, importErrorText, newOnly, SITE_AR, type Site } from './import-games.ts';

const LAST = 'arab-chess:import';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else e.setAttribute(k, v); }
  e.append(...kids);
  return e;
}

/** This device's player name (the one the game app uses), so imported games join that player's page. */
function myName(): string {
  try { return (JSON.parse(localStorage.getItem('arab-chess:nameMe') ?? 'null') as string | null) || 'أنا'; } catch { return 'أنا'; }
}

export function importPanel(onImported: (count: number) => void): HTMLElement {
  const last = (() => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}') as { site?: Site; user?: string; max?: string }; } catch { return {}; } })();
  const site = el('select', { 'aria-label': 'الموقع' },
    el('option', { value: 'lichess' }, 'Lichess'), el('option', { value: 'chesscom' }, 'Chess.com'));
  site.value = last.site ?? 'lichess';
  const user = el('input', { type: 'text', dir: 'ltr', autocomplete: 'username', placeholder: 'اسم المستخدم', 'aria-label': 'اسم المستخدم في الموقع' });
  user.value = last.user ?? (() => { try { return (JSON.parse(localStorage.getItem('arab-chess:lichess-user') ?? 'null') as { username?: string } | null)?.username ?? ''; } catch { return ''; } })();
  const max = el('select', { 'aria-label': 'عدد المباريات' }, ...['20', '50', '100'].map((n) => el('option', { value: n }, `آخر ${n} مباراة`)));
  max.value = last.max ?? '20';
  const go = el('button', { type: 'button', class: 'button primary' }, 'استورد');
  const note = el('p', { class: 'note', role: 'status' });
  const box = el('section', { class: 'card import-card', id: 'import' },
    el('h2', {}, 'استورد مبارياتك'),
    el('p', { class: 'note' }, 'مبارياتك على Lichess أو Chess.com تُحلَّل هنا مثل مبارياتك عندنا، فيعرف مدربك أخطاءك من تاريخك كله. نقرأ المباريات العامة فقط، ولا نحتاج كلمة مرورك.'),
    el('div', { class: 'import-row' }, site, user, max, go), note);

  go.onclick = async () => {
    const name = user.value.trim();
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(name)) { note.textContent = 'اكتب اسم المستخدم كما يظهر في الموقع.'; return; }
    localStorage.setItem(LAST, JSON.stringify({ site: site.value, user: name, max: max.value }));
    go.disabled = true;
    note.textContent = `نقرأ مبارياتك من ${SITE_AR[site.value as Site]}…`;
    try {
      let skipped = 0;
      const o = { max: Number(max.value), myName: myName(), onProgress: (n: number) => { note.textContent = `وجدنا ${n} مباراة…`; }, onSkip: () => { skipped++; } };
      const found = site.value === 'lichess' ? await fetchLichess(name, o) : await fetchChessCom(name, o);
      const fresh = newOnly(found, new Set((await allRecords()).map((r) => r.id)));
      // One game that cannot be saved does not stop the others.
      let saved = 0;
      for (const r of fresh) { try { await saveRecord(r); saved++; } catch { skipped++; } }
      note.textContent = (!found.length ? 'لم نجد مباريات شطرنج عادية لهذا الاسم.'
        : saved ? `استوردنا ${saved} مباراة جديدة، ويحلّلها محرك العرب الآن.`
        : fresh.length ? 'تعذّر حفظ المباريات على هذا الجهاز.' : 'كل هذه المباريات موجودة في سجلك من قبل.')
        + (skipped ? ` تخطّينا ${skipped} لم نستطع قراءتها.` : '');
      if (saved) onImported(saved);
    } catch (e) {
      note.textContent = importErrorText(e);
    } finally { go.disabled = false; }
  };
  return box;
}
