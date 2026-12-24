/**
 * Player page (player.html): a separate page for every player on this device.
 *  - ?            all players
 *  - ?p=KEY       one player: totals, accuracy trend, weaknesses, games
 *  - ?p=KEY&g=ID  one game: every value of the game, every move graded, and for each mistake
 *                 the explanation, the correction, and a picture of each.
 * Games still waiting for their review are analysed here with محرك العرب.
 */
import type { Color } from '@arab-chess/chess-core';
import { createArabEngine, type ChessEngine } from '@arab-chess/engine';
import { GRADE_BADGE, GRADES, MOTIF_AR, SKILL_AR, SKILL_OF, summarise, timeInsights, type Skill } from '@arab-chess/analysis';
import { buildProfile, dueCards, memoryStats, progressNotes, THEME_AR, trainingPlan } from '@arab-chess/coach';
import { syncCards } from '../coach/memory-store';
import { allProfiles, allReports, allRecords, getReport, getRecord, groupPlayers, playerKey, saveProfile, saveRecord, saveReport, sideOf, deleteRecord, type GameRecord, type MistakeKind, type MoveReview, type PlayerEntry, type Quality } from './archive';
import { activePersonKey, isLocked, migrateProfiles, newProfile, reviewablePending, validPin, verifyPin, withPin, withoutPin, type LocalProfile } from './profiles';
import { SupabaseAuth, authErrorText } from '../account/auth';
import { syncWithSupabase } from '../account/supabase-sync';
import { reviewGame, fmtEval, isMistake, KIND_AR, PHASE_AR, QUALITY_AR } from './review';
import { correctionImage, mistakeImage, moveLabel } from './images';
import { canvasToPngUrl } from './diagram';
import { figurine } from '../learn/ctx';
import { ChessGame } from '@arab-chess/chess-core';
import { pieceUrl, type PieceCode } from '../board/pieces2d';
import { replaySteps, opponentKind, replayDurationMs, plyAtMs, seekMs, squareCentre } from './replay';
import { importPanel } from '../import/import-panel.ts';
import { applyStatic, getLanguage, setLanguage, t } from '../i18n';
import { migrateSessionTokens } from '../token-storage.ts';

// Same token migration as the play page, in case this page is visited first.
migrateSessionTokens();

// Player page follows the site language (Arabic first, English beside it, RTL/LTR).
try { setLanguage(JSON.parse(localStorage.getItem('arab-chess:language') ?? '"ar"')); } catch { setLanguage('ar'); }
applyStatic();
document.title = `${t('player.mistakesTitle')} · ${getLanguage() === 'en' ? 'Arab Chess' : 'شطرنج العرب'}`;
const L = (ar: string, en: string) => (getLanguage() === 'en' ? en : ar);

const root = document.getElementById('app')!;

