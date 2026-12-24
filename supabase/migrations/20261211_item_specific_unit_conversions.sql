begin;

-- Contextual factors such as ml per egg are supplied on the item itself.
create or replace function public.inventory_standard_conversion(p_name text, p_base text, p_allow_item_specific boolean)
returns numeric language plpgsql immutable set search_path=public as $$
declare
  v_source record;
  v_base record;
begin
  select * into v_source from (values ('g','mass',1::numeric),('kg','mass',1000::numeric),('ml','volume',1::numeric),('l','volume',1000::numeric),('pcs','count',1::numeric)) u(name,dimension,factor) where name=lower(btrim(p_name));
  if not found then return null; end if;
  select * into v_base from (values ('g','mass',1::numeric),('kg','mass',1000::numeric),('ml','volume',1::numeric),('l','volume',1000::numeric),('pcs','count',1::numeric)) u(name,dimension,factor) where name=lower(btrim(p_base));
  if not found then return null; end if;
  if v_source.dimension <> v_base.dimension then
    if p_allow_item_specific then return null; end if;
    raise exception 'Incompatible standard units. Use a descriptive item-specific unit.' using errcode='23514';
  end if;
  return v_source.factor / v_base.factor;
end $$;

revoke all on function public.inventory_standard_conversion(text,text,boolean) from public, anon, authenticated;
grant execute on function public.inventory_standard_conversion(text,text,boolean) to service_role;

create or replace function public.inventory_standard_conversion(p_name text, p_base text)
returns numeric language sql immutable set search_path=public as $$
  select public.inventory_standard_conversion(p_name, p_base, false);
$$;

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
    v_expected:=public.inventory_standard_conversion(v_unit.name,v_item.base_uom,true);
    if v_expected is not null and v_unit.conversion<>v_expected then raise exception 'Incorrect standard unit conversion' using errcode='23514'; end if;
  end loop;
  return null;
end $$;

commit;
