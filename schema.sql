-- Run this once in the Supabase SQL editor.
create table if not exists public.items (
  user_id    uuid        not null default auth.uid() references auth.users on delete cascade,
  id         text        not null,
  kind       text        not null,
  data       jsonb       not null default '{}',
  deleted    boolean     not null default false,
  updated_at timestamptz not null,
  server_ts  timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists items_user_ts on public.items (user_id, server_ts);

-- Each signed-in person can only see and change their own rows.
alter table public.items enable row level security;
drop policy if exists "own items" on public.items;
create policy "own items" on public.items for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Stamp every write with the server's clock so devices can ask "what changed since I last looked?"
create or replace function public.items_stamp() returns trigger language plpgsql as $$
begin new.server_ts := now(); return new; end $$;
drop trigger if exists items_stamp on public.items;
create trigger items_stamp before insert or update on public.items
  for each row execute function public.items_stamp();