// Offline/install from a direct landing on this page too, not only via the play page.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => { void navigator.serviceWorker.register('./sw.js').catch(() => undefined); });
}
const params = new URLSearchParams(location.search);

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else e.setAttribute(k, v); }
  for (const k of kids) if (k != null && k !== false) e.append(k);
  return e;
}
const link = (href: string, text: string, cls = '') => h('a', { href, class: cls }, text);
const url = (q: Record<string, string>) => `player?${new URLSearchParams(q).toString()}`;
const fmtDate = (t: number) => new Date(t).toLocaleString(getLanguage() === 'en' ? 'en' : 'ar', { dateStyle: 'medium', timeStyle: 'short' });
const fmtDur = (ms: number) => { const m = Math.round(ms / 60000); return m < 1 ? 'أقل من دقيقة' : m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتان' : m <= 10 ? `${m} دقائق` : `${m} دقيقة`; };
const pct = (v: number | null | undefined) => (v == null ? '–' : `${v.toFixed(1)}%`);
const QB: Record<Quality, string> = GRADE_BADGE;
const zeroCounts = (): Record<Quality, number> => Object.fromEntries(GRADES.map((q) => [q, 0])) as Record<Quality, number>;

function outcome(r: GameRecord, side: Color): 'win' | 'loss' | 'draw' {
  return r.result.winner == null ? 'draw' : r.result.winner === side ? 'win' : 'loss';
}
const OUT_AR = { win: L('فوز', 'Win'), loss: L('خسارة', 'Loss'), draw: L('تعادل', 'Draw') } as const;
const SIDE_AR: Record<Color, string> = { w: L('الأبيض', 'White'), b: L('الأسود', 'Black') };

// ------------------------------------------------------------------ background reviews

let engine: ChessEngine | null = null;
const status = h('div', { class: 'review-status', hidden: '' });

let reviewing = false;
let reviewStop = false;
async function reviewPending(records: GameRecord[], rerender: () => void): Promise<void> {
  if (reviewing) return;
  reviewing = true;
  reviewStop = false;
  try { await reviewAll(records, rerender); } finally { reviewing = false; }
}
async function reviewAll(records: GameRecord[], rerender: () => void): Promise<void> {
  // Locked people's pending games are not reviewed (or written) until they unlock.
  const pending = reviewablePending(records, profiles, unlocked);
  if (!pending.length) return;
  const label = h('span', { role: 'status' });
  const stopBtn = h('button', { type: 'button' }, t('an.stop'));
  stopBtn.onclick = () => { reviewStop = true; stopBtn.disabled = true; };
  status.replaceChildren(label, stopBtn);
  status.hidden = false;
  try {
    if (!engine) { engine = createArabEngine(document.baseURI); await engine.init(); }
    for (const [i, r] of pending.entries()) {
      if (reviewStop) break;
      const fresh = await getRecord(r.id);
      if (!fresh || fresh.status !== 'pending') continue;
      try {
        await reviewGame(fresh, engine, {
          movetimeMs: matchMedia('(max-width: 700px)').matches ? 200 : 320,
          shouldStop: () => reviewStop,
          onProgress: (d, t) => { label.textContent = `محرك العرب يحلّل المباراة ${i + 1} من ${pending.length}… ${Math.round((d / t) * 100)}%`; },
        });
      } catch (err) {
        if ((err as Error).message === 'stopped') break; // stays pending; nothing half-written
        throw err;
      }
      await saveRecord(fresh);
      Object.assign(r, fresh);
      rerender();
    }
    if (reviewStop) { status.replaceChildren(h('span', { role: 'status' }, t('an.stopped'))); }
    else status.hidden = true;
  } catch (err) {
    status.replaceChildren(h('span', { role: 'status' }, `تعذّر التحليل: ${(err as Error).message}`));
  }
}

// ------------------------------------------------------------------ views

function header(title: string, back?: { href: string; text: string }): HTMLElement {
  return h('header', { class: 'top' },
    h('a', { href: './', class: 'brand' }, h('span', { class: 'mark' }, '♞'), L('شطرنج العرب', 'Arab Chess')),
    h('h1', {}, title),
    back ? link(back.href, back.text, 'back') : link('./', t('player.backToPlay'), 'back'),
  );
}

function tile(label: string, value: string, note = ''): HTMLElement {
  return h('div', { class: 'tile' }, h('b', {}, value), h('span', {}, label), note ? h('small', {}, note) : null);
}

/** Set by main(): reload the archive, re-render and analyse what was imported. */
let afterImport: (count: number) => void = () => undefined;
let rerender: () => void = () => undefined;

/** Local people on this device; a PIN-locked record stays shut until unlocked this session. */
let profiles: LocalProfile[] = [];
const unlocked = new Set<string>(JSON.parse(sessionStorage.getItem('arab-chess:unlocked') ?? '[]') as string[]);
const profileOf = (key: string) => profiles.find((p) => p.key === key);
function unlock(key: string): void {
  unlocked.add(key);
  sessionStorage.setItem('arab-chess:unlocked', JSON.stringify([...unlocked]));
  localStorage.setItem('arab-chess:active-person', key);
}
function lock(key: string): void {
  unlocked.delete(key);
  sessionStorage.setItem('arab-chess:unlocked', JSON.stringify([...unlocked]));
}

function peopleBar(currentKey?: string): HTMLElement {
  const bar = h('section', { class: 'card people' }, h('h2', {}, t('player.people')));
  const row = h('div', { class: 'import-row' });
  for (const p of profiles) {
    const locked = isLocked(p, unlocked);
    const b = h('button', { type: 'button', class: p.key === currentKey ? 'primary' : '' },
      `${locked ? '🔒 ' : ''}${p.name}`);
    b.onclick = () => { localStorage.setItem('arab-chess:active-person', p.key); location.href = url({ p: p.key }); };
    row.append(b);
  }
  const name = h('input', { type: 'text', placeholder: t('player.personName'), maxlength: '40' });
  const add = h('button', { type: 'button' }, t('player.addPerson'));
  add.onclick = async () => {
    const p = newProfile(name.value);
    if (!p || profileOf(p.key)) { name.focus(); return; }
    await saveProfile(p); profiles = [...profiles, p];
    localStorage.setItem('arab-chess:active-person', p.key);
    location.href = url({ p: p.key });
  };
  row.append(name, add);
  bar.append(row, h('p', { class: 'note' }, t('player.pinNote')));
  return bar;
}

function pinControls(p: LocalProfile): HTMLElement {
  const box = h('section', { class: 'card people' }, h('h2', {}, t('player.locked')));
  const msg = h('p', { class: 'note' });
  if (!p.pinHash) {
    const pin = h('input', { type: 'password', inputmode: 'numeric', placeholder: t('player.pin'), maxlength: '8' });
    const set = h('button', { type: 'button' }, t('player.setPin'));
    set.onclick = async () => {
      if (!validPin(pin.value)) { msg.textContent = t('player.pinBad'); return; }
      const updated = await withPin(p, pin.value.trim());
      await saveProfile(updated);
      profiles = profiles.map((x) => (x.key === p.key ? updated : x));
      unlock(p.key); rerender();
    };
    box.append(h('div', { class: 'import-row' }, pin, set), msg);
  } else {
    const lockBtn = h('button', { type: 'button' }, t('player.lockNow'));
    lockBtn.onclick = () => { lock(p.key); rerender(); };
    const remove = h('button', { type: 'button' }, t('player.removePin'));
    remove.onclick = async () => {
      const updated = withoutPin(p);
      await saveProfile(updated);
      profiles = profiles.map((x) => (x.key === p.key ? updated : x));
      rerender();
    };
    box.append(h('div', { class: 'import-row' }, lockBtn, remove));
  }
  return box;
}

function lockScreen(p: LocalProfile): void {
  root.replaceChildren(header(L(`صفحة ${p.name}`, `${p.name}'s page`), { href: 'player', text: t('player.allPlayers') }), peopleBar(p.key));
  const pin = h('input', { type: 'password', inputmode: 'numeric', placeholder: t('player.pin'), maxlength: '8' });
  const msg = h('p', { class: 'note' });
  const open = h('button', { type: 'button', class: 'primary' }, t('player.unlock'));
  open.onclick = async () => {
    if (await verifyPin(p, pin.value.trim())) { unlock(p.key); rerender(); }
    else msg.textContent = t('player.pinWrong');
  };
  pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') open.click(); });
  root.append(h('section', { class: 'empty' },
    h('p', {}, `🔒 ${t('player.locked')}`),
    h('div', { class: 'import-row' }, pin, open), msg));
  pin.focus();
}

/** Optional server account: shown only when the build knows the Supabase project. */
function accountPanel(personKey: string): HTMLElement {
  const box = h('section', { class: 'card people' }, h('h2', {}, t('player.account')));
  const supaUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!supaUrl || !anon) { box.append(h('p', { class: 'note' }, t('player.accountOff'))); return box; }
  const auth = new SupabaseAuth(supaUrl, anon);
  const msg = h('p', { class: 'note' });
  const render = () => {
    box.replaceChildren(h('h2', {}, t('player.account')), h('p', { class: 'note' }, t('player.accountNote')));
    if (!auth.session) {
      const email = h('input', { type: 'email', placeholder: t('player.email') });
      const send = h('button', { type: 'button' }, t('player.sendCode'));
      const code = h('input', { type: 'text', inputmode: 'numeric', placeholder: t('player.code') });
      const signIn = h('button', { type: 'button', class: 'primary' }, t('player.signIn'));
      send.onclick = async () => {
        try { await auth.sendCode(email.value); msg.textContent = L('أرسلنا رمز الدخول إلى بريدك.', 'Sign-in code sent to your email.'); }
        catch (e) { msg.textContent = authErrorText(e); }
      };
      signIn.onclick = async () => {
        try { await auth.verifyCode(email.value, code.value); render(); }
        catch (e) { msg.textContent = authErrorText(e); }
      };
      box.append(h('div', { class: 'import-row' }, email, send), h('div', { class: 'import-row' }, code, signIn), msg);
    } else {
      const sync = h('button', { type: 'button', class: 'primary' }, t('player.sync'));
      const out = h('button', { type: 'button' }, t('player.signOut'));
      sync.onclick = async () => {
        msg.textContent = L('نزامن…', 'Syncing…');
        try {
          const r = await syncWithSupabase({
            url: supaUrl, anonKey: anon, token: () => auth.accessToken(),
            allRecords, allReports, saveRecord, saveReport,
          }, personKey);
          msg.textContent = L(`تمت المزامنة: رُفعت ${r.uploaded} ونُزّلت ${r.downloaded}.`, `Synced: ${r.uploaded} up, ${r.downloaded} down.`);
          if (r.downloaded) rerender();
        } catch { msg.textContent = L('تعذّرت المزامنة الآن.', 'Sync failed for now.'); }
      };
      out.onclick = async () => { await auth.signOut(); render(); };
      box.append(h('p', {}, auth.session.user.email ?? ''), h('div', { class: 'import-row' }, sync, out), msg);
    }
  };
  render();
  return box;
}

