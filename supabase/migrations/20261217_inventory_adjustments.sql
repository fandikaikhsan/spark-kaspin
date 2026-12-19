begin;

create table if not exists public.inventory_adjustments (
  id uuid primary key,
  reference_number bigint generated always as identity unique,
  store_id uuid not null references public.stores(id),
  reason text not null,
  note text not null check (length(note)<=1000),
  effective_at timestamptz not null,
  recorded_at timestamptz not null,
  actor_id text not null,
  recorded_by text not null,
  entries jsonb not null,
  request jsonb not null,
  reverses_id uuid unique references public.inventory_adjustments(id),
  check ((reason='reversal')=(reverses_id is not null))
);
alter table public.inventory_adjustments drop constraint if exists inventory_adjustments_reason_check;
alter table public.inventory_adjustments add constraint inventory_adjustments_reason_check
  check (reason in ('return_to_stock','documented_addition','waste','spoilage','expired','reversal'));
alter table public.inventory_adjustments add column if not exists posted_at timestamptz;
alter table public.inventory_adjustments add column if not exists planned_movements jsonb;
update public.inventory_adjustments set posted_at=recorded_at where posted_at is null and planned_movements is null;
alter table public.inventory_adjustments drop constraint if exists inventory_adjustments_pending_movements_check;
alter table public.inventory_adjustments add constraint inventory_adjustments_pending_movements_check
  check (posted_at is not null or (planned_movements is not null and jsonb_array_length(planned_movements)>0));
create index if not exists inventory_adjustments_due on public.inventory_adjustments(effective_at,id) where posted_at is null;
create index if not exists inventory_adjustments_store_time on public.inventory_adjustments(store_id,effective_at desc);
alter table public.inventory_adjustments enable row level security;
revoke all on public.inventory_adjustments from public,anon,authenticated,service_role;
grant select,insert on public.inventory_adjustments to service_role;
grant update(posted_at) on public.inventory_adjustments to service_role;

create table if not exists public.inventory_adjustment_reservations (
  id uuid primary key,
  reference_number bigint not null unique,
  store_id uuid not null references public.stores(id) on delete cascade,
  actor_id text not null
);
alter table public.inventory_adjustment_reservations enable row level security;
revoke all on public.inventory_adjustment_reservations from public,anon,authenticated,service_role;
grant select,insert on public.inventory_adjustment_reservations to service_role;
do $$
begin
  execute format('grant usage on sequence %s to service_role', pg_get_serial_sequence('public.inventory_adjustments','reference_number'));
end $$;

create or replace function public.reserve_inventory_adjustment(p_id uuid,p_store uuid,p_actor_id text)
returns jsonb language plpgsql set search_path=public as $$
declare v_reference bigint; v_reservation public.inventory_adjustment_reservations%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('inventory-adjustment:'||p_id::text,0));
  select * into v_reservation from public.inventory_adjustment_reservations where id=p_id;
  if found then
    if v_reservation.store_id is distinct from p_store or v_reservation.actor_id is distinct from p_actor_id then
      raise exception 'This reference belongs to a different branch or user.' using errcode='23514';
    end if;
    return jsonb_build_object('id',p_id,'referenceNumber',v_reservation.reference_number);
  end if;
  if not exists(select 1 from public.stores where id=p_store and active) then
    raise exception 'An active branch is required.' using errcode='23514';
  end if;
  if exists(select 1 from public.inventory_adjustments where id=p_id) then
    raise exception 'This adjustment ID has already been posted.' using errcode='23505';
  end if;
  v_reference := nextval(pg_get_serial_sequence('public.inventory_adjustments','reference_number'));
  insert into public.inventory_adjustment_reservations(id,reference_number,store_id,actor_id)
    values(p_id,v_reference,p_store,p_actor_id);
  return jsonb_build_object('id',p_id,'referenceNumber',v_reference);
end $$;

