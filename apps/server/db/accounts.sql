-- شطرنج العرب: الحسابات والأدوار (Supabase/Postgres، خطة مجانية بلا بطاقة).
-- شغّل هذا الملف مرة واحدة في Supabase ← SQL Editor. تكراره آمن (idempotent).
-- هذا الملف هو المرجع الكامل للحسابات ويشمل player_records؛ لا حاجة لتشغيل
-- player-records.sql بعده. لا تضع أي مفتاح في المستودع، ولا تستخدم service_role
-- في المتصفح أو في Cloudflare Pages إطلاقاً: الحماية هنا بـ RLS على مستوى الصف.
--
-- Arab Chess accounts & roles. Run once in Supabase SQL Editor; safe to re-run.
-- This file supersedes player-records.sql. Never put service_role in the browser
-- or in Cloudflare Pages; protection is row-level security, not the UI.
--
-- ملاحظة أسماء: جدول مباريات الحساب اسمه account_games لا games، لأن schema.sql
-- (خادم اللعب) يعرّف games بمعنى آخر (مباريات الخادم العامة). خلطهما يكسر أحدهما.
-- Note: account games live in account_games, not games — schema.sql already uses
-- games for public game-server matches with a different shape.

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text,
  display_name text check (display_name is null or char_length(display_name) between 1 and 60),
  role         text not null default 'user' check (role in ('user', 'admin')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists profiles_role on public.profiles (role);

-- هل المستخدم الحالي مدير؟ دالة security definer حتى لا تتكرر سياسات RLS على نفسها.
-- Is the caller an admin? security definer avoids RLS recursion on profiles.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- إنشاء الملف الشخصي تلقائياً عند تسجيل أي مستخدم جديد (بريد/كلمة مرور أو Google).
-- الدور الافتراضي دائماً user؛ لا طريق من العميل لمنح admin (انظر آخر الملف).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    nullif(left(coalesce(new.raw_user_meta_data ->> 'full_name',
                          new.raw_user_meta_data ->> 'name', ''), 60), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- مستخدمون سجّلوا قبل تشغيل هذا الملف.
insert into public.profiles (id, email)
select id, email from auth.users
on conflict (id) do nothing;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
revoke all on function public.touch_updated_at() from public, anon, authenticated;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

alter table public.profiles enable row level security;
revoke all on public.profiles from anon;
-- العميل يقرأ، ويعدّل اسم العرض فقط: لا insert/delete، ولا تعديل role/email أبداً
-- (صلاحيات أعمدة، فحتى المدير لا يغيّر الدور من العميل؛ التغيير من SQL فقط).
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

drop policy if exists "own profile select" on public.profiles;
create policy "own profile select" on public.profiles
  for select to authenticated using (auth.uid() = id or public.is_admin());
drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles
  for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

-- ----------------------------------------------------------- player_records
-- سجل اللاعب على جهازه (مباريات + تقارير) منقولاً إلى حسابه. كما في
-- player-records.sql، مضافاً: المدير يقرأ الكل، وحدّ حجم يمنع إساءة التخزين.
create table if not exists public.player_records (
  owner      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_id    text not null check (char_length(game_id) between 1 and 200),
  ended_at   timestamptz not null,
  record     jsonb not null,
  report     jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner, game_id)
);
create index if not exists player_records_owner on public.player_records (owner, ended_at desc);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'player_records_size') then
    alter table public.player_records
      add constraint player_records_size
      check (pg_column_size(record) < 524288
             and (report is null or pg_column_size(report) < 524288));
  end if;
end $$;

drop trigger if exists player_records_touch on public.player_records;
create trigger player_records_touch before update on public.player_records
  for each row execute function public.touch_updated_at();

alter table public.player_records enable row level security;
revoke all on public.player_records from anon;
grant select, insert, update, delete on public.player_records to authenticated;

drop policy if exists "own records select" on public.player_records;
create policy "own records select" on public.player_records
  for select to authenticated using (auth.uid() = owner or public.is_admin());
drop policy if exists "own records insert" on public.player_records;
create policy "own records insert" on public.player_records
  for insert to authenticated with check (auth.uid() = owner);
drop policy if exists "own records update" on public.player_records;
create policy "own records update" on public.player_records
  for update to authenticated using (auth.uid() = owner) with check (auth.uid() = owner);
drop policy if exists "own records delete" on public.player_records;
create policy "own records delete" on public.player_records
  for delete to authenticated using (auth.uid() = owner);