function playersView(players: PlayerEntry[]): void {
  root.replaceChildren(header(t('player.mistakesTitle')), h('p', { class: 'note local-only' }, t('player.localOnly')), peopleBar(), h('p', {}, link('player?view=games', `▶ ${t('nav.gamesReview')}`, 'button primary')), status, importPanel((n) => afterImport(n), () => {
    const key = activePersonKey();
    const prof = key ? profileOf(key) : undefined;
    return prof && isLocked(prof, unlocked) ? t('importPanel.locked') : null;
  }));
  if (!players.length) {
    root.append(h('section', { class: 'empty' },
      h('p', {}, t('player.empty')),
      link('./', t('player.playNow'), 'button primary')));
    return;
  }
  // Ledger leaderboard (approved design 05): device records only, locked people excluded.
  const board = h('section', { class: 'ledger-leaderboard' }, h('h2', {}, L('اللاعبون على هذا الجهاز', 'Players on this device')));
  const table = h('table', { class: 'games' }, h('thead', {}, h('tr', {},
    ...[L('الترتيب', 'Rank'), L('اللاعب', 'Player'), L('المباريات', 'Games'), L('فوز / تعادل / خسارة', 'W / D / L'), L('الدقة', 'Accuracy')].map((x) => h('th', {}, x)))));
  const tb = h('tbody');
  players.filter((p) => { const pr = profileOf(p.key); return !(pr && isLocked(pr, unlocked)); }).forEach((p, i) => {
    const w = p.games.filter((g) => outcome(g, sideOf(g, p.key)!) === 'win').length;
    const d = p.games.filter((g) => outcome(g, sideOf(g, p.key)!) === 'draw').length;
    const accs = p.games.map((g) => g.review?.sides[sideOf(g, p.key)!].accuracy).filter((x): x is number => x != null);
    const avg = accs.length ? accs.reduce((a, b) => a + b, 0) / accs.length : null;
    tb.append(h('tr', {}, h('td', {}, String(i + 1).padStart(2, '0')), h('td', {}, link(url({ p: p.key }), p.name)),
      h('td', {}, String(p.games.length)), h('td', {}, `${w} / ${d} / ${p.games.length - w - d}`), h('td', {}, pct(avg))));
  });
  table.append(tb); board.append(table); root.append(board);
  const list = h('section', { class: 'players' });
  for (const p of players) {
    const prof = profileOf(p.key);
    if (prof && isLocked(prof, unlocked)) {
      // A locked record shows its name only: no statistics for anyone else to read.
      list.append(h('a', { class: 'player-card', href: url({ p: p.key }) },
        h('b', {}, `🔒 ${p.name}`), h('span', {}, t('player.locked'))));
      continue;
    }
    const w = p.games.filter((g) => outcome(g, sideOf(g, p.key)!) === 'win').length;
    const d = p.games.filter((g) => outcome(g, sideOf(g, p.key)!) === 'draw').length;
    const accs = p.games.map((g) => g.review?.sides[sideOf(g, p.key)!].accuracy).filter((x): x is number => x != null);
    const avg = accs.length ? accs.reduce((a, b) => a + b, 0) / accs.length : null;
    list.append(h('a', { class: 'player-card', href: url({ p: p.key }) },
      h('b', {}, p.name),
      h('span', {}, `${p.games.length} مباراة · ${w} فوز · ${d} تعادل · ${p.games.length - w - d} خسارة`),
      h('span', {}, `متوسط الدقة ${pct(avg)}`),
      h('small', {}, `آخر مباراة: ${fmtDate(p.games[0]!.endedAt)}`)));
  }
  root.append(list);
}