-- A Product is expanded with the same saved catalogue unit factors as the recipe editor.
create or replace function public.inventory_loss_ingredients(
  p_product text, p_quantity numeric, p_path text[] default '{}'::text[]
) returns table(item_id text, quantity numeric)
language plpgsql stable set search_path=public as $$
declare v_recipe jsonb; v_line jsonb; v_yield numeric; v_quantity numeric;
begin
  if p_product=any(p_path) or cardinality(p_path)>=64 then
    raise exception 'The selected Product has a circular or excessively nested recipe.' using errcode='23514';
  end if;
  v_recipe := public.product_recipe_snapshot(p_product);
  v_yield := (v_recipe->>'yieldQty')::numeric * (v_recipe->>'yieldFactor')::numeric;
  if v_yield is null or v_yield<=0 or coalesce(jsonb_array_length(v_recipe->'ingredients'),0)=0 then
    raise exception 'Product % has no usable recipe or yield.',p_product using errcode='23514';
  end if;
  for v_line in select value from jsonb_array_elements(v_recipe->'ingredients') loop
    v_quantity := (v_line->>'quantity')::numeric * (v_line->>'factor')::numeric * p_quantity / v_yield;
    if v_quantity is null or v_quantity<=0 then
      raise exception 'Product % has an invalid ingredient conversion.',p_product using errcode='23514';
    end if;
    if v_line->>'kind'='item' then
      return query select v_line->>'referenceId',v_quantity;
    else
      return query select c.item_id,c.quantity from public.inventory_loss_ingredients(
        v_line->>'referenceId',v_quantity,array_append(p_path,p_product)) c;
    end if;
  end loop;
end $$;

create or replace function public.inventory_adjustment_snapshot(p_lines jsonb,p_direction integer)
returns jsonb language plpgsql stable set search_path=public as $$
declare v_line jsonb; v_entries jsonb:='[]'; v_changes jsonb:='[]'; v_name text; v_unit text;
  v_factor numeric; v_qty numeric; v_id text; v_kind text; v_component record; v_totals jsonb;
begin
  if p_direction is null or p_direction not in (-1,1) then
    raise exception 'Choose an adjustment reason.' using errcode='23514';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Add at least one adjustment line.' using errcode='23514';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 100 then
    raise exception 'Add 1 to 100 adjustment lines.' using errcode='23514';
  end if;
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_kind := v_line->>'kind'; v_id := v_line->>'targetId'; v_qty := (v_line->>'quantity')::numeric;
    if v_qty is null or v_qty not between 0.000000001 and 1000000000000 then
      raise exception 'Enter a valid positive quantity on each line.' using errcode='23514';
    end if;
    if v_kind='item' then
      select i.name,u.name,u.conversion into v_name,v_unit,v_factor
      from public.items i join public.units u on u.item_id=i.id
      where i.id=v_id and i.is_active and u.id=(v_line->>'unitId')::uuid and u.is_active;
    elsif v_kind='product' then
      if p_direction=1 then raise exception 'Stock additions can only use raw Items.' using errcode='23514'; end if;
      select p.name,u.name,u.conversion into v_name,v_unit,v_factor
      from public.catalog_products p join public.catalog_product_units u on u.product_id=p.id
      where p.id=v_id and p.is_active and u.id=(v_line->>'unitId')::uuid and u.is_active;
    else
      raise exception 'Select a raw Item or Product.' using errcode='23514';
    end if;
    if v_factor is null or v_factor<=0 then
      raise exception 'Item, Product, or unit is unavailable. Refresh the form and check the selection.' using errcode='23514';
    end if;
    v_entries := v_entries || jsonb_build_object('kind',v_kind,'targetId',v_id,'name',v_name,'unit',v_unit,'quantity',v_qty);
    if v_kind='item' then
      v_changes := v_changes || jsonb_build_object('id',v_id,'qty',v_qty*v_factor);
    else
      for v_component in select * from public.inventory_loss_ingredients(v_id,v_qty*v_factor) loop
        v_changes := v_changes || jsonb_build_object('id',v_component.item_id,'qty',v_component.quantity);
      end loop;
    end if;
  end loop;
  select jsonb_agg(jsonb_build_object('itemId',t.id,'quantityDelta',p_direction*t.qty,'name',i.name,'unit',i.base_uom) order by t.id)
    into v_totals from (
      select x.id,sum(x.qty) as qty from jsonb_to_recordset(v_changes) x(id text,qty numeric) group by x.id
    ) t join public.items i on i.id=t.id;
  if v_totals is null or exists(select 1 from jsonb_array_elements(v_totals) line where (line->>'quantityDelta')::numeric=0)
    or exists(select 1 from jsonb_array_elements(v_changes) line where not exists(select 1 from public.items i where i.id=line->>'id')) then
    raise exception 'The adjustment could not resolve every raw Item and quantity.' using errcode='23514';
  end if;
  return jsonb_build_object('entries',v_entries,'movements',v_totals);
end $$;

