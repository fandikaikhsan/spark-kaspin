begin;

alter table public.menu_entries
 alter column product_id drop not null,
 alter column product_unit_id drop not null,
 add column if not exists item_id text references public.items(id) on delete restrict,
 add column if not exists item_unit_id uuid;

do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.menu_entries'::regclass and conname='menu_entries_single_source') then
  alter table public.menu_entries add constraint menu_entries_single_source check(
   (product_id is not null and product_unit_id is not null and item_id is null and item_unit_id is null)
   or (item_id is not null and item_unit_id is not null and product_id is null and product_unit_id is null)
  );
  alter table public.menu_entries add constraint menu_entries_item_unit_fkey
   foreign key(item_id,item_unit_id) references public.units(item_id,id) deferrable initially deferred;
 end if;
end $$;

create index if not exists menu_entries_item_idx on public.menu_entries(item_id) where item_id is not null;

create or replace function public.record_menu_reference()
returns trigger language plpgsql set search_path=public as $$
begin
 update public.catalog_products set used_at=coalesce(used_at,clock_timestamp()) where id=new.product_id and used_at is null;
 update public.catalog_product_units set used_at=coalesce(used_at,clock_timestamp()) where product_id=new.product_id and used_at is null and (id=new.product_unit_id or id=(select main_unit_id from public.catalog_products where id=new.product_id));
 if new.item_id is not null then
  update public.items set used_at=clock_timestamp() where id=new.item_id and used_at is null;
  update public.units set used_at=clock_timestamp() where item_id=new.item_id and used_at is null
    and (id=new.item_unit_id or id=(select main_unit_id from public.items where id=new.item_id));
 end if;
 if new.parent_menu_id is not null then
  if not exists(select 1 from public.menu_entries where id=new.parent_menu_id and type='menu') then raise exception 'A variant must reference a main Menu entry' using errcode='23514';end if;
  update public.menu_entries set used_at=coalesce(used_at,clock_timestamp()) where id=new.parent_menu_id and used_at is null;
 end if;
 return new;
end $$;

create or replace function public.save_menu_entry(p_id text,p_input jsonb)
returns text language plpgsql set search_path=public as $$
declare v_id text; v_old public.menu_entries%rowtype; v_product public.catalog_products%rowtype; v_unit public.catalog_product_units%rowtype; v_item public.items%rowtype; v_item_unit public.units%rowtype; r jsonb; v_store_active boolean;
begin
 lock table public.catalog_products in share row exclusive mode;
 lock table public.menu_entries in share row exclusive mode;
 if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'offerings') is distinct from 'array' then raise exception 'Menu details and offerings are required' using errcode='22023';end if;
 if jsonb_array_length(p_input->'offerings')>50 then raise exception 'Add no more than 50 store/channel offerings' using errcode='23514';end if;
 if p_id is null then v_id:=coalesce(nullif(btrim(p_input->>'id'),''),gen_random_uuid()::text);
 else
  select * into v_old from public.menu_entries where id=p_id for update;
  if not found then raise exception 'Menu not found' using errcode='P0002';end if;
  v_id:=p_id;
  if nullif(btrim(p_input->>'id'),'') is not null and btrim(p_input->>'id')<>p_id then raise exception 'Menu ID cannot change' using errcode='23514';end if;
  if p_input ? 'updatedAt' and (p_input->>'updatedAt')::timestamptz is distinct from v_old.updated_at then raise exception 'Menu changed since it was loaded' using errcode='40001';end if;
 end if;
 if ((p_input->>'productId') is null)=((p_input->>'itemId') is null) then
  raise exception 'Choose one Item or Product' using errcode='23514';
 end if;
 if p_input->>'itemId' is not null then
  select * into v_item from public.items where id=p_input->>'itemId' for update;
  if not found then raise exception 'Item not found' using errcode='P0002';end if;
  if (p_input->>'productUpdatedAt')::timestamptz is distinct from v_item.updated_at then raise exception 'Item changed since it was selected' using errcode='40001';end if;
  select * into v_item_unit from public.units where item_id=v_item.id and lower(btrim(name))=lower(btrim(p_input->>'uom')) for share;
  if not found then raise exception 'Choose a unit defined on the Item' using errcode='23514';end if;
  if (not v_item.is_active or not v_item_unit.is_active) and (v_old.item_id is distinct from v_item.id or v_old.item_unit_id is distinct from v_item_unit.id) then
   raise exception 'Archived Items or units cannot be added to a new Menu entry' using errcode='23514';
  end if;
 else
  select * into v_product from public.catalog_products where id=p_input->>'productId' for update;
  if not found then raise exception 'Product not found' using errcode='P0002';end if;
  if (p_input->>'productUpdatedAt')::timestamptz is distinct from v_product.updated_at then raise exception 'Product changed since it was selected' using errcode='40001';end if;
  select * into v_unit from public.catalog_product_units where product_id=v_product.id and lower(btrim(name))=lower(btrim(p_input->>'uom')) for share;
  if not found then raise exception 'Choose a unit defined on the Product' using errcode='23514';end if;
  if (not v_product.is_active or not v_unit.is_active) and (v_old.product_id is distinct from v_product.id or v_old.product_unit_id is distinct from v_unit.id) then raise exception 'Archived Products or units cannot be added to a new Menu entry' using errcode='23514';end if;
 end if;
 if p_input->>'type'='variant' then
  if not exists(select 1 from public.menu_entries where id=p_input->>'parentMenuId' and type='menu' and (is_active or id=v_old.parent_menu_id)) then raise exception 'Choose an active main Menu for this variant' using errcode='23514';end if;
 end if;
 if p_id is null then
  insert into public.menu_entries(id,name,type,parent_menu_id,category_id,product_id,product_unit_id,item_id,item_unit_id,quantity,selling_price,notes)
  values(v_id,btrim(p_input->>'name'),p_input->>'type',nullif(p_input->>'parentMenuId',''),nullif(p_input->>'categoryId','')::uuid,v_product.id,v_unit.id,v_item.id,v_item_unit.id,(p_input->>'quantity')::numeric,(p_input->>'sellingPrice')::numeric,coalesce(btrim(p_input->>'notes'),''));
 else
  update public.menu_entries set name=btrim(p_input->>'name'),type=p_input->>'type',parent_menu_id=nullif(p_input->>'parentMenuId',''),category_id=nullif(p_input->>'categoryId','')::uuid,product_id=v_product.id,product_unit_id=v_unit.id,item_id=v_item.id,item_unit_id=v_item_unit.id,quantity=(p_input->>'quantity')::numeric,selling_price=(p_input->>'sellingPrice')::numeric,notes=coalesce(btrim(p_input->>'notes'),'') where id=v_id;
  delete from public.menu_offerings where menu_id=v_id;
 end if;
 for r in select value from jsonb_array_elements(p_input->'offerings') loop
  select active into v_store_active from public.stores where id=(r->>'storeId')::uuid for share;
  if not found then raise exception 'Choose an existing store' using errcode='23514';end if;
  if not v_store_active and (r->>'isAvailable')::boolean then raise exception 'An inactive store cannot offer this Menu' using errcode='23514';end if;
  insert into public.menu_offerings(menu_id,store_id,channel,price,is_available,external_code)
  values(v_id,(r->>'storeId')::uuid,r->>'channel',(r->>'price')::numeric,(r->>'isAvailable')::boolean,nullif(btrim(r->>'externalCode'),''));
 end loop;
 perform public.check_menu_entry(v_id);return v_id;
end $$;

notify pgrst, 'reload schema';
commit;
