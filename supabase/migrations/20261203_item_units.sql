-- Item-owned direct conversions, manual cost, archiving and permanent usage locks.
-- Legacy purchase columns remain only as a compatibility projection for old modules.
begin;
alter table public.items add column if not exists cost numeric;
alter table public.items add column if not exists is_active boolean not null default true;
alter table public.items add column if not exists used_at timestamptz;
alter table public.items add column if not exists main_unit_id uuid;
alter table public.units add column if not exists is_active boolean not null default true;
alter table public.units add column if not exists used_at timestamptz;
update public.items i set cost=i.purchase_price/(i.purchase_qty*u.conversion)
from public.units u where u.id=i.purchase_unit_id and i.cost is null;
set constraints all immediate;
set constraints all deferred;
alter table public.items alter column cost set not null;
alter table public.items drop constraint if exists items_cost_check;
alter table public.items add constraint items_cost_check check(cost>=0 and cost<=1000000000000);
alter table public.items drop constraint if exists items_base_uom_check;
alter table public.items add constraint items_base_uom_check check(length(btrim(base_uom)) between 1 and 80);
alter table public.cogs_count_mappings drop constraint if exists cogs_count_mappings_base_uom_check;
alter table public.cogs_count_mappings add constraint cogs_count_mappings_base_uom_check check(length(btrim(base_uom)) between 1 and 80);

-- Materialize formerly implicit compatible units once, only for existing records.
-- All future choices resolve actual item-owned rows, never an implicit pack size.
insert into public.units(item_id,name,conversion)
select i.id,u.name,u.factor/b.factor from public.items i
join (values('g','mass',1::numeric),('kg','mass',1000::numeric),('ml','volume',1::numeric),('l','volume',1000::numeric),('pcs','count',1::numeric)) b(name,dimension,factor) on b.name=i.base_uom
join (values('g','mass',1::numeric),('kg','mass',1000::numeric),('ml','volume',1::numeric),('l','volume',1000::numeric),('pcs','count',1::numeric)) u(name,dimension,factor) on u.dimension=b.dimension
where i.main_unit_id is null and not exists(select 1 from public.units x where x.item_id=i.id and lower(btrim(x.name))=u.name);
insert into public.units(item_id,name,conversion)
select i.id,i.base_uom,1 from public.items i where not exists(select 1 from public.units u where u.item_id=i.id and lower(btrim(u.name))=lower(btrim(i.base_uom)));
update public.items i set main_unit_id=u.id from public.units u where u.item_id=i.id and lower(btrim(u.name))=lower(btrim(i.base_uom)) and i.main_unit_id is null;
set constraints all immediate;
set constraints all deferred;
alter table public.items alter column main_unit_id set not null;
do $$ begin
  if not exists(select 1 from pg_constraint where conname='items_main_unit_fk' and conrelid='public.items'::regclass) then
    alter table public.items add constraint items_main_unit_fk foreign key(id,main_unit_id) references public.units(item_id,id) deferrable initially deferred;
  end if;
end $$;

-- A recipe keeps the stable row identity as well as its readable unit label.
alter table public.recipe_ingredients add column if not exists unit_id uuid references public.units(id) on delete restrict;
update public.recipe_ingredients r set unit_id=u.id from public.units u where u.item_id=r.item_id and lower(btrim(u.name))=lower(btrim(r.uom)) and r.unit_id is null;
set constraints all immediate;
set constraints all deferred;
alter table public.receiving_lines add column if not exists received_unit_id uuid references public.units(id) on delete restrict;
update public.receiving_lines r set received_unit_id=u.id from public.units u where u.item_id=r.item_id and lower(btrim(u.name))=lower(btrim(r.received_uom)) and r.received_unit_id is null;

-- Backfill usage, including stock-form references and historical snapshots. It is
-- deliberately never cleared when a recipe is later edited or removed.
do $$ declare t text; begin
  foreach t in array array['recipe_ingredients','receiving_lines','stock_opname_lines','stock_opname_form_fields','cogs_count_mappings'] loop
    execute format('update public.items i set used_at=coalesce(i.used_at,clock_timestamp()) where exists(select 1 from public.%I r where r.item_id=i.id)',t);
  end loop;
