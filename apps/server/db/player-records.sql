-- شطرنج العرب: سجلات اللاعبين في الحساب (Supabase، خطة مجانية بلا بطاقة).
-- ملاحظة: accounts.sql في نفس المجلد هو المرجع الكامل الآن (profiles والأدوار
-- وplayer_records وaccount_games وmistakes)؛ شغّله هو بدل هذا الملف. هذا
-- الملف باقٍ لمن شغّله سابقاً، وتشغيل accounts.sql بعده آمن ويكمل الباقي.
-- كل مستخدم يرى سجله فقط: الحماية بقواعد RLS على مستوى الصف، لا بالواجهة.

create table if not exists public.player_records (
  owner     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_id   text not null,
  ended_at  timestamptz not null,
  record    jsonb not null,
  report    jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner, game_id)
);
create index if not exists player_records_owner on public.player_records (owner, ended_at desc);

alter table public.player_records enable row level security;

-- لا وصول مجهولاً إطلاقاً؛ المالك وحده يقرأ ويكتب ويحذف سجله.
revoke all on public.player_records from anon;
grant select, insert, update, delete on public.player_records to authenticated;

drop policy if exists "own records select" on public.player_records;
create policy "own records select" on public.player_records
  for select to authenticated using (auth.uid() = owner);
drop policy if exists "own records insert" on public.player_records;
create policy "own records insert" on public.player_records
  for insert to authenticated with check (auth.uid() = owner);
drop policy if exists "own records update" on public.player_records;
create policy "own records update" on public.player_records
  for update to authenticated using (auth.uid() = owner) with check (auth.uid() = owner);
drop policy if exists "own records delete" on public.player_records;
create policy "own records delete" on public.player_records
  for delete to authenticated using (auth.uid() = owner);
