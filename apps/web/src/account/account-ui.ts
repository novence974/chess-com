/**
 * The «حسابي» sheet: sign in with an emailed code (or Google when enabled), choose which player
 * of this device you are, and keep games, reports and the mistake memory in the account.
 *
 * Shown only when the build knows the Supabase project (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY)
 * and our game server, which stores the account data. Everything else works without an account.
 */
import { SupabaseAuth, authErrorText } from './auth.ts';
import { establishServerSession, clearServerSession } from './server-session.ts';
import { syncAccount, type ExternalAccount, type SyncResult } from './sync.ts';
import { allRecords, allReports, saveRecord, saveReport, groupPlayers, playerKey } from '../profile/archive.ts';
import { loadCards, saveCards } from '../coach/memory-store.ts';
import { readLichessToken } from '../online/lichess.ts';
import { clearServerToken, readServerToken } from '../online/arab-server.ts';

export interface AccountDeps {
  gameServer: string;
  openSheet(id: string): void;
  toast(text: string, ms?: number): void;
  myName(): string;
  /** Signed in or out: the game connection must say hello again with (or without) the account. */
  onSignedChange(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const PLAYER_KEY = 'arab-chess:account-player';

/** ws(s)://host/ws → http(s)://host */
export function httpBase(wsUrl: string): string {
  return wsUrl.replace(/^ws/, 'http').replace(/\/ws\/?$/, '').replace(/\/+$/, '');
}

export interface AccountApi {
  readonly enabled: boolean;
  readonly auth: SupabaseAuth | null;
  open(): void;
  sync(quiet?: boolean): Promise<SyncResult | null>;
}

export function initAccount(d: AccountDeps): AccountApi {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const enabled = !!(url && anon);
  for (const b of document.querySelectorAll<HTMLElement>('[data-go="account"]')) b.hidden = !enabled;
  if (!enabled) return { enabled, auth: null, open: () => undefined, sync: async () => null };

  const auth = new SupabaseAuth(url!, anon!);
  const base = httpBase(d.gameServer);
  let email = '';
  let syncing: Promise<SyncResult | null> | null = null;

  const msg = (text: string) => { $('acctMsg').textContent = text; };

  const api = async <T>(path: string, body?: unknown): Promise<T> => {
    const token = await auth.accessToken();
    if (!token) throw new Error('signed-out');
    const guest = readServerToken();
    const r = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, ...(guest ? { 'x-arab-token': guest } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!r.ok) throw new Error(`http-${r.status}`);
    return await r.json() as T;
  };

  const chosenPlayer = () => localStorage.getItem(PLAYER_KEY) || playerKey(d.myName());

  async function render() {
    const s = auth.session;
    $('acctOut').hidden = !!s; $('acctIn').hidden = !s;
    $('acctGoogle').hidden = import.meta.env.VITE_AUTH_GOOGLE !== '1';
    if (!s) { $('acctCodeRow').hidden = !email; return; }
    $('acctWho').textContent = `مسجّل الدخول: ${s.user.email ?? ''}`;
    const sel = $<HTMLSelectElement>('acctPlayer');
    const players = groupPlayers(await allRecords().catch(() => []));
    const current = chosenPlayer();
    const opts = players.map((p) => ({ key: p.key, label: `${p.name} (${p.games.length})` }));
    if (!opts.some((o) => o.key === current)) opts.unshift({ key: current, label: d.myName() });
    sel.replaceChildren(...opts.map((o) => { const e = document.createElement('option'); e.value = o.key; e.textContent = o.label; e.selected = o.key === current; return e; }));
    sel.onchange = () => { localStorage.setItem(PLAYER_KEY, sel.value); };
    void renderExternal();
  }

  async function renderExternal() {
    let accounts: ExternalAccount[] = [];
    try { accounts = (await api<{ accounts: ExternalAccount[] }>('/api/me/external')).accounts; } catch { /* shown empty */ }
    const SITE = { lichess: 'Lichess', chesscom: 'Chess.com' } as const;
    $('acctExtList').replaceChildren(...accounts.map((a) => {
      const li = document.createElement('li'); li.textContent = `✓ ${SITE[a.site]}: ${a.username}`; return li;
    }));
  }

  const extError = (e: unknown) => {
    const m = (e as Error)?.message ?? '';
    return m === 'http-409' ? 'هذا الحساب مرتبط بلاعب آخر عندنا، أو أن الرمز لم يظهر بعد.'
      : m === 'http-403' ? 'لم يقبل Lichess الدخول. سجّل الدخول إلى Lichess من جديد ثم حاول.'
      : m === 'http-404' ? 'لم نجد هذا الاسم في Chess.com.'
      : 'تعذّر التحقق الآن. حاول بعد قليل.';
  };

  $('acctProveLichess').onclick = async () => {
    const token = readLichessToken();
    if (!token) { msg('سجّل الدخول إلى Lichess من «العب على Lichess» أولاً، ثم عد إلى هنا.'); return; }
    msg('نتحقق من حسابك في Lichess…');
    try {
      const r = await api<{ account: ExternalAccount }>('/api/me/external/lichess', { token });
      msg(`ثبت أن حساب Lichess «${r.account.username}» لك. ستُرفع مبارياتك المستوردة منه في المزامنة.`);
      await renderExternal(); void sync(true);
    } catch (e) { msg(extError(e)); }
  };
  $('acctCcCode').onclick = async () => {
    const username = $<HTMLInputElement>('acctCcUser').value.trim();
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(username)) { msg('اكتب اسمك في Chess.com كما يظهر في الموقع.'); return; }
    try {
      const { code } = await api<{ code: string }>('/api/me/external/chesscom/code', { username });
      const hint = $('acctCcHint');
      hint.textContent = `ضع الرمز ${code} في خانة «Location» في ملفك على Chess.com (الإعدادات ثم الملف الشخصي)، واحفظ، ثم اضغط «تحقّق». قد يتأخر ظهوره عندنا بضع دقائق، ويمكنك حذفه بعد التحقق.`;
      hint.hidden = false; $('acctCcVerify').hidden = false;
    } catch (e) { msg(extError(e)); }
  };
  $('acctCcVerify').onclick = async () => {
    const username = $<HTMLInputElement>('acctCcUser').value.trim();
    msg('نتحقق من ملفك في Chess.com…');
    try {
      const r = await api<{ account: ExternalAccount }>('/api/me/external/chesscom/verify', { username });
      msg(`ثبت أن حساب Chess.com «${r.account.username}» لك. ستُرفع مبارياتك المستوردة منه في المزامنة.`);
      $('acctCcHint').hidden = true; $('acctCcVerify').hidden = true;
      await renderExternal(); void sync(true);
    } catch (e) { msg(extError(e)); }
  };

  async function sync(quiet = false): Promise<SyncResult | null> {
    if (!auth.session) return null;
    syncing ??= (async () => {
      if (!quiet) msg('نزامن سجلك…');
      try {
        const r = await syncAccount({ api, allRecords, allReports, saveRecord, saveReport, loadCards, saveCards }, chosenPlayer());
        const text = (r.uploaded || r.downloaded || r.cards
          ? `تمت المزامنة: رُفعت ${r.uploaded} مباراة، ونُزّلت ${r.downloaded}، وحُدّثت ${r.cards} من بطاقات الأخطاء.`
          : 'سجلك متزامن.')
          + (r.unverified ? ` بقيت ${r.unverified} مباراة مستوردة على هذا الجهاز حتى تثبت حسابك الخارجي أدناه.` : '');
        if (!quiet) msg(text); else if (r.downloaded) d.toast(text, 3600);
        return r;
      } catch {
        if (!quiet) msg('تعذّرت المزامنة الآن. سنحاول مرة أخرى لاحقاً.');
        return null;
      } finally { syncing = null; }
    })();
    return syncing;
  }

  async function signedIn() {
    email = '';
    void establishServerSession(auth).catch(() => false);
    msg('');
    d.onSignedChange();
    await render();
    // Give the game server a moment to link the guest to the account (hello) before the first sync.
    setTimeout(() => { void sync(); }, 800);
  }

  const busy = (on: boolean) => {
    for (const id of ['acctSend','acctVerify','acctPwIn','acctPwUp','acctPwReset','acctGoogle','acctResend','acctSetPw']) {
      const b = document.getElementById(id) as HTMLButtonElement | null; if (b) b.disabled = on;
    }
  };
  const guard = (fn: () => Promise<void>) => async () => { busy(true); try { await fn(); } finally { busy(false); } };

  $('acctSend').onclick = guard(async () => {
    const e = $<HTMLInputElement>('acctEmail').value.trim();
    if (!/^\S+@\S+\.\S+$/.test(e)) { msg('اكتب بريدك الإلكتروني.'); return; }
    msg('نرسل الرمز…');
    try { await auth.sendCode(e); email = e; msg(`أرسلنا رمز الدخول إلى ${e}. قد يصل خلال دقيقة.`); await render(); $('acctCode').focus(); }
    catch (err) { msg(authErrorText(err)); }
  });
  $('acctVerify').onclick = guard(async () => {
    const code = $<HTMLInputElement>('acctCode').value;
    if (!email || !/^\d{6,10}$/.test(code.trim())) { msg('اكتب الرمز المرسل إلى بريدك.'); return; }
    try { await auth.verifyCode(email, code); await signedIn(); }
    catch (err) { msg(authErrorText(err)); }
  });
  const pwEmail = () => $<HTMLInputElement>('acctEmail').value.trim();
  const pwValue = () => $<HTMLInputElement>('acctPassword').value;
  $('acctPwIn').onclick = guard(async () => {
    try { await auth.signInPassword(pwEmail(), pwValue()); await signedIn(); }
    catch (err) { msg(authErrorText(err)); }
  });
  $('acctPwUp').onclick = guard(async () => {
    try {
      const s2 = await auth.signUp(pwEmail(), pwValue(), `${location.origin}${location.pathname}?go=account`);
      if (s2) await signedIn(); else { msg('أنشأنا حسابك. أكّد بريدك من الرسالة التي وصلتك ثم سجّل الدخول، أو ادخل بـGoogle بنفس البريد.'); $('acctResend').hidden = false; }
    } catch (err) { msg(authErrorText(err)); if (/مسجّل من قبل/.test(authErrorText(err))) $('acctResend').hidden = false; }
  });
  $('acctPwReset').onclick = guard(async () => {
    try { await auth.resetPassword(pwEmail(), `${location.origin}${location.pathname}?go=account`); msg('إن كان بريدك مسجّلاً ستصلك رسالة لتعيين كلمة مرور جديدة.'); }
    catch (err) { msg(authErrorText(err)); }
  });
  $('acctResend').onclick = guard(async () => {
    try { await auth.resendConfirmation(pwEmail(), `${location.origin}${location.pathname}?go=account`); msg('أعدنا إرسال رسالة التأكيد إلى بريدك.'); }
    catch (err) { msg(authErrorText(err)); }
  });
  $('acctSetPw').onclick = guard(async () => {
    try { await auth.updatePassword(pwValue()); $('acctSetPw').hidden = true; msg('حُفظت كلمة المرور الجديدة.'); await signedIn(); }
    catch (err) { msg(authErrorText(err)); }
  });
  for (const [input, btn] of [['acctEmail','acctPwIn'],['acctPassword','acctPwIn'],['acctCode','acctVerify']] as const) {
    $(input).addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); $(btn).click(); } });
  }
  $('acctGoogle').onclick = () => { location.href = auth.googleUrl(`${location.origin}${location.pathname}?go=account`); };
  $('acctSync').onclick = () => { void sync(); };
  $('acctOutBtn').onclick = async () => {
    await clearServerSession().catch(() => undefined);
    await auth.signOut();
    // The guest token of this device now belongs to the account: start a fresh guest.
    clearServerToken();
    d.onSignedChange();
    msg('سجّلت الخروج. ما زال سجل هذا الجهاز محفوظاً عليه.');
    await render();
  };

  // Back from Google or a magic link: the session is in the URL hash.
  if (/access_token=|error=/.test(location.hash)) {
    const recovery = /type=recovery/.test(location.hash);
    void auth.takeRedirect(location.hash).then(async (ok) => {
      history.replaceState(null, '', location.pathname + location.search);
      if (ok && recovery) {
        d.openSheet('accountSheet'); await render();
        $('acctOut').hidden = false; $('acctIn').hidden = true; $('acctSetPw').hidden = false;
        msg('اكتب كلمة مرور جديدة في خانة كلمة المرور ثم اضغط «حفظ كلمة المرور الجديدة».');
        $('acctPassword').focus();
      } else if (ok) { await signedIn(); d.toast('تم تسجيل الدخول', 2000); }
    }).catch((e) => d.toast(authErrorText(e), 5000));
  } else if (auth.session) {
    // Signed in from before: bring the latest from the account quietly.
    setTimeout(() => { void sync(true); }, 3000);
  }

  return {
    enabled, auth,
    open() { msg(''); void render(); d.openSheet('accountSheet'); },
    sync,
  };
}
