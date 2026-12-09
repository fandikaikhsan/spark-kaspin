-- Recipe-only Products. Legacy products/bases remain readable for old snapshots;
-- this migration never deletes test or business data.
begin;
create table if not exists public.catalog_products (
 id text primary key default gen_random_uuid()::text check(id~'^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$'),
 name text not null check(length(btrim(name)) between 1 and 200),
 main_uom text not null check(length(btrim(main_uom)) between 1 and 80),
 main_unit_id uuid not null,
 yield_qty numeric not null check(yield_qty between 0.000000001 and 1000000000000),
 yield_unit_id uuid not null,
 track_stock boolean not null default false,
 notes text not null default '' check(length(notes)<=1000),
 is_active boolean not null default true,
 used_at timestamptz,
 updated_at timestamptz not null default clock_timestamp()
);
create table if not exists public.catalog_product_units (
 id uuid primary key default gen_random_uuid(),
 product_id text not null references public.catalog_products(id) on delete cascade deferrable initially deferred,
 name text not null check(length(btrim(name)) between 1 and 80),
 conversion numeric not null check(conversion between 0.000000001 and 1000000000000),
 is_active boolean not null default true,
 used_at timestamptz,
 unique(product_id,id)
);
create unique index if not exists catalog_product_units_name_idx on public.catalog_product_units(product_id,lower(btrim(name)));
create index if not exists catalog_products_name_idx on public.catalog_products(lower(name),id);
do $$ begin
 if not exists(select 1 from pg_constraint where conname='catalog_products_main_fk') then
  alter table public.catalog_products add constraint catalog_products_main_fk foreign key(id,main_unit_id) references public.catalog_product_units(product_id,id) deferrable initially deferred;
  alter table public.catalog_products add constraint catalog_products_yield_fk foreign key(id,yield_unit_id) references public.catalog_product_units(product_id,id) deferrable initially deferred;
 end if;
end $$;
create table if not exists public.catalog_product_ingredients (
 product_id text not null references public.catalog_products(id) on delete cascade,
 position integer not null check(position between 1 and 200),
 item_id text references public.items(id) on delete restrict,
 component_product_id text references public.catalog_products(id) on delete restrict,
 item_unit_id uuid,
 component_unit_id uuid,
 quantity numeric not null check(quantity between 0.000000001 and 1000000000000),
 primary key(product_id,position),
 check((item_id is not null and item_unit_id is not null and component_product_id is null and component_unit_id is null)
    or (item_id is null and item_unit_id is null and component_product_id is not null and component_unit_id is not null)),
 check(component_product_id is null or component_product_id<>product_id),
 foreign key(item_id,item_unit_id) references public.units(item_id,id) deferrable initially deferred,
 foreign key(component_product_id,component_unit_id) references public.catalog_product_units(product_id,id) deferrable initially deferred
);
create index if not exists catalog_ingredients_item_idx on public.catalog_product_ingredients(item_id);
create index if not exists catalog_ingredients_component_idx on public.catalog_product_ingredients(component_product_id);

create or replace function public.check_recipe_product(p_id text)
returns void language plpgsql set search_path=public as $$
declare p public.catalog_products%rowtype; u record; expected numeric; n integer;
begin
 select * into p from public.catalog_products where id=p_id;
 if not found then return; end if;
 if not exists(select 1 from public.catalog_product_units where id=p.main_unit_id and product_id=p_id and name=p.main_uom and conversion=1 and is_active) then raise exception 'Main unit must be active and equal 1' using errcode='23514'; end if;
 select count(*) into n from public.catalog_product_ingredients where product_id=p_id;
 if n not between 1 and 200 then raise exception 'Every Product needs 1 to 200 ingredients' using errcode='23514';end if;
 for u in select * from public.catalog_product_units where product_id=p_id loop
  expected:=public.inventory_standard_conversion(u.name,p.main_uom);
  if expected is not null and expected<>u.conversion then raise exception 'Incorrect standard unit conversion' using errcode='23514';end if;
 end loop;
 if exists(with recursive walk(id,path,cycle) as (
  select component_product_id,array[p_id,component_product_id],component_product_id=p_id from public.catalog_product_ingredients where product_id=p_id and component_product_id is not null
  union all select r.component_product_id,w.path||r.component_product_id,r.component_product_id=any(w.path)
  from walk w join public.catalog_product_ingredients r on r.product_id=w.id where not w.cycle and r.component_product_id is not null
 ) select 1 from walk where cycle) then raise exception 'Circular recipe detected. A Product cannot contain itself directly or indirectly.' using errcode='23514';end if;
