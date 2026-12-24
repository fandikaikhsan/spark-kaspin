begin;

alter table public.stores add column if not exists restaurant_tax_rate numeric not null default 0
  check (restaurant_tax_rate between 0 and 100);

-- Preserve the previously effective prices for existing store listings.
do $$
begin
  if to_regclass('public.menu_pricing_history') is null then
    insert into public.menu_offerings(menu_id,store_id,channel,price,is_available)
    select distinct m.id,o.store_id,'in_store',m.selling_price,false
    from public.menu_entries m join public.menu_offerings o on o.menu_id=m.id
    on conflict (menu_id,store_id,channel) do nothing;
    update public.menu_offerings o set price=m.selling_price
    from public.menu_entries m where o.menu_id=m.id and o.channel='in_store' and o.price is null;
  end if;
end $$;

create table if not exists public.menu_pricing_history (
  id bigint generated always as identity primary key,
  menu_id text not null references public.menu_entries(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  channel text not null check (channel in ('in_store','grabfood','gofood','shopeefood')),
  changed_at timestamptz not null default clock_timestamp(),
  actor_id text not null,
  changed_by text not null,
  previous jsonb,
  current jsonb
);
create index if not exists menu_pricing_history_lookup on public.menu_pricing_history(menu_id,store_id,channel,id desc);
alter table public.menu_pricing_history enable row level security;
revoke all on public.menu_pricing_history from public,anon,authenticated,service_role;
grant select,insert on public.menu_pricing_history to service_role;

create or replace function public.menu_channel_snapshot(p_id text)
returns table(store_id uuid,channel text,details jsonb)
language sql stable set search_path=public as $$
  select o.store_id,o.channel,jsonb_build_object(
    'price',o.price,'effectivePrice',coalesce(o.price,base.price),
    'preTaxPrice',case when o.channel='in_store' then round(o.price/(1+s.restaurant_tax_rate/100),2) end,
    'taxRate',case when o.channel='in_store' then s.restaurant_tax_rate else 0 end,
    'active',o.is_available,'externalCode',o.external_code
  )
  from public.menu_offerings o join public.stores s on s.id=o.store_id
  left join public.menu_offerings base
    on base.menu_id=o.menu_id and base.store_id=o.store_id and base.channel='in_store'
  where o.menu_id=p_id;
$$;

create or replace function public.save_menu_with_pricing(p_id text,p_input jsonb,p_actor_id text,p_actor_name text)
returns text language plpgsql set search_path=public as $$
declare
  saved_id text;
  previous_rows jsonb;
begin
  lock table public.catalog_products in share row exclusive mode;
  lock table public.menu_entries in share row exclusive mode;
  if not exists(select 1 from jsonb_array_elements(p_input->'offerings') o where (o->>'isAvailable')::boolean)
    then raise exception 'Keep at least one store and channel active' using errcode='23514'; end if;

  perform 1 from public.stores s where s.id in (
    select (o->>'storeId')::uuid from jsonb_array_elements(p_input->'offerings') o
    union select store_id from public.menu_offerings where menu_id=p_id
  ) order by s.id for share;
  if exists (
    select 1 from jsonb_each_text(coalesce(p_input->'taxRates','{}'::jsonb)) t
    join public.stores s on s.id::text=t.key where s.restaurant_tax_rate<>t.value::numeric
  ) then raise exception 'Store tax settings changed. Reload before saving.' using errcode='40001'; end if;

  select coalesce(jsonb_agg(to_jsonb(s)),'[]') into previous_rows from public.menu_channel_snapshot(p_id) s;
  saved_id:=public.save_menu_entry(p_id,p_input);
  if exists (
    select 1 from public.menu_channel_snapshot(saved_id)
    where (details->>'active')::boolean and details->>'effectivePrice' is null
  ) then raise exception 'Set an in-store price or an online override for every active channel' using errcode='23514'; end if;

  insert into public.menu_pricing_history(menu_id,store_id,channel,actor_id,changed_by,previous,current)
  select saved_id,coalesce(n.store_id,p.store_id),coalesce(n.channel,p.channel),p_actor_id,p_actor_name,p.details,n.details
  from jsonb_to_recordset(previous_rows) as p(store_id uuid,channel text,details jsonb)
  full join public.menu_channel_snapshot(saved_id) n using(store_id,channel)
  where p.details is distinct from n.details;
  if found then
    update public.menu_entries set used_at=clock_timestamp() where id=saved_id and used_at is null;
  end if;
  return saved_id;
end $$;

revoke all on function public.menu_channel_snapshot(text),public.save_menu_with_pricing(text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.menu_channel_snapshot(text),public.save_menu_with_pricing(text,jsonb,text,text) to service_role;
notify pgrst,'reload schema';
commit;