-- ------------------------------------------------------------ account_games
-- مباريات الحساب بصيغة منظمة (نتيجة/خصم/مصدر) بجانب السجل الكامل في record.
create table if not exists public.account_games (
  owner      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_id    text not null check (char_length(game_id) between 1 and 200),
  ended_at   timestamptz not null,
  result     text check (result is null or result in ('1-0', '0-1', '1/2-1/2', '*')),
  opponent   text check (opponent is null or char_length(opponent) <= 80),
  source     text not null default 'site'
             check (source in ('site', 'lichess', 'chesscom', 'import')),
  record     jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner, game_id),
  check (pg_column_size(record) < 524288)
);
create index if not exists account_games_owner on public.account_games (owner, ended_at desc);

drop trigger if exists account_games_touch on public.account_games;
create trigger account_games_touch before update on public.account_games
  for each row execute function public.touch_updated_at();

alter table public.account_games enable row level security;
revoke all on public.account_games from anon;
grant select, insert, update, delete on public.account_games to authenticated;

drop policy if exists "own games select" on public.account_games;
create policy "own games select" on public.account_games
  for select to authenticated using (auth.uid() = owner or public.is_admin());
drop policy if exists "own games insert" on public.account_games;
create policy "own games insert" on public.account_games
  for insert to authenticated with check (auth.uid() = owner);
drop policy if exists "own games update" on public.account_games;
create policy "own games update" on public.account_games
  for update to authenticated using (auth.uid() = owner) with check (auth.uid() = owner);
drop policy if exists "own games delete" on public.account_games;
create policy "own games delete" on public.account_games
  for delete to authenticated using (auth.uid() = owner);

-- ----------------------------------------------------------------- mistakes
-- بطاقات أخطاء اللاعب (ذاكرة التكرار المتباعد) في حسابه.
create table if not exists public.mistakes (
  owner      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mistake_id text not null check (char_length(mistake_id) between 1 and 300),
  game_id    text check (game_id is null or char_length(game_id) <= 200),
  fen        text check (fen is null or char_length(fen) <= 200),
  card       jsonb not null,
  box        smallint not null default 1 check (box between 1 and 10),
  seen       integer not null default 0 check (seen >= 0),
  due_at     timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner, mistake_id),
  check (pg_column_size(card) < 65536)
);
create index if not exists mistakes_owner_due on public.mistakes (owner, due_at);

drop trigger if exists mistakes_touch on public.mistakes;
create trigger mistakes_touch before update on public.mistakes
  for each row execute function public.touch_updated_at();

alter table public.mistakes enable row level security;
revoke all on public.mistakes from anon;
grant select, insert, update, delete on public.mistakes to authenticated;

drop policy if exists "own mistakes select" on public.mistakes;
create policy "own mistakes select" on public.mistakes
  for select to authenticated using (auth.uid() = owner or public.is_admin());
drop policy if exists "own mistakes insert" on public.mistakes;
create policy "own mistakes insert" on public.mistakes
  for insert to authenticated with check (auth.uid() = owner);
drop policy if exists "own mistakes update" on public.mistakes;
create policy "own mistakes update" on public.mistakes
  for update to authenticated using (auth.uid() = owner) with check (auth.uid() = owner);
drop policy if exists "own mistakes delete" on public.mistakes;
create policy "own mistakes delete" on public.mistakes
  for delete to authenticated using (auth.uid() = owner);

-- ------------------------------------------------------------ منح دور admin
-- يُمنح يدوياً من هنا فقط (SQL Editor بصلاحية مالك المشروع)، بعد أن يسجّل
-- صاحب الموقع حسابه في الموقع مرة واحدة. استبدل البريد ببريد حسابك ثم شغّل:
--
--   update public.profiles set role = 'admin'
--   where email = 'YOUR-EMAIL@example.com';
--
-- وللإلغاء: نفس الأمر بـ role = 'user'. لا يوجد أي طريق آخر لمنح الدور:
-- العميل لا يستطيع تعديل عمود role (صلاحيات الأعمدة أعلاه)، والمحفّز ينشئ
-- كل حساب جديد بدور user دائماً.
--
-- Granting admin is manual, here in the SQL Editor only, after the owner has
-- registered once on the site. Replace the email above and run it. There is
-- no other path: clients cannot update the role column, and the trigger
-- always creates new profiles as 'user'.