create or replace function public.post_due_inventory_adjustments(p_limit integer default 200, p_id uuid default null)
returns integer language plpgsql set search_path=public as $$
declare v_entry record; v_posted_at timestamptz:=clock_timestamp(); v_posted integer:=0;
begin
  for v_entry in
    select id,store_id,effective_at,planned_movements from public.inventory_adjustments
    where posted_at is null and effective_at<=v_posted_at and (p_id is null or id=p_id)
    order by effective_at,id limit greatest(1,least(p_limit,200)) for update skip locked
  loop
    insert into public.inventory_movements(store_id,kind,source_id,item_id,item_name,main_unit,quantity_delta,effective_at,recorded_at)
      select v_entry.store_id,'adjustment',v_entry.id::text,line->>'itemId',line->>'name',line->>'unit',
        (line->>'quantityDelta')::numeric,v_entry.effective_at,v_posted_at
      from jsonb_array_elements(v_entry.planned_movements) line order by line->>'itemId';
    update public.inventory_adjustments set posted_at=v_posted_at where id=v_entry.id;
    v_posted := v_posted+1;
  end loop;
  return v_posted;
end $$;

create or replace function public.confirm_inventory_adjustment(p_input jsonb,p_actor_id text,p_actor text)
returns jsonb language plpgsql set search_path=public as $$
declare v_id uuid:=(p_input->>'id')::uuid; v_store uuid:=(p_input->>'storeId')::uuid;
  v_reason text:=p_input->>'reason'; v_note text:=coalesce(p_input->>'note','');
  v_existing public.inventory_adjustments%rowtype; v_zone text; v_effective timestamptz;
  v_recorded timestamptz:=clock_timestamp(); v_snapshot jsonb; v_reference bigint; v_direction integer; v_status text;
begin
  v_direction := case
    when v_reason in ('return_to_stock','documented_addition') then 1
    when v_reason in ('waste','spoilage','expired') then -1
  end;
  if v_id is null or v_store is null or v_direction is null or length(v_note)>1000 then
    raise exception 'Invalid inventory adjustment.' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('inventory-adjustment:'||v_id::text,0));
  select * into v_existing from public.inventory_adjustments where id=v_id;
  if found then
    if v_existing.request=p_input and v_existing.actor_id=p_actor_id then
      return jsonb_build_object('id',v_id,'referenceNumber',v_existing.reference_number,
        'status',case when v_existing.posted_at is null then 'pending' else 'posted' end);
    end if;
    raise exception 'This adjustment ID has already been confirmed.' using errcode='23505';
  end if;
  select reference_number into v_reference from public.inventory_adjustment_reservations
    where id=v_id and store_id=v_store and actor_id=p_actor_id;
  if not found then raise exception 'Create an adjustment reference for this branch before continuing.' using errcode='23514'; end if;
  select time_zone into v_zone from public.stores where id=v_store and active for share;
  if v_zone is null then raise exception 'Select an active branch.' using errcode='23514'; end if;
  v_effective := (p_input->>'occurredAt')::timestamp at time zone v_zone;
  if v_effective is null then raise exception 'Enter a scheduled time.' using errcode='23514'; end if;
  select public.inventory_adjustment_snapshot(p_input->'lines',v_direction) into v_snapshot;

  -- Keep units used in posted movements stable, as receiving and recipes do.
  perform p.id from public.catalog_products p
    where p.id in (select line->>'targetId' from jsonb_array_elements(p_input->'lines') line where line->>'kind'='product')
    order by p.id for update;
  update public.catalog_products p set used_at=v_recorded where p.used_at is null and p.id in (
    select line->>'targetId' from jsonb_array_elements(p_input->'lines') line where line->>'kind'='product'
  );
  perform i.id from public.items i
    where i.id in (select line->>'itemId' from jsonb_array_elements(v_snapshot->'movements') line)
    order by i.id for update;
  update public.items i set used_at=v_recorded where i.used_at is null and i.id in (
    select line->>'itemId' from jsonb_array_elements(v_snapshot->'movements') line
  );
  update public.catalog_product_units u set used_at=v_recorded where u.used_at is null and u.id in (
    select (line->>'unitId')::uuid from jsonb_array_elements(p_input->'lines') line where line->>'kind'='product'
    union select p.main_unit_id from public.catalog_products p where p.id in (
      select line->>'targetId' from jsonb_array_elements(p_input->'lines') line where line->>'kind'='product'
    )
  );
  update public.units u set used_at=v_recorded where u.used_at is null and u.id in (
    select (line->>'unitId')::uuid from jsonb_array_elements(p_input->'lines') line where line->>'kind'='item'
    union select i.main_unit_id from public.items i where i.id in (
      select line->>'itemId' from jsonb_array_elements(v_snapshot->'movements') line
    )
  );
  if v_snapshot is distinct from public.inventory_adjustment_snapshot(p_input->'lines',v_direction) then
    raise exception 'The catalogue changed while confirming. Check your quantities and try again.' using errcode='40001';
  end if;

  insert into public.inventory_adjustments(id,reference_number,store_id,reason,note,effective_at,recorded_at,actor_id,recorded_by,entries,request,planned_movements)
    overriding system value values(v_id,v_reference,v_store,v_reason,v_note,v_effective,v_recorded,p_actor_id,p_actor,v_snapshot->'entries',p_input,v_snapshot->'movements');
  v_status:=case when public.post_due_inventory_adjustments(1,v_id)=1 then 'posted' else 'pending' end;
  return jsonb_build_object('id',v_id,'referenceNumber',v_reference,'status',v_status);
