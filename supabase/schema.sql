-- Focus Hub database: run once in the Supabase SQL Editor of a new project.
-- One table holds every record (blocks, breaks, questions, days, settings, the running timer).
-- Each browser keeps its own copy and syncs changes both ways; the newest edit of a record wins.

create sequence public.records_seq;

create table public.records (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text    not null check (kind in ('block', 'break', 'question', 'day', 'settings', 'timer')),
  id         text    not null check (char_length(id) between 1 and 80),
  data       jsonb   not null default '{}'::jsonb check (pg_column_size(data) < 65536),
  deleted    boolean not null default false,  -- deletions are kept as markers so other devices learn about them
  updated_ms bigint  not null,                -- edit time set by the device; decides which version wins
  seq        bigint  not null default 0,      -- server order; devices ask for "everything after seq N"
  primary key (user_id, kind, id)
);
create index records_user_seq on public.records (user_id, seq);

-- Ignores an older edit arriving after a newer one, and stamps every write with the next seq.
create function public.records_before_write() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.updated_ms < old.updated_ms then
    return null;
  end if;
  new.seq := nextval('public.records_seq');
  return new;
end $$;
create trigger records_before_write before insert or update on public.records
  for each row execute function public.records_before_write();

-- Row-level security: a signed-in user sees and writes only their own rows. No anonymous access, no deletes.
alter table public.records enable row level security;
create policy "read own"   on public.records for select using ((select auth.uid()) = user_id);
create policy "insert own" on public.records for insert with check ((select auth.uid()) = user_id);
create policy "update own" on public.records for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.records from anon, authenticated;
grant select, insert, update on public.records to authenticated;
revoke all on sequence public.records_seq from anon, authenticated;
grant usage on sequence public.records_seq to authenticated;
