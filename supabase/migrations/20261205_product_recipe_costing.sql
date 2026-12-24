-- Product identity categories and optional monetary recipe allowances.
-- Existing recipes keep their ingredients, yields and costs (allowance defaults off).
begin;
alter table public.catalog_products add column if not exists category_id uuid references public.categories(id) on delete restrict;
alter table public.catalog_products add column if not exists misc_cost_enabled boolean not null default false;
alter table public.catalog_products add column if not exists misc_cost_percentage numeric not null default 5 check(misc_cost_percentage between 0 and 100);

create or replace function public.save_recipe_product(p_id text,p_input jsonb)
returns text language plpgsql set search_path=public as $$
declare v_id text; v_old public.catalog_products%rowtype; v_old_lines jsonb; v_unit uuid; v_main uuid; v_yield uuid; v_units uuid[]:=array[]::uuid[]; r jsonb; n integer:=0; v_item text; v_child text; v_item_unit uuid; v_child_unit uuid; v_active boolean; v_category uuid; v_misc_enabled boolean; v_misc_percentage numeric;
begin
 -- Serialize recipe graph mutations so two concurrent saves cannot introduce a cycle.
 lock table public.catalog_products in share row exclusive mode;
 if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'units') is distinct from 'array' or jsonb_typeof(p_input->'ingredients') is distinct from 'array' then raise exception 'Product, units and ingredients are required' using errcode='22023';end if;
 v_category:=nullif(btrim(p_input->>'categoryId'),'')::uuid;
 v_misc_enabled:=coalesce((p_input->>'miscCostEnabled')::boolean,false);
 v_misc_percentage:=coalesce((p_input->>'miscCostPercentage')::numeric,5);
 if v_misc_percentage not between 0 and 100 then raise exception 'Miscellaneous cost percentage must be between 0 and 100' using errcode='23514';end if;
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
  insert into public.catalog_products(id,name,main_uom,main_unit_id,yield_qty,yield_unit_id,track_stock,notes,category_id,misc_cost_enabled,misc_cost_percentage) values(v_id,btrim(p_input->>'name'),btrim(p_input->>'baseUom'),v_main,(p_input->>'yieldQuantity')::numeric,v_yield,(p_input->>'trackStock')::boolean,coalesce(btrim(p_input->>'notes'),''),v_category,v_misc_enabled,v_misc_percentage);
 else
  update public.catalog_products set name=btrim(p_input->>'name'),main_uom=btrim(p_input->>'baseUom'),main_unit_id=v_main,yield_qty=(p_input->>'yieldQuantity')::numeric,yield_unit_id=v_yield,track_stock=(p_input->>'trackStock')::boolean,notes=coalesce(btrim(p_input->>'notes'),''),category_id=v_category,misc_cost_enabled=v_misc_enabled,misc_cost_percentage=v_misc_percentage where id=v_id;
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

revoke all on function public.save_recipe_product(text,jsonb) from public,anon,authenticated;
grant execute on function public.save_recipe_product(text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