end $$;

create or replace function public.reverse_inventory_adjustment(p_id uuid,p_original uuid,p_note text,p_actor_id text,p_actor text)
returns jsonb language plpgsql set search_path=public as $$
declare v_source public.inventory_adjustments%rowtype; v_reverse public.inventory_adjustments%rowtype;
  v_reference bigint; v_time timestamptz:=clock_timestamp();
begin
  p_note := btrim(coalesce(p_note,''));
  if length(p_note) not between 1 and 1000 then raise exception 'Enter a reason for the reversal.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('inventory-adjustment:'||p_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('inventory-adjustment-reversal:'||p_original::text,0));
  select * into v_source from public.inventory_adjustments where id=p_original;
  if not found or v_source.reverses_id is not null or v_source.posted_at is null then
    raise exception 'Select an original posted adjustment.' using errcode='23514';
  end if;
  select * into v_reverse from public.inventory_adjustments where reverses_id=p_original;
  if found then
    if v_reverse.id=p_id and v_reverse.actor_id=p_actor_id and v_reverse.note=p_note then
      return jsonb_build_object('id',v_reverse.id,'referenceNumber',v_reverse.reference_number);
    end if;
    raise exception 'This adjustment already has a reversal.' using errcode='23505';
  end if;
  insert into public.inventory_adjustments(id,store_id,reason,note,effective_at,recorded_at,actor_id,recorded_by,entries,request,reverses_id,posted_at)
    values(p_id,v_source.store_id,'reversal',p_note,v_time,v_time,p_actor_id,p_actor,v_source.entries,'{}',p_original,v_time)
    returning reference_number into v_reference;
  insert into public.inventory_movements(store_id,kind,source_id,item_id,item_name,main_unit,quantity_delta,effective_at,recorded_at)
    select store_id,'adjustment',p_id::text,item_id,item_name,main_unit,-quantity_delta,v_time,v_time
    from public.inventory_movements where store_id=v_source.store_id and kind='adjustment' and source_id=p_original::text;
  return jsonb_build_object('id',p_id,'referenceNumber',v_reference);
end $$;

create or replace view public.inventory_operations with (security_invoker=true) as
select e.*,s.name as store_name,s.location_code,s.time_zone,
  e.prefix || '-' || coalesce(s.location_code,s.id::text) || '-' || e.number as reference,
  (e.effective_at at time zone s.time_zone)::date as local_date,
  concat_ws(' ',e.prefix || '-' || coalesce(s.location_code,s.id::text) || '-' || e.number,
    e.source_id,e.source_reference,e.actor,s.name,s.location_code) as search_text
from (
  select r.store_id,'receiving'::text as kind,'R'::text as prefix,r.id::text as source_id,
    lpad(r.reference_number::text,greatest(6,length(r.reference_number::text)),'0') as number,
    'RCV-' || lpad(r.reference_number::text,greatest(6,length(r.reference_number::text)),'0') as source_reference,
    r.received_at as effective_at,r.received_at as recorded_at,r.received_by as actor,'recorded'::text as status
  from public.receivings r
  union all
  select so.store_id,'stock_opname','SO',so.id::text,
    lpad(so.reference_number::text,greatest(6,length(so.reference_number::text)),'0'),
    coalesce(so.form_snapshot->>'name','Stock opname'),coalesce(so.counted_at,so.submitted_at),so.submitted_at,so.counted_by,'count'
  from public.stock_opnames so
  union all
  select t.store_id,'sale','S',t.transaction_code,t.transaction_code,
    coalesce('#' || t.receipt_number::text,t.transaction_code),t.occurred_at,t.synced_at,'Kasirpintar','preview'
  from public.pos_transactions t
  union all
  select a.store_id,'adjustment','A',a.id::text,
    lpad(a.reference_number::text,greatest(6,length(a.reference_number::text)),'0'),
    case a.reason when 'return_to_stock' then 'Return to Stock'
      when 'documented_addition' then 'Other Documented Addition' when 'expired' then 'Expired Stock'
      else initcap(a.reason) end,a.effective_at,a.recorded_at,a.recorded_by,'posted'
  from public.inventory_adjustments a where a.posted_at is not null
) e join public.stores s on s.id=e.store_id;