end $$;
update public.units u set used_at=coalesce(u.used_at,clock_timestamp()) where
exists(select 1 from public.items i where i.main_unit_id=u.id and i.used_at is not null)
or exists(select 1 from public.recipe_ingredients r where r.unit_id=u.id)
or exists(select 1 from public.receiving_lines r where r.received_unit_id=u.id or r.purchase_unit_id=u.id)
or exists(select 1 from public.stock_opname_lines r where r.item_id=u.item_id and lower(btrim(r.uom))=lower(btrim(u.name)))
or exists(select 1 from public.stock_opname_form_fields r where r.item_id=u.item_id and lower(btrim(r.uom))=lower(btrim(u.name)));

create or replace function public.inventory_standard_conversion(p_name text,p_base text)
returns numeric language plpgsql immutable set search_path=public as $$
declare v_source record; v_base record;
begin
  select * into v_source from (values('g','mass',1::numeric),('kg','mass',1000::numeric),('ml','volume',1::numeric),('l','volume',1000::numeric),('pcs','count',1::numeric)) u(name,dimension,factor) where name=lower(btrim(p_name));
  if not found then return null; end if;
  select * into v_base from (values('g','mass',1::numeric),('kg','mass',1000::numeric),('ml','volume',1::numeric),('l','volume',1000::numeric),('pcs','count',1::numeric)) u(name,dimension,factor) where name=lower(btrim(p_base));
  if not found then return null; end if;
  if v_source.dimension<>v_base.dimension then raise exception 'Incompatible standard units. Use a descriptive item-specific unit.' using errcode='23514'; end if;
  return v_source.factor/v_base.factor;
end $$;

create or replace function public.base_ingredient_factor(p_item text,p_uom text)
returns numeric language plpgsql stable set search_path=public as $$
declare v_factor numeric;
begin
  select conversion into v_factor from public.units where item_id=p_item and lower(btrim(name))=lower(btrim(p_uom));
  if not found then raise exception 'Define the ingredient unit on its Item first' using errcode='23514'; end if;
  return v_factor;
end $$;

create or replace function public.validate_inventory_units()
returns trigger language plpgsql set search_path=public as $$
declare v_id text; v_item public.items%rowtype; v_unit record; v_expected numeric;
begin
  if tg_table_name='items' then v_id:=new.id; else v_id:=new.item_id; end if;
  select * into v_item from public.items where id=v_id;
  if not found then return null; end if;
  if not exists(select 1 from public.units where id=v_item.main_unit_id and item_id=v_id and name=v_item.base_uom and conversion=1 and is_active) then
    raise exception 'Main unit must be active, match its item, and equal 1' using errcode='23514';
  end if;
  for v_unit in select name,conversion from public.units where item_id=v_id loop
    v_expected:=public.inventory_standard_conversion(v_unit.name,v_item.base_uom);
    if v_expected is not null and v_unit.conversion<>v_expected then raise exception 'Incorrect standard unit conversion' using errcode='23514'; end if;
  end loop;
  return null;
end $$;

create or replace function public.protect_inventory_definition()
returns trigger language plpgsql set search_path=public as $$
begin
  if tg_table_name='items' then
    if tg_op='DELETE' and old.used_at is not null then raise exception 'This item has been used. Archive it instead.' using errcode='23503'; end if;
    if tg_op='UPDATE' then
      if old.used_at is not null and (new.base_uom is distinct from old.base_uom or new.main_unit_id is distinct from old.main_unit_id) then raise exception 'Main unit is fixed after this item is used.' using errcode='23514'; end if;
      if old.used_at is not null then new.used_at:=old.used_at; end if;
    end if;
  else
    if tg_op='DELETE' and old.used_at is not null then raise exception 'This unit has been used. Archive it instead.' using errcode='23503'; end if;
    if tg_op='UPDATE' then
      if new.item_id<>old.item_id then raise exception 'A unit cannot move to another item.' using errcode='23514'; end if;
      if old.used_at is not null and (new.name is distinct from old.name or new.conversion<>old.conversion) then raise exception 'Used units are fixed. Archive this unit and add a new definition.' using errcode='23514'; end if;
      if old.used_at is not null then new.used_at:=old.used_at; end if;
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create or replace function public.touch_inventory_item()
returns trigger language plpgsql set search_path=public as $$
begin
  -- First-use bookkeeping changes no name, cost or conversion. Do not invalidate
  -- every employee's open receiving form just because another receipt arrived.
  if tg_table_name='items' and (to_jsonb(new)->>'used_at') is distinct from (to_jsonb(old)->>'used_at')
    and (to_jsonb(new)-'used_at'-'updated_at')=(to_jsonb(old)-'used_at'-'updated_at') then
    new.updated_at:=old.updated_at;
  else new.updated_at:=clock_timestamp(); end if;
  return new;
