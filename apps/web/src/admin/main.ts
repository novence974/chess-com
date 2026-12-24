/**
 * /admin dashboard. The HTML itself is withheld by the Pages Functions
 * middleware until an admin session is verified server-side; this script
 * only renders what /api/admin/overview returns (also admin-gated, RLS
 * enforced). On a static host without Functions it shows why it is empty.
 */

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

type Row = Record<string, unknown>;

function table(el: HTMLElement, rows: Row[], cols: [string, string][]): void {
  el.replaceChildren();
  if (!rows.length) {
    const p = document.createElement('p');
    p.textContent = 'لا شيء بعد.';
    el.append(p);
    return;
  }
  const t = document.createElement('table');
  const head = document.createElement('tr');
  for (const [, label] of cols) {
    const th = document.createElement('th');
    th.textContent = label;
    head.append(th);
  }
  t.append(head);
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const [key] of cols) {
      const td = document.createElement('td');
      const v = row[key];
      td.textContent = v === null || v === undefined ? '—' : String(v);
      tr.append(td);
    }
    t.append(tr);
  }
  el.append(t);
}

async function load(): Promise<void> {
  const status = $('status');
  status.textContent = 'جارٍ التحميل…';
  let res: Response;
  try {
    res = await fetch('/api/admin/overview?limit=50', { headers: { accept: 'application/json' } });
  } catch {
    status.textContent = 'لا يوجد اتصال بالخادم.';
    return;
  }
  if (res.status === 503) {
    status.textContent = 'الحسابات غير مفعّلة بعد؛ فعّل Supabase أولاً (apps/server/db/README-accounts.md).';
    return;
  }
  if (res.status === 401 || res.status === 403) {
    status.textContent = 'هذه اللوحة للمدير فقط. أعد تحميل الصفحة لتسجيل الدخول.';
    return;
  }
  if (!res.ok) {
    status.textContent = `تعذّر التحميل (${res.status}).`;
    return;
  }
  const d = await res.json() as {
    me: { email: string | null; role: string };
    profiles: Row[]; playerRecords: Row[]; games: Row[]; mistakes: Row[]; partial: boolean;
  };
  status.textContent = `مسجّل الدخول كمدير: ${d.me.email ?? ''} — ${d.profiles.length} حساباً ظاهراً`
    + (d.partial ? ' (بعض الجداول لم تُقرأ؛ تأكد أن accounts.sql شُغّل كاملاً)' : '');
  table($('profiles'), d.profiles, [
    ['email', 'البريد'], ['display_name', 'الاسم'], ['role', 'الدور'], ['created_at', 'أُنشئ'],
  ]);
  table($('records'), d.playerRecords, [
    ['owner', 'المالك'], ['game_id', 'المباراة'], ['ended_at', 'انتهت'], ['updated_at', 'حُدّثت'],
  ]);
  table($('games'), d.games, [
    ['owner', 'المالك'], ['game_id', 'المباراة'], ['result', 'النتيجة'],
    ['opponent', 'الخصم'], ['source', 'المصدر'], ['ended_at', 'انتهت'],
  ]);
  table($('mistakes'), d.mistakes, [
    ['owner', 'المالك'], ['mistake_id', 'البطاقة'], ['box', 'الصندوق'],
    ['seen', 'شوهدت'], ['due_at', 'تستحق'],
  ]);
}

$('refreshBtn').addEventListener('click', () => void load());
$('signOutBtn').addEventListener('click', () => void (async () => {
  await fetch('/api/session', { method: 'DELETE', headers: { 'x-ac-request': '1' } }).catch(() => undefined);
  location.replace('/admin');
})());
void load();
