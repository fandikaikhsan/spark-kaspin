begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = public;

-- 1. Current status per item line. The POS worker (lib/sync.ts) upserts a fixed
--    payload without these columns, so sync never overwrites them.
--    Existing rows read as 'pending'.
alter table public.pos_transaction_items
  add column if not exists status text not null default 'pending'
    check (status in ('pending', 'done')),
  add column if not exists done_at timestamptz;

create index if not exists pos_transaction_items_store_status_idx
  on public.pos_transaction_items (store_id, status);

-- 2. Append-only history of every status change (kitchen analytics).
create table if not exists public.pos_item_status_events (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  transaction_code text not null,
  line_number integer not null,
  from_status text not null,
  to_status text not null,
  changed_at timestamptz not null default now(),
  foreign key (store_id, transaction_code, line_number)
    references public.pos_transaction_items (store_id, transaction_code, line_number)
    on delete cascade
);

create index if not exists pos_item_status_events_item_idx
  on public.pos_item_status_events (store_id, transaction_code, line_number, changed_at);
create index if not exists pos_item_status_events_store_time_idx
  on public.pos_item_status_events (store_id, changed_at desc);

alter table public.pos_item_status_events enable row level security;
revoke all on table public.pos_item_status_events from anon, authenticated;

-- 3. Trigger: runs only when status really changes, so the worker's upsert
--    (which never sets status) can never fire it. It sets done_at and writes
--    the history row in the same transaction as the status change.
create or replace function public.pos_item_status_change()
returns trigger language plpgsql set search_path = public as $$
begin
  new.done_at := case when new.status = 'done' then now() else null end;
  insert into public.pos_item_status_events
    (store_id, transaction_code, line_number, from_status, to_status, changed_at)
  values
    (new.store_id, new.transaction_code, new.line_number, old.status, new.status, now());
  return new;
end $$;

drop trigger if exists pos_item_status_change on public.pos_transaction_items;
create trigger pos_item_status_change
  before update of status on public.pos_transaction_items
  for each row
  when (old.status is distinct from new.status)
  execute function public.pos_item_status_change();

-- 4. Realtime on the events table only. It receives rows only on real status
--    changes, unlike the items table which the worker rewrites every sync cycle.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'pos_item_status_events'
     ) then
    alter publication supabase_realtime add table public.pos_item_status_events;
  end if;
end $$;

commit;

-- Rollback (manual, only if needed; deletes status history):
--   alter publication supabase_realtime drop table public.pos_item_status_events;
--   drop trigger if exists pos_item_status_change on public.pos_transaction_items;
--   drop function if exists public.pos_item_status_change();
--   drop table if exists public.pos_item_status_events;
--   drop index if exists public.pos_transaction_items_store_status_idx;
--   alter table public.pos_transaction_items drop column if exists done_at, drop column if exists status;