end $$;
drop trigger if exists items_protect_definition on public.items;
create trigger items_protect_definition before update or delete on public.items for each row execute function public.protect_inventory_definition();
drop trigger if exists units_protect_definition on public.units;
create trigger units_protect_definition before update or delete on public.units for each row execute function public.protect_inventory_definition();

create or replace function public.record_inventory_reference()
returns trigger language plpgsql set search_path=public as $$
declare v_row jsonb:=to_jsonb(new); v_item text; v_name text; v_unit uuid;
begin
  v_item:=v_row->>'item_id';
  if v_item is null then return new; end if;
  -- Serialize reference creation with item edits, including conversion changes.
  update public.items set used_at=coalesce(used_at,clock_timestamp()) where id=v_item and used_at is null;
  perform 1 from public.items where id=v_item for share;
  v_name:=coalesce(v_row->>'received_uom',v_row->>'uom');
  select id into v_unit from public.units where item_id=v_item and lower(btrim(name))=lower(btrim(v_name));
  if tg_table_name='recipe_ingredients' then
    if v_unit is null then raise exception 'Define the recipe unit on its Item first' using errcode='23514'; end if;
    new.unit_id:=v_unit;
  elsif tg_table_name='receiving_lines' then new.received_unit_id:=v_unit;
  end if;
  update public.units set used_at=coalesce(used_at,clock_timestamp()) where item_id=v_item and used_at is null and
    (id=v_unit or id=(select main_unit_id from public.items where id=v_item) or id::text=v_row->>'purchase_unit_id');
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['recipe_ingredients','receiving_lines','stock_opname_lines','stock_opname_form_fields','cogs_count_mappings'] loop
    execute format('drop trigger if exists record_inventory_reference on public.%I',t);
    execute format('create trigger record_inventory_reference before insert or update on public.%I for each row execute function public.record_inventory_reference()',t);
  end loop;
end $$;

