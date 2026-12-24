begin;

create table if not exists public.item_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200)
);
create unique index if not exists item_categories_name_idx on public.item_categories(lower(btrim(name)));

create table if not exists public.product_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200)
);
create unique index if not exists product_categories_name_idx on public.product_categories(lower(btrim(name)));

alter table public.item_categories enable row level security;
alter table public.product_categories enable row level security;
revoke all on public.item_categories, public.product_categories from public, anon, authenticated;
grant select, insert on public.item_categories, public.product_categories to service_role;

alter table public.items add column if not exists category_id uuid references public.item_categories(id) on delete restrict;
create index if not exists items_category_idx on public.items(category_id);

-- Preserve existing Product assignments and leave the shared legacy table as the Menu category list.
insert into public.product_categories(id,name)
select c.id,c.name from public.categories c
where exists (select 1 from public.catalog_products p where p.category_id=c.id)
on conflict (id) do nothing;
alter table public.catalog_products drop constraint if exists catalog_products_category_id_fkey;
alter table public.catalog_products add constraint catalog_products_category_id_fkey
  foreign key (category_id) references public.product_categories(id) on delete restrict;

create or replace function public.save_inventory_item_with_category(p_id text,p_input jsonb)
returns text language plpgsql set search_path=public as $$
declare
  v_id text;
  v_category uuid := nullif(p_input->>'categoryId','')::uuid;
begin
  if v_category is not null and not exists (select 1 from public.item_categories where id=v_category) then
    raise exception 'Choose an existing Item category' using errcode='23514';
  end if;
  v_id := public.save_inventory_item(p_id,p_input);
  update public.items set category_id=v_category where id=v_id and category_id is distinct from v_category;
  return v_id;
end;
$$;
revoke all on function public.save_inventory_item_with_category(text,jsonb) from public, anon, authenticated;
grant execute on function public.save_inventory_item_with_category(text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