function sparkline(values: number[]): SVGElement {
  const W = 320, H = 70;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'spark');
  if (values.length < 2) return svg;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * (W - 8) + 4},${H - 4 - (v / 100) * (H - 8)}`).join(' ');
  svg.innerHTML = `<polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/>`;
  return svg;
}

const ADVICE: Record<MistakeKind, string> = {
  'hung-piece': 'قبل كل نقلة اسأل: هل القطعة اللي حركتها، أو اللي كانت تحميها، صارت بلا حماية؟ عدّ المهاجمين والمدافعين على كل قطعة.',
  'missed-capture': 'ابحث كل نقلة عن قطع الخصم غير المحمية: الكش، الأسر، والتهديد بالترتيب.',
  'missed-mate': 'إذا كان ملك الخصم مكشوفاً، جرّب كل الكشات أولاً. حل ألغاز «كش مات في 2 و3» يقوّي هذا.',
  'allowed-mate': 'انتبه للصف الأخير وللمربعات حول ملكك. خلّ للملك مربع هروب (مثل h3 أو g3).',
  'bad-trade': 'قبل الأسر احسب التبادل حتى النهاية: من ياخذ آخر قطعة على المربع؟',
  'king-safety': 'بيّت مبكراً وخلّ الملك بعيداً عن الوسط حتى تتبادل القطع الكبيرة.',
  'missed-tactic': 'كل نقلة ابحث عن الشوكة والتثبيت والهجوم المكشوف. ألغاز هذه الفئات في مركز التعلّم تبني هذه العين.',
  'allowed-tactic': 'قبل أن تنقل، انظر بعين خصمك: هل يستطيع أن يهاجم قطعتين معاً أو يثبّت قطعة أمام ملكك؟',
  positional: 'ركّز على تطوير القطع، السيطرة على الوسط، وعدم إضعاف بيادقك بدون سبب.',
  'ignored-threat': 'بعد كل نقلة لخصمك اسأل أولاً: ماذا يهدد الآن؟ أي قطعة صارت مهاجَمة؟ عالج التهديد ثم فكّر في خطتك.',
  'missed-opportunity': 'عندما يخطئ خصمك فلا تكمل خطتك كأن شيئاً لم يحدث: ابحث عن العقاب أولاً، الأخذ والكش والتهديد.',
};

function playerView(p: PlayerEntry): void {
  const prof = profileOf(p.key);
  root.replaceChildren(header(L(`صفحة ${p.name}`, `${p.name}'s page`), { href: 'player', text: t('player.allPlayers') }),
    peopleBar(p.key), h('p', {}, link(url({ p: p.key, view: 'games' }), `▶ ${t('nav.gamesReview')}`, 'button primary')), ...(prof ? [pinControls(prof), accountPanel(p.key)] : []), status);
  const games = p.games;
  const sides = games.map((g) => sideOf(g, p.key)!);
  const outs = games.map((g, i) => outcome(g, sides[i]!));
  const reviewed = games.filter((g) => g.review);
  const accs = reviewed.map((g) => g.review!.sides[sideOf(g, p.key)!].accuracy).filter((x): x is number => x != null);
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const counts = zeroCounts();
  const kinds = new Map<MistakeKind, number>();
  const phases = { opening: 0, middlegame: 0, endgame: 0 };
  const acpls: number[] = [];
  for (const g of reviewed) {
    const s = sideOf(g, p.key)!;
    const sum = g.review!.sides[s];
    for (const q of GRADES) counts[q] += sum.counts[q] ?? 0;
    acpls.push(sum.acpl);
    for (const m of g.review!.moves) {
      if (m.mover !== s || !isMistake(m.quality)) continue;
      if (m.kind) kinds.set(m.kind, (kinds.get(m.kind) ?? 0) + 1);
      phases[m.phase]++;
    }
  }
  const n = reviewed.length || 1;
  root.append(h('section', { class: 'tiles' },
    tile('مباراة', String(games.length)),
    tile('فوز / تعادل / خسارة', `${outs.filter((o) => o === 'win').length} / ${outs.filter((o) => o === 'draw').length} / ${outs.filter((o) => o === 'loss').length}`),
    tile('متوسط الدقة', pct(avg(accs)), accs.length ? `أفضل ${Math.max(...accs).toFixed(1)}%` : ''),
    tile('متوسط خسارة السنتيبيدق', avg(acpls) == null ? '–' : String(Math.round(avg(acpls)!))),
    tile('أخطاء فادحة لكل مباراة', (counts.blunder / n).toFixed(1)),
    tile('أخطاء لكل مباراة', (counts.mistake / n).toFixed(1)),
    tile('عدم دقة لكل مباراة', (counts.inaccuracy / n).toFixed(1)),
    tile('أفضل النقلات', String(counts.best + counts.brilliant + counts.great), counts.brilliant + counts.great ? `منها ${counts.brilliant} عبقرية و${counts.great} عظيمة` : ''),
  ));
  if (accs.length >= 2) root.append(h('section', { class: 'card' }, h('h2', {}, L('تطوّر الدقة', 'Accuracy trend')), sparkline(accs.slice(0, 20).reverse())));
  const coachSlot = h('section', { class: 'card coach', hidden: '' });
  root.append(coachSlot);
  void coachCard(p, coachSlot);

  const kindRows = [...kinds.entries()].sort((a, b) => b[1] - a[1]);
  if (kindRows.length) {
    const max = kindRows[0]![1];
    const weak = h('section', { class: 'card' }, h('h2', {}, L('نقاط الضعف', 'Weaknesses')));
    // The detectors group each kind of error under the skill it shows a gap in.
    const skills = new Map<Skill, number>();
    for (const [k, c] of kindRows) skills.set(SKILL_OF[k], (skills.get(SKILL_OF[k]) ?? 0) + c);
    const skillRows = [...skills.entries()].sort((a, b) => b[1] - a[1]);
    const smax = skillRows[0]![1];
    weak.append(h('h3', {}, 'المهارات التي تحتاج تدريباً'));
    for (const [sk, c] of skillRows) weak.append(h('div', { class: 'bar-row skill' }, h('span', {}, SKILL_AR[sk]), h('i', { style: `--w:${(c / smax) * 100}%` }), h('b', {}, String(c))));
    weak.append(h('h3', {}, 'الأخطاء بالتفصيل'));
    for (const [k, c] of kindRows) weak.append(h('div', { class: 'bar-row' }, h('span', {}, KIND_AR[k]), h('i', { style: `--w:${(c / max) * 100}%` }), h('b', {}, String(c))));
    weak.append(h('p', { class: 'note' }, `الأخطاء حسب مرحلة اللعب: ${PHASE_AR.opening} ${phases.opening} · ${PHASE_AR.middlegame} ${phases.middlegame} · ${PHASE_AR.endgame} ${phases.endgame}`));
    const top = kindRows.slice(0, 2).map(([k]) => h('li', {}, h('b', {}, `${KIND_AR[k]}: `), ADVICE[k]));
    weak.append(h('h3', {}, 'نصيحة محرك العرب لك'), h('ul', { class: 'advice' }, ...top));
    root.append(weak);
  }

  const table = h('table', { class: 'games' },
    h('thead', {}, h('tr', {}, ...['التاريخ', 'الخصم', 'اللون', 'النتيجة', 'الدقة', '?? / ? / ?!', ''].map((t) => h('th', {}, t)))));
  const tb = h('tbody');
  games.forEach((g, i) => {
    const s = sides[i]!; const o = outs[i]!;
    const opp = g.names[s === 'w' ? 'b' : 'w'];
    const sum = g.review?.sides[s];
    tb.append(h('tr', { class: o },
      h('td', {}, fmtDate(g.endedAt)), h('td', {}, opp), h('td', {}, SIDE_AR[s]),
      h('td', {}, `${OUT_AR[o]} (${g.result.score})`),
      h('td', {}, g.status === 'pending' ? 'يُحلَّل…' : pct(sum?.accuracy)),
      h('td', {}, sum ? `${sum.counts.blunder} / ${sum.counts.mistake} / ${sum.counts.inaccuracy}` : '–'),
      h('td', {}, link(url({ p: p.key, g: g.id }), 'التفاصيل'))));
  });
  table.append(tb);
  root.append(h('section', { class: 'card' }, h('h2', {}, L('المباريات', 'Games')), table));
}


// ------------------------------------------------------------------ full game replay

const oppLabel = (g: GameRecord) => opponentKind(g) === 'bot'
  ? L(`بوت${g.levelName ? ` · ${g.levelName}` : ''}`, `Bot${g.levelName ? ` · ${g.levelName}` : ''}`)
  : opponentKind(g) === 'online' ? L('لاعب حقيقي أونلاين', 'Real player online') : L('لاعب حقيقي على الجهاز', 'Real player on this device');