end $$;
create or replace function public.check_recipe_product_trigger()
returns trigger language plpgsql set search_path=public as $$
begin
 if tg_table_name='catalog_products' then
  if tg_op<>'INSERT' then perform public.check_recipe_product(old.id);end if;
  if tg_op<>'DELETE' then perform public.check_recipe_product(new.id);end if;
 else
  if tg_op<>'INSERT' then perform public.check_recipe_product(old.product_id);end if;
  if tg_op<>'DELETE' then perform public.check_recipe_product(new.product_id);end if;
 end if;
 return null;
end $$;
do $$ declare t text;begin
 foreach t in array array['catalog_products','catalog_product_units','catalog_product_ingredients'] loop
  execute format('drop trigger if exists validate_recipe_product on public.%I',t);
  execute format('create constraint trigger validate_recipe_product after insert or update or delete on public.%I deferrable initially deferred for each row execute function public.check_recipe_product_trigger()',t);
 end loop;
end $$;
create or replace function public.protect_recipe_product()
returns trigger language plpgsql set search_path=public as $$
begin
 if tg_op='DELETE' then
  if old.used_at is not null then raise exception 'This Product or unit has been used. Archive it instead.' using errcode='23503';end if;
  return old;
 end if;
 if old.used_at is not null then
  new.used_at:=old.used_at;
  if tg_table_name='catalog_products' then
   if new.main_uom<>old.main_uom or new.main_unit_id<>old.main_unit_id then raise exception 'Main unit is fixed after this Product is used' using errcode='23514';end if;
  else
   if new.name<>old.name or new.conversion<>old.conversion then raise exception 'Used units are fixed. Archive and define a new unit.' using errcode='23514';end if;
  end if;
 end if;
 if tg_table_name='catalog_product_units' and (to_jsonb(new)->>'product_id') is distinct from (to_jsonb(old)->>'product_id') then raise exception 'A unit cannot move to another Product' using errcode='23514';end if;
 return new;
end $$;
drop trigger if exists protect_recipe_product on public.catalog_products;
create trigger protect_recipe_product before update or delete on public.catalog_products for each row execute function public.protect_recipe_product();
drop trigger if exists protect_recipe_product_unit on public.catalog_product_units;
create trigger protect_recipe_product_unit before update or delete on public.catalog_product_units for each row execute function public.protect_recipe_product();
drop trigger if exists catalog_products_updated on public.catalog_products;
create trigger catalog_products_updated before update on public.catalog_products for each row execute function public.touch_inventory_item();

create or replace function public.record_recipe_product_reference()
returns trigger language plpgsql set search_path=public as $$
begin
 if new.item_id is not null then
  update public.items set used_at=coalesce(used_at,clock_timestamp()) where id=new.item_id and used_at is null;
  update public.units set used_at=coalesce(used_at,clock_timestamp()) where item_id=new.item_id and used_at is null and (id=new.item_unit_id or id=(select main_unit_id from public.items where id=new.item_id));
 else
  update public.catalog_products set used_at=coalesce(used_at,clock_timestamp()) where id=new.component_product_id and used_at is null;
  update public.catalog_product_units set used_at=coalesce(used_at,clock_timestamp()) where product_id=new.component_product_id and used_at is null and (id=new.component_unit_id or id=(select main_unit_id from public.catalog_products where id=new.component_product_id));
 end if;
 return new;
end $$;
drop trigger if exists record_recipe_product_reference on public.catalog_product_ingredients;
create trigger record_recipe_product_reference before insert or update on public.catalog_product_ingredients for each row execute function public.record_recipe_product_reference();

