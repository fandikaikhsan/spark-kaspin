-- Sales catalogue: each Menu consumes exactly one recipe-only Product.
-- Availability and POS/platform identifiers are configuration; no external writes.
begin;
create table if not exists public.menu_entries (
 id text primary key default gen_random_uuid()::text check(id~'^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$'),
 name text not null check(length(btrim(name)) between 1 and 200),
 type text not null check(type in('menu','variant','addon')),
 parent_menu_id text references public.menu_entries(id) on delete restrict,
 category_id uuid references public.categories(id) on delete restrict,
 product_id text not null references public.catalog_products(id) on delete restrict,
 product_unit_id uuid not null,
 quantity numeric not null check(quantity between 0.000000001 and 1000000000000),
 selling_price numeric not null check(selling_price between 0 and 1000000000000),
 notes text not null default '' check(length(notes)<=1000),
 is_active boolean not null default true,
 used_at timestamptz,
 updated_at timestamptz not null default clock_timestamp(),
 check((type='variant' and parent_menu_id is not null) or (type<>'variant' and parent_menu_id is null)),
 check(parent_menu_id is null or parent_menu_id<>id),
 foreign key(product_id,product_unit_id) references public.catalog_product_units(product_id,id) deferrable initially deferred
);
create index if not exists menu_entries_name_idx on public.menu_entries(lower(name),id);
create index if not exists menu_entries_product_idx on public.menu_entries(product_id);
create index if not exists menu_entries_parent_idx on public.menu_entries(parent_menu_id);
create table if not exists public.menu_offerings (
 menu_id text not null references public.menu_entries(id) on delete cascade,
 store_id uuid not null references public.stores(id) on delete restrict,
 channel text not null check(channel in('in_store','grabfood','gofood','shopeefood')),
 price numeric check(price between 0 and 1000000000000),
 is_available boolean not null default true,
 external_code text check(external_code is null or (length(btrim(external_code)) between 1 and 200 and external_code=btrim(external_code) and external_code!~'^unknown-[0-9]+$')),
 primary key(menu_id,store_id,channel)
);
create unique index if not exists menu_offerings_code_idx on public.menu_offerings(store_id,channel,external_code) where external_code is not null;

create or replace function public.check_menu_entry(p_id text)
returns void language plpgsql set search_path=public as $$
declare m public.menu_entries%rowtype;
begin
 select * into m from public.menu_entries where id=p_id;if not found then return;end if;
 if m.type='variant' and not exists(select 1 from public.menu_entries where id=m.parent_menu_id and type='menu') then raise exception 'A variant must reference a main Menu entry' using errcode='23514';end if;
 if m.type<>'menu' and exists(select 1 from public.menu_entries where parent_menu_id=p_id) then raise exception 'Reassign its variants before changing the main Menu type' using errcode='23514';end if;
end $$;
create or replace function public.check_menu_entry_trigger()
returns trigger language plpgsql set search_path=public as $$
begin
 if tg_op<>'INSERT' then perform public.check_menu_entry(old.id);end if;
 if tg_op<>'DELETE' then perform public.check_menu_entry(new.id);end if;
 return null;
end $$;
drop trigger if exists menu_entries_validate on public.menu_entries;
create constraint trigger menu_entries_validate after insert or update or delete on public.menu_entries deferrable initially deferred for each row execute function public.check_menu_entry_trigger();
create or replace function public.protect_menu_entry()
returns trigger language plpgsql set search_path=public as $$
begin
 if tg_op='DELETE' then
  if old.used_at is not null then raise exception 'This Menu has references. Archive it instead.' using errcode='23503';end if;return old;
 end if;
 if new.id<>old.id then raise exception 'Menu ID cannot change' using errcode='23514';end if;
 if old.used_at is not null then new.used_at:=old.used_at;end if;
 return new;
end $$;
drop trigger if exists menu_entries_protect on public.menu_entries;
create trigger menu_entries_protect before update or delete on public.menu_entries for each row execute function public.protect_menu_entry();
drop trigger if exists menu_entries_updated on public.menu_entries;
create trigger menu_entries_updated before update on public.menu_entries for each row execute function public.touch_inventory_item();
create or replace function public.record_menu_reference()
returns trigger language plpgsql set search_path=public as $$
begin
 update public.catalog_products set used_at=coalesce(used_at,clock_timestamp()) where id=new.product_id and used_at is null;
 update public.catalog_product_units set used_at=coalesce(used_at,clock_timestamp()) where product_id=new.product_id and used_at is null and (id=new.product_unit_id or id=(select main_unit_id from public.catalog_products where id=new.product_id));
 if new.parent_menu_id is not null then
  if not exists(select 1 from public.menu_entries where id=new.parent_menu_id and type='menu') then raise exception 'A variant must reference a main Menu entry' using errcode='23514';end if;
  update public.menu_entries set used_at=coalesce(used_at,clock_timestamp()) where id=new.parent_menu_id and used_at is null;
 end if;
 return new;
