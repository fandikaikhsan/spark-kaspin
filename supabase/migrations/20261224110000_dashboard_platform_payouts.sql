begin;

create table if not exists public.platform_store_links (
  store_id uuid not null references public.stores(id) on delete restrict,
  platform text not null check (platform in ('grabfood', 'gofood')),
  external_store_id text not null,
  external_store_name text not null,
  primary key (store_id, platform),
  unique (platform, external_store_id)
);

create table if not exists public.platform_payments (
  store_id uuid not null,
  platform text not null,
  transaction_id text not null,
  order_id text not null,
  occurred_at timestamptz not null,
  reported_sales numeric(14,2) not null,
  payout numeric(14,2),
  primary key (store_id, platform, transaction_id),
  foreign key (store_id, platform) references public.platform_store_links(store_id, platform) on delete restrict
);
create index if not exists platform_payments_period_idx on public.platform_payments (store_id, occurred_at, platform, transaction_id);

create table if not exists public.platform_report_days (
  store_id uuid not null,
  platform text not null,
  report_date date not null,
  primary key (store_id, platform, report_date),
  foreign key (store_id, platform) references public.platform_store_links(store_id, platform) on delete restrict
);

alter table public.platform_store_links enable row level security;
alter table public.platform_payments enable row level security;
alter table public.platform_report_days enable row level security;
revoke all on public.platform_store_links, public.platform_payments, public.platform_report_days from public, anon, authenticated;
grant select, insert on public.platform_store_links, public.platform_payments, public.platform_report_days to service_role;
grant update (payout) on public.platform_payments to service_role;

insert into public.platform_store_links (store_id, platform, external_store_id, external_store_name)
  select store_id, 'grabfood', external_store_id, external_store_name from public.grabfood_store_links on conflict do nothing;
-- Earlier GrabFood imports stored pre-fee sales. Retain their IDs and reconcile payout when the original CSV is re-imported.
insert into public.platform_payments (store_id, platform, transaction_id, order_id, occurred_at, reported_sales)
  select s.store_id, 'grabfood', s.transaction_id, s.order_id, s.occurred_at, s.net_sales
  from public.grabfood_sales s
  join public.grabfood_store_links g on g.store_id = s.store_id
  join public.platform_store_links l on l.store_id = s.store_id and l.platform = 'grabfood' and l.external_store_id = g.external_store_id
  on conflict do nothing;

create or replace function public.import_platform_payments(p_store uuid, p_platform text, p_external_id text, p_external_name text, p_dates date[], p_sales jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  inserted integer;
  updated integer;
begin
  perform 1 from stores where id = p_store and active for update;
  if not found then raise exception 'The dashboard branch is no longer active.'; end if;
  if exists (select 1 from platform_store_links where platform = p_platform
    and ((store_id = p_store and external_store_id <> p_external_id)
      or (external_store_id = p_external_id and store_id <> p_store))) then
    raise exception 'This platform account or dashboard branch is already linked to a different store.';
  end if;
  insert into platform_store_links (store_id, platform, external_store_id, external_store_name)
    values (p_store, p_platform, p_external_id, p_external_name) on conflict (store_id, platform) do nothing;
  if exists (
    select 1 from jsonb_to_recordset(p_sales) r(transaction_id text, order_id text, occurred_at timestamptz, reported_sales numeric, payout numeric)
    join platform_payments s on s.store_id = p_store and s.platform = p_platform and s.transaction_id = r.transaction_id
    where (s.order_id, s.occurred_at, s.reported_sales) is distinct from (r.order_id, r.occurred_at, r.reported_sales)
       or (s.payout is not null and s.payout is distinct from r.payout)
  ) then
    raise exception 'The report changes a previously imported transaction. The import was cancelled.';
  end if;
  update platform_payments s set payout = r.payout
    from jsonb_to_recordset(p_sales) r(transaction_id text, payout numeric)
    where s.store_id = p_store and s.platform = p_platform and s.transaction_id = r.transaction_id and s.payout is null;
  get diagnostics updated = row_count;
  insert into platform_payments (store_id, platform, transaction_id, order_id, occurred_at, reported_sales, payout)
    select p_store, p_platform, r.* from jsonb_to_recordset(p_sales) r(transaction_id text, order_id text, occurred_at timestamptz, reported_sales numeric, payout numeric)
    on conflict (store_id, platform, transaction_id) do nothing;
  get diagnostics inserted = row_count;
  insert into platform_report_days (store_id, platform, report_date) select p_store, p_platform, unnest(p_dates) on conflict do nothing;
  return jsonb_build_object('inserted', inserted, 'updated', updated);
exception when unique_violation then
  raise exception 'This platform account is already linked to a different branch.';
end;
$$;
revoke all on function public.import_platform_payments(uuid,text,text,text,date[],jsonb) from public, anon, authenticated;
grant execute on function public.import_platform_payments(uuid,text,text,text,date[],jsonb) to service_role;

commit;