create or replace function public.save_recipe_product(p_id text,p_input jsonb)
returns text language plpgsql set search_path=public as $$
declare v_id text; v_old public.catalog_products%rowtype; v_old_lines jsonb; v_unit uuid; v_main uuid; v_yield uuid; v_units uuid[]:=array[]::uuid[]; r jsonb; n integer:=0; v_item text; v_child text; v_item_unit uuid; v_child_unit uuid; v_active boolean;
begin
 -- Serialize recipe graph mutations so two concurrent saves cannot introduce a cycle.
 lock table public.catalog_products in share row exclusive mode;
 if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'units') is distinct from 'array' or jsonb_typeof(p_input->'ingredients') is distinct from 'array' then raise exception 'Product, units and ingredients are required' using errcode='22023';end if;
 if jsonb_array_length(p_input->'units') not between 1 and 100 or jsonb_array_length(p_input->'ingredients') not between 1 and 200 then raise exception 'Define 1–100 units and 1–200 ingredients' using errcode='23514';end if;
 if p_id is null then v_id:=coalesce(nullif(btrim(p_input->>'id'),''),gen_random_uuid()::text);
 else
  select * into v_old from public.catalog_products where id=p_id for update;
  if not found then raise exception 'Product not found' using errcode='P0002';end if;
  v_id:=p_id;
  if nullif(btrim(p_input->>'id'),'') is not null and btrim(p_input->>'id')<>p_id then raise exception 'Product ID cannot change' using errcode='23514';end if;
  if p_input ? 'updatedAt' and (p_input->>'updatedAt')::timestamptz<>v_old.updated_at then raise exception 'Product changed since form loaded' using errcode='40001';end if;
  select coalesce(jsonb_agg(to_jsonb(i)),'[]') into v_old_lines from public.catalog_product_ingredients i where product_id=v_id;
 end if;
 for r in select value from jsonb_array_elements(p_input->'units') loop
  v_unit:=coalesce(nullif(r->>'id','')::uuid,gen_random_uuid());
  if exists(select 1 from public.catalog_product_units where id=v_unit and product_id<>v_id) then raise exception 'Unit belongs to another Product' using errcode='23503';end if;
  if v_unit=any(v_units) then raise exception 'Duplicate unit identity' using errcode='23514';end if;
  v_units:=array_append(v_units,v_unit);
  insert into public.catalog_product_units(id,product_id,name,conversion,is_active) values(v_unit,v_id,btrim(r->>'name'),(r->>'conversion')::numeric,(r->>'isActive')::boolean)
   on conflict(id) do update set name=excluded.name,conversion=excluded.conversion,is_active=excluded.is_active;
  if lower(btrim(r->>'name'))=lower(btrim(p_input->>'baseUom')) then
   if v_main is not null then raise exception 'Only one main unit allowed' using errcode='23514';end if;
   v_main:=v_unit;
  end if;
  if lower(btrim(r->>'name'))=lower(btrim(p_input->>'yieldUom')) then v_yield:=v_unit;end if;
 end loop;
 if v_main is null or v_yield is null then raise exception 'Main unit and yield unit must be defined on this Product' using errcode='23514';end if;
 if p_id is null then
  insert into public.catalog_products(id,name,main_uom,main_unit_id,yield_qty,yield_unit_id,track_stock,notes) values(v_id,btrim(p_input->>'name'),btrim(p_input->>'baseUom'),v_main,(p_input->>'yieldQuantity')::numeric,v_yield,(p_input->>'trackStock')::boolean,coalesce(btrim(p_input->>'notes'),''));
 else
  update public.catalog_products set name=btrim(p_input->>'name'),main_uom=btrim(p_input->>'baseUom'),main_unit_id=v_main,yield_qty=(p_input->>'yieldQuantity')::numeric,yield_unit_id=v_yield,track_stock=(p_input->>'trackStock')::boolean,notes=coalesce(btrim(p_input->>'notes'),'') where id=v_id;
  if exists(select 1 from public.catalog_product_units where product_id=v_id and not(id=any(v_units)) and used_at is not null) then raise exception 'Used units must be archived instead of deleted' using errcode='23514';end if;
  delete from public.catalog_product_units where product_id=v_id and not(id=any(v_units));
  delete from public.catalog_product_ingredients where product_id=v_id;
 end if;
 -- Lock Item definitions in a stable order against concurrent unit edits.
 perform 1 from public.items where id in(select value->>'ingredientId' from jsonb_array_elements(p_input->'ingredients') where value->>'kind'='item') order by id for update;
 for r in select value from jsonb_array_elements(p_input->'ingredients') loop
  n:=n+1;v_item:=null;v_child:=null;v_item_unit:=null;v_child_unit:=null;v_active:=null;
  if r->>'kind'='item' then
   v_item:=r->>'ingredientId';
   select u.id,(i.is_active and u.is_active) into v_item_unit,v_active from public.items i join public.units u on u.item_id=i.id where i.id=v_item and lower(btrim(u.name))=lower(btrim(r->>'uom')) for share of u;
  elsif r->>'kind'='product' then
   v_child:=r->>'ingredientId';
   select u.id,(p.is_active and u.is_active) into v_child_unit,v_active from public.catalog_products p join public.catalog_product_units u on u.product_id=p.id where p.id=v_child and lower(btrim(u.name))=lower(btrim(r->>'uom'));
  else raise exception 'Choose Item or Product ingredients' using errcode='23514';end if;
  if coalesce(v_item_unit,v_child_unit) is null then raise exception 'Choose a unit defined on the ingredient' using errcode='23514';end if;
  if not v_active and not exists(select 1 from jsonb_array_elements(coalesce(v_old_lines,'[]')) x where (x->>'item_unit_id')::uuid is not distinct from v_item_unit and (x->>'component_unit_id')::uuid is not distinct from v_child_unit) then raise exception 'Archived ingredients or units cannot be added to a new recipe line' using errcode='23514';end if;
  insert into public.catalog_product_ingredients(product_id,position,item_id,component_product_id,item_unit_id,component_unit_id,quantity) values(v_id,n,v_item,v_child,v_item_unit,v_child_unit,(r->>'quantity')::numeric);
 end loop;
 perform public.check_recipe_product(v_id);return v_id;