/**
 * World-site style video replay: starts at exactly 0.000, play/pause resumes from the
 * exact millisecond where it stopped, ±5s/±60s seek, prev/next move, speeds, and a
 * left-to-right progress bar. One ply = one second at 1x. No yellow square frames:
 * at a mistake a red arrow shows the played move and a green arrow the correct move.
 */
function replayBlock(p: PlayerEntry, g: GameRecord): HTMLElement {
  const side = sideOf(g, p.key) ?? 'w';
  const steps = replaySteps(g);
  const duration = replayDurationMs(steps.length);
  let timeMs = 0; // video clock in milliseconds; pause keeps it, resume continues from it
  let playing = false;
  let speed = 1;
  let raf = 0;
  let lastTs = 0;
  const idx = () => plyAtMs(timeMs, steps.length);
  const box = h('section', { class: 'card replay' }, h('h2', {}, L('إعادة المباراة كاملة', 'Full game replay')));
  const board = h('div', { class: 'replay-board', dir: 'ltr', role: 'img', 'aria-label': L('رقعة إعادة المباراة', 'Game replay board') });
  const arrows = h('div', { class: 'replay-arrows', dir: 'ltr', 'aria-hidden': 'true' });
  const boardWrap = h('div', { class: 'replay-board-wrap', dir: 'ltr' }, board, arrows);
  const legend = h('p', { class: 'note replay-legend' });
  const info = h('div', { class: 'replay-info' });
  const progress = h('input', { type: 'range', min: '0', max: String(duration), step: '1', value: '0', dir: 'ltr', 'aria-label': L('شريط تقدّم الإعادة', 'Replay progress') });
  const clock = h('span', { class: 'replay-clock', dir: 'ltr' });
  const fmtT = (ms: number) => {
    const t = Math.max(0, Math.round(ms));
    return `${Math.floor(t / 60000)}:${String(Math.floor(t / 1000) % 60).padStart(2, '0')}.${String(t % 1000).padStart(3, '0')}`;
  };
  const moveBtns: HTMLButtonElement[] = [];

  const arrowSvg = (played: string, best: string): string => {
    const ok = (u: string) => /^[a-h][1-8][a-h][1-8]/.test(u);
    const line = (u: string, color: string, marker: string) => {
      const a = squareCentre(u.slice(0, 2), side), b = squareCentre(u.slice(2, 4), side);
      // Shorten the shaft so the arrowhead lands inside the target square.
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const ex = b.x - (dx / len) * 26, ey = b.y - (dy / len) * 26;
      return `<line x1="${a.x}" y1="${a.y}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="17" stroke-linecap="round" opacity="0.88" marker-end="url(#${marker})"/>`;
    };
    return `<svg viewBox="0 0 800 800" preserveAspectRatio="none"><defs>`
      + `<marker id="arr-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="2.6" markerHeight="2.6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#e04b3a"/></marker>`
      + `<marker id="arr-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="2.6" markerHeight="2.6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#2fa865"/></marker></defs>`
      + (ok(played) ? line(played, '#e04b3a', 'arr-red') : '')
      + (ok(best) && best.slice(0, 4) !== played.slice(0, 4) ? line(best, '#2fa865', 'arr-green') : '')
      + `</svg>`;
  };

  const playBtn = h('button', { type: 'button', class: 'primary' }, `▶ ${L('تشغيل', 'Play')}`);
  const paintClock = () => {
    progress.value = String(Math.round(timeMs));
    clock.textContent = `${fmtT(timeMs)} / ${fmtT(duration)}`;
  };
  const setPlaying = (on: boolean) => {
    playing = on;
    cancelAnimationFrame(raf);
    if (on && timeMs >= duration) timeMs = 0;
    playBtn.textContent = on ? `⏸ ${L('إيقاف مؤقت', 'Pause')}`
      : `▶ ${timeMs > 0 && timeMs < duration ? L('استئناف', 'Resume') : L('تشغيل', 'Play')}`;
    if (!on) { paintClock(); return; }
    lastTs = performance.now();
    const tick = (ts: number) => {
      if (!playing) return;
      if (!box.isConnected) { playing = false; return; }
      const before = idx();
      timeMs = Math.min(duration, timeMs + (ts - lastTs) * speed);
      lastTs = ts;
      if (idx() !== before) render(); else paintClock();
      if (timeMs >= duration) { setPlaying(false); render(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };
  const seek = (deltaSec: number) => { timeMs = seekMs(timeMs, deltaSec, steps.length); render(); };
  const goPly = (ply: number) => {
    timeMs = Math.max(0, Math.min(duration, ply * 1000));
    render();
  };
  const btn = (label: string, fn: () => void) => { const b = h('button', { type: 'button' }, label); b.onclick = fn; return b; };
  playBtn.onclick = () => setPlaying(!playing);
  const speedSel = h('select', { 'aria-label': L('سرعة التشغيل', 'Playback speed') },
    ...[0.5, 1, 1.5, 2, 4].map((v) => h('option', { value: String(v), ...(v === 1 ? { selected: '' } : {}) }, `${v}×`)));
  speedSel.onchange = () => { speed = Number(speedSel.value); };
  const controls = h('div', { class: 'replay-controls', dir: 'ltr' },
    btn('⏮', () => goPly(0)),
    btn(`−60${L('ث', 's')}`, () => seek(-60)),
    btn(`−5${L('ث', 's')}`, () => seek(-5)),
    btn('◀', () => goPly(idx() - 1)),
    playBtn,
    btn('▶|', () => goPly(idx() + 1)),
    btn(`+5${L('ث', 's')}`, () => seek(5)),
    btn(`+60${L('ث', 's')}`, () => seek(60)),
    btn('⏭', () => goPly(steps.length - 1)),
    speedSel, clock);
  progress.addEventListener('input', () => { timeMs = Number(progress.value); render(); });

  const list = h('div', { class: 'replay-moves', dir: 'ltr' });
  steps.slice(1).forEach((st, i) => {
    const b = h('button', { type: 'button' }, `${Math.floor(i / 2) + 1}${i % 2 ? '…' : '.'} ${st.san ?? st.uci}`);
    b.onclick = () => goPly(st.ply);
    moveBtns.push(b); list.append(b);
  });

  function render(): void {
    const cur = idx();
    const st = steps[cur]!;
    const game = new ChessGame(st.fen);
    const pieces = game.pieces();
    board.replaceChildren();
    const ranks = side === 'w' ? [8,7,6,5,4,3,2,1] : [1,2,3,4,5,6,7,8];
    const files = side === 'w' ? 'abcdefgh' : 'hgfedcba';
    for (const r of ranks) for (const f of files) {
      const sq = `${f}${r}`;
      const pc = pieces.get(sq as never);
      board.append(h('div', { class: `sq ${((f.charCodeAt(0) - 97) + r) % 2 ? 'light' : 'dark'}` },
        pc ? h('img', { src: pieceUrl(`${pc.color}${pc.type}` as PieceCode), alt: '' }) : null,
        h('small', {}, sq)));
    }
    paintClock();
    moveBtns.forEach((b, i) => b.classList.toggle('on', i + 1 === cur));
    const mv = g.review?.moves[cur - 1];
    const mistake = !!(mv && isMistake(mv.quality) && st.uci);
    arrows.innerHTML = mistake ? arrowSvg(st.uci!, mv!.bestUci ?? '') : '';
    legend.textContent = mistake
      ? L('السهم الأحمر: النقلة الخاطئة التي لُعبت · السهم الأخضر: النقلة الصحيحة المفروض تُلعب.',
          'Red arrow: the mistaken move played · Green arrow: the correct move that should have been played.')
      : '';
    const moverName = st.mover ? g.names[st.mover] : '';
    info.replaceChildren(
      h('p', {}, cur === 0
        ? L('الموضع الابتدائي — اضغط تشغيل للإعادة من الصفر.', 'Start position — press play to replay from zero.')
        : `${L('النقلة', 'Move')} ${Math.ceil(cur / 2)}${cur % 2 ? '' : '…'} ${st.san ?? st.uci} · ${moverName}`),
      ...(mv ? [
        h('p', {}, h('span', { class: `q q-${mv.quality}` }, QB[mv.quality]), ` ${QUALITY_AR[mv.quality]} · ${L('التقييم', 'Eval')} `, h('span', { dir: 'ltr' }, fmtEval(mv.evalAfter))),
        ...(isMistake(mv.quality) ? [
          h('p', { class: 'why' }, h('b', {}, `${L('الخطأ', 'Mistake')}: `), mv.why ?? ''),
          h('p', { class: 'fixtext' }, h('b', {}, `${L('التصحيح — المفروض', 'Correction — should have been')}: `), mv.fix ?? mv.bestSan),
        ] : []),
      ] : [h('p', { class: 'note' }, g.status === 'pending'
        ? L('التحليل جارٍ؛ الأخطاء وتصحيحها تظهر هنا بعد اكتماله.', 'Analysis is running; mistakes and corrections will appear here.')
        : L('لا تحليل محفوظ لهذه المباراة بعد.', 'No saved analysis for this game yet.'))]),
    );
    if (!playing) playBtn.textContent = `▶ ${timeMs > 0 && timeMs < duration ? L('استئناف من هنا', 'Resume from here') : L('تشغيل', 'Play')}`;
  }
  box.append(
    h('p', { class: 'note' }, `${g.names.w} (${SIDE_AR.w}) ضد ${g.names.b} (${SIDE_AR.b}) · ${oppLabel(g)} · ${g.result.score} · ${g.result.reasonText} · ${g.tcName}${g.opening ? ` · ${g.opening}` : ''} · ${fmtDate(g.endedAt)}`),
    boardWrap, legend, progress, controls, info, list);
  render();
  return box;
}

/** «مراجعة المباريات»: every saved game of the active person, newest first, full replay each. */
function gamesReviewView(p: PlayerEntry): void {
  root.replaceChildren(header(L('مراجعة المباريات', 'Game reviews'), { href: url({ p: p.key }), text: L(`صفحة ${p.name}`, `${p.name}'s page`) }),
    peopleBar(p.key), status,
    h('p', { class: 'note local-only' }, L('كل مباراة جديدة ضد بوت أو لاعب حقيقي تُسجّل هنا تلقائياً فور انتهائها، بإعادة كاملة وأخطائها وتصحيحها. بياناتك محلية على هذا الجهاز.',
      'Every new game against a bot or a real player is saved here automatically when it ends, with a full replay, mistakes and corrections. Your data stays on this device.')));
  if (!p.games.length) {
    root.append(h('section', { class: 'empty' },
      h('p', {}, L('لا مباريات محفوظة بعد. العب مباراة ضد البوت أو لاعب، وستظهر هنا مباشرة بعد انتهائها.', 'No saved games yet. Play against the bot or a player and it will appear here right after it ends.')),
      link('./', t('player.playNow'), 'button primary')));
    return;
  }
  for (const g of p.games) {
    const s = sideOf(g, p.key) ?? 'w';
    const opp: Color = s === 'w' ? 'b' : 'w';
    const o = outcome(g, s);
    const slot = h('div');
    const open = h('button', { type: 'button', class: 'primary' }, L('إعادة المباراة', 'Replay game'));
    open.onclick = () => {
      if (slot.childElementCount) { slot.replaceChildren(); open.textContent = L('إعادة المباراة', 'Replay game'); }
      else { slot.append(replayBlock(p, g)); open.textContent = L('إغلاق الإعادة', 'Close replay'); }
    };
    root.append(h('section', { class: 'card game-card' },
      h('h2', {}, `${g.names.w} ضد ${g.names.b}`),
      h('p', {}, `${oppLabel(g)} · ${L('خصمك', 'Opponent')}: ${g.names[opp]} · ${OUT_AR[o]} (${g.result.score}) · ${g.result.reasonText}`),
      h('p', { class: 'note' }, `${fmtDate(g.endedAt)} · ${g.tcName} · ${Math.ceil(g.moves.length / 2)} ${L('نقلة', 'moves')}${g.opening ? ` · ${g.opening}` : ''}${g.review ? ` · ${L('الدقة', 'Accuracy')} ${pct(g.review.sides[s].accuracy)}` : ` · ${L('التحليل جارٍ', 'Analysing…')}`}`),
      h('div', { class: 'import-row' }, open, link(url({ p: p.key, g: g.id }), L('الأخطاء وتصحيحها بالتفصيل', 'Mistakes & corrections in detail'), 'button')),
      slot));
  }
}

function evalGraph(moves: MoveReview[]): SVGElement {
  const W = 600, H = 120;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'graph');
  if (!moves.length) return svg;
  const y = (cp: number) => H / 2 - (Math.max(-1000, Math.min(1000, cp)) / 1000) * (H / 2 - 4);
  const pts = [moves[0]!.evalBefore, ...moves.map((m) => m.evalAfter)].map((v, i, a) => `${(i / Math.max(1, a.length - 1)) * W},${y(v)}`);
  svg.innerHTML = `<rect width="${W}" height="${H}" fill="#1b140e"/><polygon points="0,${H} ${pts.join(' ')} ${W},${H}" fill="#efe4c9"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#c9a24a" stroke-opacity=".5"/>`;
  moves.forEach((m, i) => {
    if (!isMistake(m.quality)) return;
    const c = m.quality === 'blunder' ? '#e04b3a' : m.quality === 'mistake' ? '#e07a2e' : '#d2a92a';
    svg.innerHTML += `<circle cx="${((i + 1) / moves.length) * W}" cy="${y(m.evalAfter)}" r="4" fill="${c}"/>`;
  });
  return svg;
}

/**
 * The personal coach (track 5): profile across games, what improved and what persists, the
 * mistake memory and a training plan where every item says which measured problem it targets.
 */
async function coachCard(p: PlayerEntry, box: HTMLElement): Promise<void> {
  const reports = new Map((await allReports().catch(() => [])).map((r) => [r.gameId, r]));
  const games = p.games.flatMap((g) => {
    const report = reports.get(g.id);
    const side = sideOf(g, p.key);
    return report && side ? [{ report, side, at: g.endedAt }] : [];
  });
  if (!games.length) return;
  const profile = buildProfile(games);
  const cards = syncCards(p.key, games);
  const now = Date.now();
  const mem = memoryStats(cards, now);
  const plan = trainingPlan(profile, mem);
  box.replaceChildren(h('h2', {}, L('مدربك الشخصي', 'Your personal coach')));
  const notes = progressNotes(profile);
  if (notes.length) box.append(h('h3', {}, 'تقدّمك'), h('ul', {}, ...notes.map((n) => h('li', {}, n))));
  box.append(h('h3', {}, 'خطة التدريب'));
  const list = h('ol', { class: 'plan' });
  for (const it of plan) {
    const href = it.type === 'mistakes' ? `./?drill=${encodeURIComponent(p.key)}` : `./?train=${it.theme}`;
    const label = it.type === 'mistakes' ? `راجع ${it.count} من أخطائك` : `${it.count} ألغاز: ${THEME_AR[it.theme]}`;
    list.append(h('li', {}, link(href, label, 'button'), h('span', { class: 'note' }, ` ${it.reason}`)));
  }
  box.append(list);
  box.append(h('p', { class: 'note' }, `ذاكرة الأخطاء: ${mem.total} موقفاً، أتقنت منها ${mem.mastered}، ويحين اليوم موعد ${dueCards(cards, now, Infinity).length}.`));
  box.hidden = false;
}

async function imageBlock(title: string, make: () => Promise<HTMLCanvasElement>, file: string): Promise<HTMLElement> {
  const fig = h('figure', { class: 'diagram' }, h('div', { class: 'ph' }, 'جارٍ رسم الصورة…'));
  make().then(async (c) => {
    const src = await canvasToPngUrl(c);
    const img = h('img', { src, alt: title, loading: 'lazy' });
    fig.replaceChildren(img, h('figcaption', {}, h('a', { href: src, download: file, class: 'button' }, `تنزيل ${title}`)));
  }).catch(() => fig.replaceChildren(h('p', {}, 'تعذّر رسم الصورة')));
  return fig;
}

async function gameView(p: PlayerEntry, g: GameRecord): Promise<void> {
  const s = sideOf(g, p.key)!;
  const opp: Color = s === 'w' ? 'b' : 'w';
  const o = outcome(g, s);
  root.replaceChildren(header(`${p.name} ضد ${g.names[opp]}`, { href: url({ p: p.key }), text: `صفحة ${p.name}` }), status);
  const sum = g.review?.sides;
  const info: [string, string][] = [
    ['التاريخ', fmtDate(g.startedAt)],
    ['اللاعب', `${p.name} (${SIDE_AR[s]})`],
    ['الخصم', `${g.names[opp]} (${SIDE_AR[opp]})`],
    ['النتيجة', `${OUT_AR[o]} · ${g.result.score} · ${g.result.reasonText}`],
    ['نوع المباراة', g.mode === 'ai' ? `ضد الكمبيوتر${g.levelName ? ` · ${g.levelName}` : ''}` : g.mode === 'local' ? 'صديق على نفس الجهاز' : 'أونلاين'],
    ['الوقت', g.tcName],
    ['المدة', fmtDur(g.endedAt - g.startedAt)],
    ['عدد النقلات', String(Math.ceil(g.moves.length / 2))],
    ['الافتتاح', g.opening ?? '–'],
  ];
  if (sum) {
    info.push(['دقتك', pct(sum[s].accuracy)], ['دقة الخصم', pct(sum[opp].accuracy)],
      ['متوسط خسارتك بالسنتيبيدق', String(sum[s].acpl)],
      ['نقلاتك', GRADES.filter((q) => (sum[s].counts[q] ?? 0) > 0).map((q) => `${QUALITY_AR[q]} ${sum[s].counts[q]}`).join(' · ')]);
  }
  root.append(h('section', { class: 'card' }, h('h2', {}, L('قيم المباراة', 'Game values')),
    h('dl', { class: 'info' }, ...info.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))));

  root.append(replayBlock(p, g));
  if (!g.review) {
    root.append(h('section', { class: 'card' }, h('p', {}, g.status === 'failed' ? 'تعذّر تحليل هذه المباراة.' : 'محرك العرب يحلّل هذه المباراة الآن، وستظهر الأخطاء وتصحيحها هنا خلال لحظات.')));
    return;
  }
  const moves = g.review.moves;
  // Game summary and thinking-time facts from the full versioned report (analyzer 2.0+).
  const report = await getReport(g.id).catch(() => undefined);
  if (report) {
    const sm = summarise(report, s);
    const ti = timeInsights(report, s);
    const card = h('section', { class: 'card' }, h('h2', {}, L('ملخص المباراة', 'Game summary')), h('p', {}, sm.text));
    if (sm.recommendations.length) card.append(h('h3', {}, 'توصيات'), h('ul', { class: 'advice' }, ...sm.recommendations.map((r) => h('li', {}, r))));
    const rows = ti.buckets.filter((b) => b.moves > 0).map((b) => `${b.label === 'fast' ? 'نقلات سريعة (أقل من 3 ث)' : b.label === 'long' ? 'أطول تفكير' : 'تفكير عادي'}: نقلات ${b.moves}، منها أخطاء ${b.errors}`);
    if (rows.length) card.append(h('h3', {}, 'الوقت وجودة القرار'), h('ul', {}, ...rows.map((r) => h('li', {}, r))));
    card.append(h('p', { class: 'note' }, `التحليل: ${report.meta.engine.name} ${report.meta.engine.version} · نظام التحليل ${report.meta.analyzer}`));
    root.append(card);
  }
  root.append(h('section', { class: 'card' }, h('h2', {}, L('مسار التقييم', 'Evaluation graph')), evalGraph(moves)));

  // Every move of the game.
  const mt = h('table', { class: 'moves' }, h('thead', {}, h('tr', {}, ...['النقلة', 'اللاعب', 'التقييم', 'الجودة', 'الأفضل', 'الوقت'].map((t) => h('th', {}, t)))));
  const mtb = h('tbody');
  for (const m of moves) {
    const mine = m.mover === s;
    const tr = h('tr', { class: `${m.quality}${mine ? ' mine' : ''}`, id: `ply-${m.ply}` },
      h('td', { dir: 'ltr' }, figurine(moveLabel(m))),
      h('td', {}, mine ? p.name : g.names[opp]),
      h('td', { dir: 'ltr' }, fmtEval(m.evalAfter)),
      h('td', {}, h('span', { class: `q q-${m.quality}` }, QB[m.quality]), ` ${QUALITY_AR[m.quality]}`),
      h('td', { dir: 'ltr' }, m.bestUci && m.bestUci !== m.uci ? figurine(m.bestSan) : '='),
      h('td', {}, m.spentMs != null ? `${(m.spentMs / 1000).toFixed(1)} ث` : '–'));
    if (mine && isMistake(m.quality)) tr.addEventListener('click', () => document.getElementById(`fix-${m.ply}`)?.scrollIntoView({ behavior: 'smooth' }));
    mtb.append(tr);
  }
  mt.append(mtb);
  root.append(h('section', { class: 'card' }, h('h2', {}, L('كل النقلات', 'All moves')), h('div', { class: 'scroll' }, mt)));

  // Mistakes and their corrections, with a picture of each.
  const mistakes = moves.filter((m) => m.mover === s && isMistake(m.quality) && m.bestUci && m.bestUci !== m.uci);
  const sec = h('section', { class: 'card' }, h('h2', {}, `${t('player.mistakesTitle')} (${mistakes.length})`));
  if (!mistakes.length) sec.append(h('p', {}, L('ولا خطأ واحد! كل نقلاتك كانت جيدة أو أفضل.', 'Not a single mistake! Every move was good or better.')));
  for (const m of mistakes) {
    const file = (k: string) => `arab-chess-${g.id}-${m.ply}-${k}.png`;
    sec.append(h('article', { class: `fix ${m.quality}`, id: `fix-${m.ply}` },
      h('h3', {}, h('span', { class: `q q-${m.quality}` }, QB[m.quality]), ` ${moveLabel(m)} · ${QUALITY_AR[m.quality]}${m.kind ? ` · ${KIND_AR[m.kind]}` : ''} · ${PHASE_AR[m.phase]}`),
      h('div', { class: 'texts' },
        h('p', { class: 'why' }, h('b', {}, 'الخطأ: '), m.why ?? ''),
        h('p', { class: 'fixtext' }, h('b', {}, 'التصحيح: '), m.fix ?? `الأفضل ${m.bestSan}`),
        m.errorMotifs?.some((x) => x.kind !== 'check') ? h('p', { class: 'note' }, `النمط التكتيكي: ${[...new Set(m.errorMotifs.filter((x) => x.kind !== 'check').map((x) => MOTIF_AR[x.kind]))].join('، ')}`) : null,
        h('p', { class: 'note', dir: 'rtl' }, `التقييم: ${fmtEval(m.evalBefore)} ← ${fmtEval(m.evalAfter)} · خسارة فرصة الفوز ${(m.loss * 100).toFixed(0)}%`)),
      h('div', { class: 'pair' },
        await imageBlock('صورة الخطأ', () => mistakeImage(m, s), file('mistake')),
        await imageBlock('صورة التصحيح', () => correctionImage(m, s), file('correction')))));
  }
  root.append(sec);
  const del = h('button', { type: 'button', class: 'danger' }, 'احذف هذه المباراة من السجل');
  del.onclick = async () => { if (confirmDelete(del)) { await deleteRecord(g.id); location.href = url({ p: p.key }); } };
  root.append(h('section', { class: 'card actions' }, del));
}

function confirmDelete(b: HTMLButtonElement): boolean {
  if (b.dataset.armed) return true;
  b.dataset.armed = '1'; b.textContent = 'اضغط مرة ثانية للتأكيد';
  return false;
}

async function main(): Promise<void> {
  let records = await allRecords();
  // Migrate every existing player (including «أنا») to a local profile, losing nothing.
  profiles = migrateProfiles(records, await allProfiles().catch(() => []));
  for (const p of profiles) await saveProfile(p).catch(() => undefined);
  const render = () => {
    const players = groupPlayers(records);
    const key = params.get('p') ?? (params.get('view') === 'games' ? activePersonKey() : null);
    let p = key ? players.find((x) => x.key === playerKey(key)) : undefined;
    if (!p && key) {
      const prof = profileOf(playerKey(key));
      if (prof) p = { name: prof.name, key: prof.key, games: [] };
    }
    if (!p) {
      if (params.get('view') === 'games' && profiles.length) {
        const prof = profiles[0]!;
        p = { name: prof.name, key: prof.key, games: [] };
      } else { playersView(players); return; }
    }
    const prof = profileOf(p.key);
    if (prof && isLocked(prof, unlocked)) { lockScreen(prof); return; }
    localStorage.setItem('arab-chess:active-person', p.key);
    const gid = params.get('g');
    const g = gid ? p.games.find((x) => x.id === gid) : undefined;
    if (g) void gameView(p, g); else if (params.get('view') === 'games') gamesReviewView(p); else playerView(p);
  };
  rerender = render;
  const reload = () => { void allRecords().then((r) => { records = r; render(); }); };
  afterImport = () => {
    void allRecords().then(async (r) => {
      records = r;
      // Keep the import panel's message: refresh the list below it only.
      const panel = document.getElementById('import');
      render();
      if (panel) document.getElementById('import')?.replaceWith(panel);
      // A review already running picks the new games up on its next pass.
      if (reviewing) return;
      await reviewPending(records, reload);
    });
  };
  render();
  if (params.has('import')) document.getElementById('import')?.scrollIntoView();
  void reviewPending(records, reload);
}

void main().catch((err) => {
  root.replaceChildren(header(t('player.mistakesTitle')),
    h('section', { class: 'empty' },
      h('p', {}, L('تعذّر فتح سجلّك المحلي. جرّب تحديث الصفحة، وإن استمرت المشكلة فمتصفحك يحجب التخزين المحلي.', 'Your local record could not be opened. Try reloading; if it persists, your browser is blocking local storage.')),
      h('p', { class: 'note' }, String((err as Error)?.message ?? err)),
      link('./player', L('إعادة المحاولة', 'Retry'), 'button primary'),
      link('./', t('player.playNow'), 'button')));
});
