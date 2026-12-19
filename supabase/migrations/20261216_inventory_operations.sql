begin;
alter table public.stores add column if not exists location_code text
  check (location_code ~ '^SKP[0-9]{3}$');
create unique index if not exists stores_location_code_key on public.stores(location_code);

update public.stores set location_code='SKP001'
where id=(select id from public.stores where location_code is null and lower(btrim(name)) in ('sarkop jatinangor','jatinangor')
  order by active desc, (lower(btrim(name))='sarkop jatinangor') desc,id limit 1)
  and not exists (select 1 from public.stores where location_code='SKP001');
update public.stores set location_code='SKP002'
where id=(select id from public.stores where location_code is null and lower(btrim(name)) in ('sarkop tanjung satu','sarkop palu','tanjung satu','palu')
  order by active desc, (lower(btrim(name))='sarkop tanjung satu') desc,id limit 1)
  and not exists (select 1 from public.stores where location_code='SKP002');
update public.stores set location_code='SKP003'
where id=(select id from public.stores where location_code is null and lower(btrim(name)) in ('sarkop bandung','bandung')
  order by active desc, (lower(btrim(name))='sarkop bandung') desc,id limit 1)
  and not exists (select 1 from public.stores where location_code='SKP003');
insert into public.stores(name,time_zone,utc_offset,active,location_code)
select 'Sarkop Bandung','Asia/Jakarta','+07:00',false,'SKP003'
where not exists (select 1 from public.stores where location_code='SKP003');

create or replace function public.protect_inventory_location_code()
returns trigger language plpgsql set search_path=public as $$
begin
  if old.location_code is not null and old.location_code is distinct from new.location_code then
    raise exception 'An assigned inventory location code is permanent' using errcode='23514';
  end if;
  return new;
end $$;
drop trigger if exists stores_protect_location_code on public.stores;
create trigger stores_protect_location_code before update of location_code on public.stores
for each row execute function public.protect_inventory_location_code();

alter table public.stock_opnames add column if not exists reference_number bigint generated always as identity;
create unique index if not exists stock_opnames_reference_number on public.stock_opnames(reference_number);

create table if not exists public.inventory_movements (
  store_id uuid not null references public.stores(id) on delete restrict,
  kind text not null check (kind in ('receiving','sale','stock_opname','adjustment','transfer')),
  source_id text not null,
  item_id text not null references public.items(id) on delete restrict,
  item_name text not null,
  main_unit text not null,
  quantity_delta numeric not null check (quantity_delta <> 0),
  effective_at timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp(),
  receiving_id uuid references public.receivings(id) on delete cascade,
  primary key (store_id,kind,source_id,item_id),
  check ((kind='receiving')=(receiving_id is not null))
);
create index if not exists inventory_movements_item_history on public.inventory_movements(store_id,item_id,effective_at);
create index if not exists inventory_movements_receiving_fk on public.inventory_movements(receiving_id) where receiving_id is not null;
alter table public.inventory_movements enable row level security;
revoke all on public.inventory_movements from public,anon,authenticated,service_role;
grant select,insert on public.inventory_movements to service_role;

create or replace function public.record_receiving_inventory_movement()
returns trigger language plpgsql set search_path=public as $$
begin
  insert into public.inventory_movements(store_id,kind,source_id,item_id,item_name,main_unit,quantity_delta,effective_at,recorded_at,receiving_id)
  select store_id,'receiving',id::text,new.item_id,new.item_name,new.base_uom,
    new.quantity * new.received_conversion,received_at,received_at,id
  from public.receivings where id=new.receiving_id
  on conflict (store_id,kind,source_id,item_id) do nothing;
  return new;
end $$;
drop trigger if exists receiving_lines_inventory_movement on public.receiving_lines;
create trigger receiving_lines_inventory_movement after insert on public.receiving_lines
for each row execute function public.record_receiving_inventory_movement();

insert into public.inventory_movements(store_id,kind,source_id,item_id,item_name,main_unit,quantity_delta,effective_at,recorded_at,receiving_id)
select r.store_id,'receiving',r.id::text,l.item_id,l.item_name,l.base_uom,
  l.quantity * l.received_conversion,r.received_at,r.received_at,r.id
from public.receivings r join public.receiving_lines l on l.receiving_id=r.id
on conflict (store_id,kind,source_id,item_id) do nothing;

create or replace view public.inventory_operations with (security_invoker=true) as
select e.*,s.name as store_name,s.location_code,s.time_zone,
  e.prefix || '-' || coalesce(s.location_code,s.id::text) || '-' || e.number as reference,
  (e.effective_at at time zone s.time_zone)::date as local_date,
  concat_ws(' ',e.prefix || '-' || coalesce(s.location_code,s.id::text) || '-' || e.number,
    e.source_id,e.source_reference,e.actor,s.name,s.location_code) as search_text
from (
  select r.store_id,'receiving'::text as kind,'R'::text as prefix,r.id::text as source_id,
    case when r.reference_number<1000000 then lpad(r.reference_number::text,6,'0') else r.reference_number::text end as number,
    'RCV-' || case when r.reference_number<1000000 then lpad(r.reference_number::text,6,'0') else r.reference_number::text end as source_reference,
    r.received_at as effective_at,r.received_at as recorded_at,r.received_by as actor,'recorded'::text as status
  from public.receivings r
  union all
  select so.store_id,'stock_opname','SO',so.id::text,
    case when so.reference_number<1000000 then lpad(so.reference_number::text,6,'0') else so.reference_number::text end,
    coalesce(so.form_snapshot->>'name','Stock opname'),coalesce(so.counted_at,so.submitted_at),so.submitted_at,so.counted_by,'count'
  from public.stock_opnames so
  union all
  select t.store_id,'sale','S',t.transaction_code,t.transaction_code,
    coalesce('#' || t.receipt_number::text,t.transaction_code),t.occurred_at,t.synced_at,'Kasirpintar','preview'
  from public.pos_transactions t
) e join public.stores s on s.id=e.store_id;
revoke all on public.inventory_operations from public,anon,authenticated;
grant select on public.inventory_operations to service_role;
revoke all on function public.record_receiving_inventory_movement(),public.protect_inventory_location_code() from public,anon,authenticated;
grant execute on function public.record_receiving_inventory_movement(),public.protect_inventory_location_code() to service_role;
notify pgrst,'reload schema';
commit;