create or replace function public.save_inventory_item(p_id text,p_input jsonb)
returns text language plpgsql set search_path=public as $$
declare v_id text; v_old public.items%rowtype; v_main uuid; v_purchase uuid; v_base text; v_cost numeric; v_units jsonb; v_row jsonb; v_uid uuid; v_ids uuid[]:=array[]::uuid[]; v_legacy boolean;
begin
  if jsonb_typeof(p_input) is distinct from 'object' then raise exception 'Item details must be an object' using errcode='22023'; end if;
  v_legacy:=not(p_input ? 'cost');
  v_base:=btrim(p_input->>'baseUom');
  if v_legacy then
    v_cost:=(p_input->>'purchasePrice')::numeric/((p_input->>'purchaseQuantity')::numeric*(p_input->>'purchaseConversion')::numeric);
  else v_cost:=(p_input->>'cost')::numeric; end if;
  if p_id is not null then
    select * into v_old from public.items where id=p_id for update;
    if not found then raise exception 'Item not found' using errcode='P0002'; end if;
    if nullif(btrim(p_input->>'id'),'') is not null and btrim(p_input->>'id')<>p_id then raise exception 'Item ID cannot change.' using errcode='22023'; end if;
    if p_input ? 'updatedAt' and (p_input->>'updatedAt')::timestamptz<>v_old.updated_at then raise exception 'Item changed since it was loaded' using errcode='40001'; end if;
    v_id:=p_id;
  else v_id:=coalesce(nullif(btrim(p_input->>'id'),''),gen_random_uuid()::text); end if;
  if v_legacy then
    v_purchase:=coalesce(v_old.purchase_unit_id,gen_random_uuid());
    v_units:=jsonb_build_array(jsonb_build_object('id',v_purchase,'name',btrim(p_input->>'purchaseUnitName'),'conversion',(p_input->>'purchaseConversion')::numeric,'isActive',true));
    if lower(btrim(p_input->>'purchaseUnitName'))<>lower(v_base) then
      v_units:=v_units||jsonb_build_array(jsonb_build_object('name',v_base,'conversion',1,'isActive',true));
    end if;
  else v_units:=p_input->'units'; end if;
  if jsonb_typeof(v_units) is distinct from 'array' or jsonb_array_length(v_units) not between 1 and 100 then raise exception 'Define 1 to 100 units' using errcode='23514'; end if;
  for v_row in select value from jsonb_array_elements(v_units) loop
    v_uid:=nullif(v_row->>'id','')::uuid;
    if v_uid is null then
      -- Reuse the main row when legacy callers omit its stable ID.
      if v_legacy then select id into v_uid from public.units where item_id=v_id and lower(btrim(name))=lower(btrim(v_row->>'name')); end if;
      v_uid:=coalesce(v_uid,gen_random_uuid());
    elsif exists(select 1 from public.units where id=v_uid and item_id<>v_id) then raise exception 'Unit belongs to another item' using errcode='23503'; end if;
    if v_uid=any(v_ids) then raise exception 'Duplicate unit ID' using errcode='23514'; end if;
    v_ids:=array_append(v_ids,v_uid);
    if lower(btrim(v_row->>'name'))=lower(v_base) then
      if v_main is not null then raise exception 'Only one main unit allowed' using errcode='23514'; end if;
      v_main:=v_uid;
      if (v_row->>'conversion')::numeric<>1 or (v_row->>'isActive')::boolean is not true then raise exception 'Main unit must be active and equal 1' using errcode='23514'; end if;
    end if;
    -- Items/units use deferred FKs, so the item is inserted below in this RPC.
    insert into public.units(id,item_id,name,conversion,is_active)
      values(v_uid,v_id,case when lower(btrim(v_row->>'name'))=lower(v_base) then v_base else btrim(v_row->>'name') end,(v_row->>'conversion')::numeric,(v_row->>'isActive')::boolean)
    on conflict(id) do update set name=excluded.name,conversion=excluded.conversion,is_active=excluded.is_active;
  end loop;
  if v_main is null then raise exception 'Main unit is required' using errcode='23514'; end if;
  -- Preserve the old default receipt unit while it remains active. It is not a
  -- second conversion definition; it points to the same item-owned units table.
  v_purchase:=coalesce(v_purchase,case when exists(select 1 from public.units where id=v_old.purchase_unit_id and is_active and id=any(v_ids)) then v_old.purchase_unit_id else v_main end);
  if p_id is null then
    insert into public.items(id,name,base_uom,cost,purchase_price,purchase_qty,purchase_unit_id,main_unit_id,supplier)
      values(v_id,btrim(p_input->>'name'),v_base,v_cost,case when v_legacy then (p_input->>'purchasePrice')::numeric else v_cost end,case when v_legacy then (p_input->>'purchaseQuantity')::numeric else 1 end,v_purchase,v_main,nullif(btrim(p_input->>'supplier'),''));
  else
    update public.items set name=btrim(p_input->>'name'),supplier=nullif(btrim(p_input->>'supplier'),''),base_uom=v_base,cost=v_cost,main_unit_id=v_main,purchase_unit_id=v_purchase,
      purchase_qty=case when v_legacy then (p_input->>'purchaseQuantity')::numeric else 1 end,
      purchase_price=case when v_legacy then (p_input->>'purchasePrice')::numeric else v_cost*(select conversion from public.units where id=v_purchase) end where id=v_id;
    if not v_legacy then
      if exists(select 1 from public.units where item_id=v_id and not(id=any(v_ids)) and used_at is not null) then raise exception 'Used units must remain in the table. Archive them instead.' using errcode='23514'; end if;
      delete from public.units where item_id=v_id and not(id=any(v_ids));
    end if;
  end if;
  return v_id;
end $$;

-- Permit atomic item/unit creation regardless of insertion order.
set constraints all immediate;
set constraints all deferred;
alter table public.units drop constraint if exists units_item_id_fkey;
alter table public.units add constraint units_item_id_fkey foreign key(item_id) references public.items(id) on delete cascade deferrable initially deferred;