end $$;
create or replace function public.set_recipe_product_active(p_id text,p_active boolean)
returns void language plpgsql set search_path=public as $$
begin
 lock table public.catalog_products in share row exclusive mode;
 if p_active is null then raise exception 'Choose archive status' using errcode='23514';end if;
 update public.catalog_products set is_active=p_active where id=p_id;
 if not found then raise exception 'Product not found' using errcode='P0002';end if;
end $$;
create or replace function public.delete_recipe_product(p_id text)
returns void language plpgsql set search_path=public as $$
begin
 lock table public.catalog_products in share row exclusive mode;
 delete from public.catalog_products where id=p_id;
 if not found then raise exception 'Product not found' using errcode='P0002';end if;
end $$;
alter table public.catalog_products enable row level security;
alter table public.catalog_product_units enable row level security;
alter table public.catalog_product_ingredients enable row level security;
revoke all on public.catalog_products,public.catalog_product_units,public.catalog_product_ingredients from public,anon,authenticated;
grant all on public.catalog_products,public.catalog_product_units,public.catalog_product_ingredients to service_role;
revoke all on function public.check_recipe_product(text),public.check_recipe_product_trigger(),public.protect_recipe_product(),public.record_recipe_product_reference(),public.save_recipe_product(text,jsonb),public.set_recipe_product_active(text,boolean),public.delete_recipe_product(text) from public,anon,authenticated;
grant execute on function public.check_recipe_product(text),public.check_recipe_product_trigger(),public.protect_recipe_product(),public.record_recipe_product_reference(),public.save_recipe_product(text,jsonb),public.set_recipe_product_active(text,boolean),public.delete_recipe_product(text) to service_role;
notify pgrst,'reload schema';
commit;