end $$;
drop trigger if exists menu_entries_reference on public.menu_entries;
create trigger menu_entries_reference before insert or update on public.menu_entries for each row execute function public.record_menu_reference();
create or replace function public.record_menu_offering_reference()
returns trigger language plpgsql set search_path=public as $$
begin
 if new.external_code is not null then update public.menu_entries set used_at=coalesce(used_at,clock_timestamp()) where id=new.menu_id and used_at is null;end if;
 return new;
end $$;
drop trigger if exists menu_offerings_reference on public.menu_offerings;
create trigger menu_offerings_reference before insert or update on public.menu_offerings for each row execute function public.record_menu_offering_reference();

create or replace function public.save_menu_entry(p_id text,p_input jsonb)
returns text language plpgsql set search_path=public as $$
declare v_id text; v_old public.menu_entries%rowtype; v_product public.catalog_products%rowtype; v_unit public.catalog_product_units%rowtype; r jsonb; v_store_active boolean;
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
 select * into v_product from public.catalog_products where id=p_input->>'productId' for update;
 if not found then raise exception 'Product not found' using errcode='P0002';end if;
 if (p_input->>'productUpdatedAt')::timestamptz is distinct from v_product.updated_at then raise exception 'Product changed since it was selected' using errcode='40001';end if;
 select * into v_unit from public.catalog_product_units where product_id=v_product.id and lower(btrim(name))=lower(btrim(p_input->>'uom')) for share;
 if not found then raise exception 'Choose a unit defined on the Product' using errcode='23514';end if;
 if (not v_product.is_active or not v_unit.is_active) and (v_old.product_id is distinct from v_product.id or v_old.product_unit_id is distinct from v_unit.id) then raise exception 'Archived Products or units cannot be added to a new Menu entry' using errcode='23514';end if;
 if p_input->>'type'='variant' then
  if not exists(select 1 from public.menu_entries where id=p_input->>'parentMenuId' and type='menu' and (is_active or id=v_old.parent_menu_id)) then raise exception 'Choose an active main Menu for this variant' using errcode='23514';end if;
 end if;
 if p_id is null then
  insert into public.menu_entries(id,name,type,parent_menu_id,category_id,product_id,product_unit_id,quantity,selling_price,notes)
  values(v_id,btrim(p_input->>'name'),p_input->>'type',nullif(p_input->>'parentMenuId',''),nullif(p_input->>'categoryId','')::uuid,v_product.id,v_unit.id,(p_input->>'quantity')::numeric,(p_input->>'sellingPrice')::numeric,coalesce(btrim(p_input->>'notes'),''));
 else
  update public.menu_entries set name=btrim(p_input->>'name'),type=p_input->>'type',parent_menu_id=nullif(p_input->>'parentMenuId',''),category_id=nullif(p_input->>'categoryId','')::uuid,product_id=v_product.id,product_unit_id=v_unit.id,quantity=(p_input->>'quantity')::numeric,selling_price=(p_input->>'sellingPrice')::numeric,notes=coalesce(btrim(p_input->>'notes'),'') where id=v_id;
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
create or replace function public.set_menu_entry_active(p_id text,p_active boolean)
returns void language plpgsql set search_path=public as $$
begin
 lock table public.catalog_products in share row exclusive mode;
 lock table public.menu_entries in share row exclusive mode;
 if p_active is null then raise exception 'Choose archive status' using errcode='23514';end if;
 update public.menu_entries set is_active=p_active where id=p_id;
 if not found then raise exception 'Menu not found' using errcode='P0002';end if;
end $$;
create or replace function public.delete_menu_entry(p_id text)
returns void language plpgsql set search_path=public as $$
begin
 lock table public.catalog_products in share row exclusive mode;
 lock table public.menu_entries in share row exclusive mode;
 delete from public.menu_entries where id=p_id;
 if not found then raise exception 'Menu not found' using errcode='P0002';end if;
end $$;
alter table public.menu_entries enable row level security;
alter table public.menu_offerings enable row level security;
revoke all on public.menu_entries,public.menu_offerings from public,anon,authenticated;
grant all on public.menu_entries,public.menu_offerings to service_role;
revoke all on function public.check_menu_entry(text),public.check_menu_entry_trigger(),public.protect_menu_entry(),public.record_menu_reference(),public.record_menu_offering_reference(),public.save_menu_entry(text,jsonb),public.set_menu_entry_active(text,boolean),public.delete_menu_entry(text) from public,anon,authenticated;
grant execute on function public.check_menu_entry(text),public.check_menu_entry_trigger(),public.protect_menu_entry(),public.record_menu_reference(),public.record_menu_offering_reference(),public.save_menu_entry(text,jsonb),public.set_menu_entry_active(text,boolean),public.delete_menu_entry(text) to service_role;
notify pgrst,'reload schema';
commit;
