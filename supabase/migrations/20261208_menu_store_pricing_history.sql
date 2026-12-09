begin;

create table if not exists public.menu_store_pricing_history (
  id bigint generated always as identity primary key,
  menu_id text not null references public.menu_entries(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  changed_at timestamptz not null default clock_timestamp(),
  actor_id text not null,
  changed_by text not null,
  previous jsonb not null,
  current jsonb not null
);
create index if not exists menu_store_pricing_history_lookup
  on public.menu_store_pricing_history(menu_id,store_id,id desc);
alter table public.menu_store_pricing_history enable row level security;
revoke all on public.menu_store_pricing_history from public,anon,authenticated,service_role;
grant select,insert on public.menu_store_pricing_history to service_role;

create or replace function public.menu_store_pricing_state(p_id text)
returns jsonb language sql stable set search_path=public as $$
  select coalesce(jsonb_object_agg(store_id,channels),'{}'::jsonb)
  from (
    select stored.store_id,jsonb_object_agg(options.channel,
      coalesce(stored.channels->options.channel,jsonb_build_object(
        'price',null,'effectivePrice',case when options.channel<>'in_store' then stored.channels->'in_store'->'effectivePrice' end,
        'preTaxPrice',null,'taxRate',0,'active',false,'externalCode',null
      ))
    ) as channels
    from (
      select store_id,jsonb_object_agg(channel,details) as channels
      from public.menu_channel_snapshot(p_id) group by store_id
    ) stored
    cross join (values ('in_store'),('grabfood'),('gofood'),('shopeefood')) options(channel)
    group by stored.store_id
  ) snapshots;
$$;

create or replace function public.save_menu_store_pricing(p_id text,p_input jsonb,p_actor_id text,p_actor_name text)
returns text language plpgsql set search_path=public as $$
declare
  saved_id text;
  before_save jsonb;
  after_save jsonb;
  revision_at timestamptz;
begin
  lock table public.catalog_products in share row exclusive mode;
  lock table public.menu_entries in share row exclusive mode;
  perform 1 from public.stores s where s.id in (
    select (o->>'storeId')::uuid from jsonb_array_elements(p_input->'offerings') o
    union select store_id from public.menu_offerings where menu_id=p_id
  ) order by s.id for share;
  revision_at:=clock_timestamp();
  before_save:=public.menu_store_pricing_state(p_id);
  saved_id:=public.save_menu_with_pricing(p_id,p_input,p_actor_id,p_actor_name);
  after_save:=public.menu_store_pricing_state(saved_id);

  insert into public.menu_store_pricing_history(menu_id,store_id,changed_at,actor_id,changed_by,previous,current)
  select saved_id,branch.key::uuid,revision_at,p_actor_id,p_actor_name,baseline.details,proposed.details
  from (select jsonb_object_keys(before_save || after_save) as key) branch
  left join lateral (
    select h.current from public.menu_store_pricing_history h
    where h.menu_id=saved_id and h.store_id=branch.key::uuid order by h.id desc limit 1
  ) last_saved on true
  cross join lateral (select coalesce(last_saved.current,before_save->branch.key,'{}'::jsonb) as details) baseline
  cross join lateral (select coalesce(after_save->branch.key,'{}'::jsonb) as details) proposed
  where baseline.details is distinct from proposed.details
    and (p_input->>'pricingStoreId' is null or p_input->>'pricingStoreId'=branch.key
      or (before_save->branch.key) is distinct from (after_save->branch.key));

  if found then
    update public.menu_entries set used_at=clock_timestamp() where id=saved_id and used_at is null;
  end if;
  return saved_id;
end $$;

revoke all on function public.menu_store_pricing_state(text),public.save_menu_store_pricing(text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.menu_store_pricing_state(text),public.save_menu_store_pricing(text,jsonb,text,text) to service_role;
notify pgrst,'reload schema';
commit;
