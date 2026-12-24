-- Typical purchasing references are configuration, not actual purchases or AVCO.
begin;
alter table public.items add column if not exists notes text;
create table if not exists public.item_purchase_references (
  item_id text not null references public.items(id) on delete cascade,
  position integer not null check(position between 1 and 50),
  supplier text not null default '' check(length(supplier)<=1000),
  unit_id uuid not null,
  quantity numeric not null check(quantity between 0.000000001 and 1000000000000),
  price numeric not null check(price between 0 and 1000000000000),
  primary key(item_id,position),
  foreign key(item_id,unit_id) references public.units(item_id,id) deferrable initially deferred
);
-- Null notes identifies the first upgrade. Preserve old combined text verbatim in
-- Notes, and retain the old purchasing context separately without changing Cost.
insert into public.item_purchase_references(item_id,position,supplier,unit_id,quantity,price)
select id,1,coalesce(supplier,''),purchase_unit_id,purchase_qty,purchase_price from public.items i
where notes is null and not exists(select 1 from public.item_purchase_references r where r.item_id=i.id);
update public.items set notes=coalesce(supplier,'') where notes is null;
set constraints all immediate;
set constraints all deferred;
alter table public.items alter column notes set default '';
alter table public.items alter column notes set not null;
alter table public.items drop constraint if exists items_notes_length;
alter table public.items add constraint items_notes_length check(length(notes)<=1000);
alter table public.item_purchase_references enable row level security;
revoke all on public.item_purchase_references from public,anon,authenticated;
grant all on public.item_purchase_references to service_role;

create or replace function public.save_inventory_item(p_id text,p_input jsonb)
returns text language plpgsql set search_path=public as $$
declare v_id text; v_old public.items%rowtype; v_main uuid; v_purchase uuid; v_base text; v_cost numeric; v_units jsonb; v_row jsonb; v_uid uuid; v_ids uuid[]:=array[]::uuid[]; v_legacy boolean; v_reference jsonb; v_reference_unit uuid; v_position integer:=0;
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
  if p_input ? 'purchasing' then
    if jsonb_typeof(p_input->'purchasing') is distinct from 'array' or jsonb_array_length(p_input->'purchasing')>50 then raise exception 'Add no more than 50 purchasing references' using errcode='23514'; end if;
    delete from public.item_purchase_references where item_id=v_id;
  end if;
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
  if p_input ? 'notes' then
    if jsonb_typeof(p_input->'notes') is distinct from 'string' then raise exception 'Notes must be text' using errcode='23514'; end if;
    update public.items set notes=btrim(p_input->>'notes') where id=v_id;
  end if;
  if p_input ? 'purchasing' then
    for v_reference in select value from jsonb_array_elements(p_input->'purchasing') loop
      select id into v_reference_unit from public.units where item_id=v_id and lower(btrim(name))=lower(btrim(v_reference->>'unitName'));
      if v_reference_unit is null then raise exception 'Choose a unit defined on this item for purchasing' using errcode='23514'; end if;
      v_position:=v_position+1;
      insert into public.item_purchase_references(item_id,position,supplier,unit_id,quantity,price)
        values(v_id,v_position,btrim(v_reference->>'supplier'),v_reference_unit,(v_reference->>'quantity')::numeric,(v_reference->>'price')::numeric);
    end loop;
  end if;
  return v_id;
end $$;


notify pgrst,'reload schema';
commit;
