-- شطرنج العرب: Postgres schema (Supabase). Track 6.2, data architecture.
-- Principles from the founding document:
--   * original data (games, moves, timestamps) is kept apart from derived data
--     (ratings history, analyses), and derived rows record the system version that made them;
--   * players can only read their own private data (row level security);
--   * the game server writes with the service role; browsers never write games or ratings.

create extension if not exists pgcrypto;

-- Players. id = Supabase auth user id for accounts; guests get a random id from the game server.
create table if not exists players (
  id           text primary key,
  auth_id      uuid unique references auth.users(id) on delete set null,
  name         text not null check (char_length(name) between 1 and 40),
  kind         text not null check (kind in ('guest', 'account')),
  country      text,
  created_at   timestamptz not null default now()
);

-- Current rating per category (Glicko-2). Derived, but kept current for matchmaking.
create table if not exists ratings (
  player_id    text not null references players(id) on delete cascade,
  category     text not null check (category in ('bullet', 'blitz', 'rapid', 'classical')),
  rating       double precision not null default 1500,
  rd           double precision not null default 350,
  vol          double precision not null default 0.06,
  games        integer not null default 0,
  last_at      timestamptz,
  primary key (player_id, category)
);
create index if not exists ratings_board on ratings (category, rating desc) where rd <= 110;

-- Games: original data. Moves are UCI, with the server time of each move and the clock after it.
create table if not exists games (
  id           text primary key,
  white_id     text not null references players(id),
  black_id     text not null references players(id),
  initial_ms   integer not null,
  increment_ms integer not null,
  category     text not null,
  rated        boolean not null,
  start_fen    text not null,
  moves        text[] not null,
  move_at_ms   bigint[] not null,      -- epoch ms of each move (server clock)
  clock_ms     integer[] not null,     -- mover's remaining time after each move
  result       text not null check (result in ('1-0', '0-1', '1/2-1/2', '*')),
  reason       text not null,
  started_at   timestamptz not null,
  ended_at     timestamptz not null
);
create index if not exists games_white on games (white_id, ended_at desc);
create index if not exists games_black on games (black_id, ended_at desc);

-- Rating history: derived, one row per player per rated game.
create table if not exists rating_changes (
  id           bigint generated always as identity primary key,
  player_id    text not null references players(id) on delete cascade,
  game_id      text not null references games(id) on delete cascade,
  category     text not null,
  before       double precision not null,
  after        double precision not null,
  rd           double precision not null,
  at           timestamptz not null default now()
);
create index if not exists rating_changes_player on rating_changes (player_id, category, at);

-- Analyses: derived. One report per game per analyzer version and engine build, so games can
-- be re-analysed and versions compared (doc 4.4). The report is the JSON of @arab-chess/analysis.
create table if not exists analyses (
  game_id          text not null references games(id) on delete cascade,
  analyzer_version text not null,
  engine_name      text not null,
  engine_version   text not null,
  settings         jsonb not null,
  report           jsonb not null,
  created_at       timestamptz not null default now(),
  primary key (game_id, analyzer_version, engine_version)
);

-- Mistake memory (track 5): spaced-repetition cards per player.
create table if not exists mistake_cards (
  player_id    text not null references players(id) on delete cascade,
  id           text not null,           -- game_id:ply
  card         jsonb not null,
  box          smallint not null default 1,
  due_at       timestamptz not null default now(),
  primary key (player_id, id)
);

-- Account archive: games played on the player's device (vs the computer, over the board,
-- Lichess) and their reports, moved into the account so history follows the player.
-- Original data (record) and derived data (report) are both the browser's JSON, kept as is.
create table if not exists archive (
  player_id    text not null references players(id) on delete cascade,
  game_id      text not null,
  ended_at     timestamptz not null,
  record       jsonb not null,
  report       jsonb,
  updated_at   timestamptz not null default now(),
  primary key (player_id, game_id)
);
create index if not exists archive_player on archive (player_id, ended_at desc);

-- Accounts on other sites whose ownership the player proved (Lichess sign-in, or a code placed
-- on the Chess.com profile). Imported games are kept in the account only for these usernames.
-- One external account belongs to one player.
create table if not exists external_accounts (
  player_id    text not null references players(id) on delete cascade,
  site         text not null check (site in ('lichess', 'chesscom')),
  username     text not null,           -- lower case
  verified_at  timestamptz not null default now(),
  primary key (site, username)
);
create index if not exists external_accounts_player on external_accounts (player_id);

-- Row level security: public game records and leaderboards are readable by anyone; private
-- training data only by its owner. Writes go through the game server (service role).
alter table players        enable row level security;
alter table ratings        enable row level security;
alter table games          enable row level security;
alter table rating_changes enable row level security;
alter table analyses       enable row level security;
alter table mistake_cards  enable row level security;
alter table archive        enable row level security;
alter table external_accounts enable row level security;

drop policy if exists "players are public" on players;
create policy "players are public"        on players        for select using (true);
drop policy if exists "ratings are public" on ratings;
create policy "ratings are public"        on ratings        for select using (true);
drop policy if exists "games are public" on games;
create policy "games are public"          on games          for select using (true);
drop policy if exists "rating history is public" on rating_changes;
create policy "rating history is public"  on rating_changes for select using (true);
drop policy if exists "analyses are public" on analyses;
create policy "analyses are public"       on analyses       for select using (true);
drop policy if exists "own mistake cards" on mistake_cards;
create policy "own mistake cards"         on mistake_cards  for all
  using (player_id in (select id from players where auth_id = auth.uid()))
  with check (player_id in (select id from players where auth_id = auth.uid()));
drop policy if exists "own archive" on archive;
create policy "own archive"               on archive        for select
  using (player_id in (select id from players where auth_id = auth.uid()));
drop policy if exists "own external accounts" on external_accounts;
create policy "own external accounts"     on external_accounts for select
  using (player_id in (select id from players where auth_id = auth.uid()));
