create table if not exists public.grabfood_store_links (
  store_id uuid primary key references public.stores(id) on delete restrict,
  external_store_id text not null unique,
  external_store_name text not null
);

create table if not exists public.grabfood_sales (
  store_id uuid not null references public.grabfood_store_links(store_id) on delete restrict,
  transaction_id text not null,
  order_id text not null,
  occurred_at timestamptz not null,
  net_sales numeric(14,2) not null check (net_sales >= 0),
  primary key (store_id, transaction_id)
);
create index if not exists grabfood_sales_period_idx on public.grabfood_sales (store_id, occurred_at, transaction_id);

create table if not exists public.grabfood_report_days (
  store_id uuid not null references public.grabfood_store_links(store_id) on delete restrict,
  report_date date not null,
  primary key (store_id, report_date)
);

alter table public.grabfood_store_links enable row level security;
alter table public.grabfood_sales enable row level security;
alter table public.grabfood_report_days enable row level security;
revoke all on public.grabfood_store_links, public.grabfood_sales, public.grabfood_report_days from public, anon, authenticated;
grant select, insert on public.grabfood_store_links, public.grabfood_sales, public.grabfood_report_days to service_role;

create or replace function public.import_grabfood_sales(p_store uuid, p_external_id text, p_external_name text, p_dates date[], p_sales jsonb)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  inserted integer;
begin
  perform 1 from stores where id = p_store and active for update;
  if not found then raise exception 'The dashboard branch is no longer active.'; end if;
  if exists (select 1 from grabfood_store_links where (store_id = p_store and external_store_id <> p_external_id)
    or (external_store_id = p_external_id and store_id <> p_store)) then
    raise exception 'This Grab store or dashboard branch is already linked to a different store.';
  end if;
  insert into grabfood_store_links (store_id, external_store_id, external_store_name)
    values (p_store, p_external_id, p_external_name) on conflict (store_id) do nothing;
  if exists (
    select 1 from jsonb_to_recordset(p_sales) r(transaction_id text, order_id text, occurred_at timestamptz, net_sales numeric)
    join grabfood_sales s on s.store_id = p_store and s.transaction_id = r.transaction_id
    where (s.order_id, s.occurred_at, s.net_sales) is distinct from (r.order_id, r.occurred_at, r.net_sales)
  ) then
    raise exception 'The report changes a previously imported transaction. The import was cancelled.';
  end if;
  insert into grabfood_sales (store_id, transaction_id, order_id, occurred_at, net_sales)
    select p_store, r.* from jsonb_to_recordset(p_sales) r(transaction_id text, order_id text, occurred_at timestamptz, net_sales numeric)
    on conflict (store_id, transaction_id) do nothing;
  get diagnostics inserted = row_count;
  insert into grabfood_report_days (store_id, report_date) select p_store, unnest(p_dates) on conflict do nothing;
  return inserted;
exception when unique_violation then
  raise exception 'This Grab store is already linked to a different branch.';
end;
$$;
revoke all on function public.import_grabfood_sales(uuid,text,text,date[],jsonb) from public, anon, authenticated;
grant execute on function public.import_grabfood_sales(uuid,text,text,date[],jsonb) to service_role;