create or replace function public.set_inventory_item_active(p_id text,p_active boolean)
returns void language plpgsql set search_path=public as $$
begin
  if p_active is null then raise exception 'Choose an archive status' using errcode='22023'; end if;
  update public.items set is_active=p_active where id=p_id;
  if not found then raise exception 'Item not found' using errcode='P0002'; end if;
end $$;

-- Receiving uses exactly the units configured on the item. Preserve idempotent
-- replay and all existing quantity/conversion snapshots, including old receipts.
create or replace function public.submit_receiving(p_id uuid,p_store uuid,p_receiver text,p_submitted_by text,p_lines jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare v_inserted uuid; v_previous public.receivings%rowtype; v_existing jsonb; v_request jsonb; v_row record; v_item record; v_unit record; v_uom text;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Items required' using errcode='22023'; end if;
  if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Add 1 to 100 items' using errcode='23514'; end if;
  perform 1 from public.stores where id=p_store and active=true for share;
  if not found then raise exception 'Active store required' using errcode='23514'; end if;
  insert into public.receivings(id,store_id,received_by,submitted_by) values(p_id,p_store,p_receiver,p_submitted_by) on conflict(id) do nothing returning id into v_inserted;
  if v_inserted is null then
    select * into v_previous from public.receivings where id=p_id for update;
    select jsonb_agg(jsonb_build_object('item',item_id,'qty',quantity,'revision',item_updated_at,'uom',lower(received_uom)) order by item_id) into v_existing from public.receiving_lines where receiving_id=p_id;
    select jsonb_agg(jsonb_build_object('item',l.value->>'itemId','qty',(l.value->>'quantity')::numeric,'revision',(l.value->>'itemUpdatedAt')::timestamptz,'uom',lower(btrim(coalesce(l.value->>'uom',s.received_uom)))) order by l.value->>'itemId')
      into v_request from jsonb_array_elements(p_lines) l(value) left join public.receiving_lines s on s.receiving_id=p_id and s.item_id=l.value->>'itemId';
    if v_previous.store_id=p_store and v_previous.received_by=p_receiver and v_previous.submitted_by=p_submitted_by and v_existing=v_request then return jsonb_build_object('id',p_id,'replayed',true); end if;
    raise exception 'Receiving ID already used with different items' using errcode='23505';
  end if;
  for v_row in select value,ordinality from jsonb_array_elements(p_lines) with ordinality order by value->>'itemId' loop
    select i.*,u.name as unit_name,u.conversion into v_item from public.items i join public.units u on u.item_id=i.id and u.id=i.purchase_unit_id where i.id=v_row.value->>'itemId' and i.is_active for update of i;
    if not found then raise exception 'Existing active item required' using errcode='P0002'; end if;
    if (v_row.value->>'itemUpdatedAt')::timestamptz is distinct from v_item.updated_at then raise exception 'Item changed since form was loaded' using errcode='40001'; end if;
    v_uom:=btrim(coalesce(v_row.value->>'uom',v_item.unit_name));
    select * into v_unit from public.units where item_id=v_item.id and lower(btrim(name))=lower(v_uom) and is_active for share;
    if not found then raise exception 'Define an active receiving unit on the Item first' using errcode='23514'; end if;
    insert into public.receiving_lines(receiving_id,line_number,item_id,quantity,item_name,purchase_unit_id,purchase_unit_name,base_uom,purchase_conversion,item_updated_at,received_uom,received_conversion,received_unit_id)
      values(p_id,v_row.ordinality,v_item.id,(v_row.value->>'quantity')::numeric,v_item.name,v_item.purchase_unit_id,v_item.unit_name,v_item.base_uom,v_item.conversion,v_item.updated_at,v_unit.name,v_unit.conversion,v_unit.id);
  end loop;
  perform public.validate_receiving(p_id);
  return jsonb_build_object('id',p_id,'replayed',false);
end $$;

revoke all on function public.set_inventory_item_active(text,boolean),public.protect_inventory_definition(),public.record_inventory_reference() from public,anon,authenticated;
grant execute on function public.set_inventory_item_active(text,boolean),public.protect_inventory_definition(),public.record_inventory_reference() to service_role;
notify pgrst,'reload schema';
commit;