create or replace view public.inventory_receiving_entries with (security_invoker=true) as
select r.store_id,s.name as store_name,s.location_code,s.time_zone,'receiving'::text as kind,
  'recorded'::text as status,r.id::text as source_id,coalesce(r.supplier,'') as source_reference,
  'RCV-'||n.number as reference,r.received_at as effective_at,r.received_at as recorded_at,r.received_by as actor,
  n.number,(r.received_at at time zone s.time_zone)::date as local_date,
  concat_ws(' ','R-'||n.number,'RCV-'||n.number,r.received_by,r.supplier,s.name,s.location_code) as search_text
from public.receivings r join public.stores s on s.id=r.store_id
cross join lateral (select lpad(r.reference_number::text,greatest(6,length(r.reference_number::text)),'0') as number) n;

create or replace view public.inventory_stock_opname_entries with (security_invoker=true) as
select so.store_id,s.name as store_name,s.location_code,s.time_zone,'stock_opname'::text as kind,
  'count'::text as status,so.id::text as source_id,coalesce(so.form_snapshot->>'name','Stock opname') as source_reference,
  'SO-'||n.number as reference,n.counted_at as effective_at,so.submitted_at as recorded_at,so.counted_by as actor,
  n.number,(n.counted_at at time zone s.time_zone)::date as local_date,
  concat_ws(' ','SO-'||n.number,so.counted_by,so.form_snapshot->>'name',s.name,s.location_code) as search_text
from public.stock_opnames so join public.stores s on s.id=so.store_id
cross join lateral (select lpad(so.reference_number::text,greatest(6,length(so.reference_number::text)),'0') as number,
  coalesce(so.counted_at,so.submitted_at) as counted_at) n;

create or replace view public.inventory_adjustment_entries with (security_invoker=true) as
select a.store_id,s.name as store_name,s.location_code,s.time_zone,'adjustment'::text as kind,
  case when a.posted_at is null then 'pending' else 'posted' end as status,a.id::text as source_id,n.reason_label as source_reference,
  'A-'||n.number as reference,a.effective_at,a.recorded_at,a.recorded_by as actor,
  n.number,(a.effective_at at time zone s.time_zone)::date as local_date,
  concat_ws(' ','A-'||n.number,a.recorded_by,n.reason_label,s.name,s.location_code) as search_text,
  a.reason as entry_reason,
  case
    when a.reason='reversal' and original.reason in ('return_to_stock','documented_addition') then 'subtraction'
    when a.reason='reversal' or a.reason in ('return_to_stock','documented_addition') then 'addition'
    else 'subtraction'
  end as entry_direction
from public.inventory_adjustments a join public.stores s on s.id=a.store_id
left join public.inventory_adjustments original on original.id=a.reverses_id
cross join lateral (select lpad(a.reference_number::text,greatest(6,length(a.reference_number::text)),'0') as number,
  case a.reason when 'return_to_stock' then 'Return to Stock' when 'documented_addition' then 'Other Documented Addition'
    when 'expired' then 'Expired Stock' else initcap(a.reason) end as reason_label) n;

revoke all on public.inventory_receiving_entries,public.inventory_stock_opname_entries,public.inventory_adjustment_entries from public,anon,authenticated;
grant select on public.inventory_receiving_entries,public.inventory_stock_opname_entries,public.inventory_adjustment_entries to service_role;

drop function if exists public.inventory_adjustment_snapshot(jsonb);
drop function if exists public.post_inventory_adjustment(jsonb,text,text,text);
revoke all on function public.reserve_inventory_adjustment(uuid,uuid,text),
  public.inventory_loss_ingredients(text,numeric,text[]),public.inventory_adjustment_snapshot(jsonb,integer),
  public.post_due_inventory_adjustments(integer,uuid),public.confirm_inventory_adjustment(jsonb,text,text),
  public.reverse_inventory_adjustment(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.reserve_inventory_adjustment(uuid,uuid,text),
  public.inventory_loss_ingredients(text,numeric,text[]),public.inventory_adjustment_snapshot(jsonb,integer),
  public.post_due_inventory_adjustments(integer,uuid),public.confirm_inventory_adjustment(jsonb,text,text),
  public.reverse_inventory_adjustment(uuid,uuid,text,text,text) to service_role;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('spark-post-inventory-adjustments', '* * * * *', 'select public.post_due_inventory_adjustments()');
notify pgrst,'reload schema';
commit;
