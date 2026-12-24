begin;

create table if not exists public.product_recipe_history (
  id bigint generated always as identity primary key,
  product_id text not null references public.catalog_products(id) on delete cascade,
  version integer not null check (version > 0),
  saved_at timestamptz not null default clock_timestamp(),
  actor_id text,
  saved_by text not null,
  recipe jsonb not null,
  costs jsonb,
  unique (product_id,version)
);
alter table public.product_recipe_history enable row level security;
revoke all on public.product_recipe_history from public,anon,authenticated,service_role;
grant select,insert on public.product_recipe_history to service_role;

create or replace function public.product_recipe_snapshot(p_id text)
returns jsonb language sql stable set search_path=public as $$
  select jsonb_build_object(
    'mainUnit',p.main_uom,'yieldQty',p.yield_qty,'yieldUnit',output.name,'yieldFactor',output.conversion,
    'miscEnabled',p.misc_cost_enabled,'miscPercentage',p.misc_cost_percentage,
    'ingredients',coalesce(lines.ingredients,'[]'::jsonb)
  )
  from public.catalog_products p join public.catalog_product_units output on output.id=p.yield_unit_id
  left join lateral (
    select jsonb_agg(jsonb_build_object(
      'kind',case when line.item_id is not null then 'item' else 'product' end,
      'referenceId',coalesce(line.item_id,line.component_product_id),
      'name',coalesce(item.name,component.name),
      'quantity',line.quantity,
      'unit',coalesce(item_unit.name,component_unit.name),
      'factor',coalesce(item_unit.conversion,component_unit.conversion)
    ) order by line.position) as ingredients
    from public.catalog_product_ingredients line
    left join public.items item on item.id=line.item_id
    left join public.units item_unit on item_unit.id=line.item_unit_id
    left join public.catalog_products component on component.id=line.component_product_id
    left join public.catalog_product_units component_unit on component_unit.id=line.component_unit_id
    where line.product_id=p.id
  ) lines on true
  where p.id=p_id;
$$;

create or replace function public.save_recipe_product_with_history(
  p_id text,p_input jsonb,p_actor_id text,p_actor_name text,p_costs jsonb
)
returns text language plpgsql set search_path=public as $$
declare
  saved_id text;
  before_save jsonb;
  after_save jsonb;
begin
  lock table public.catalog_products in share row exclusive mode;
  before_save:=public.product_recipe_snapshot(p_id);
  saved_id:=public.save_recipe_product(p_id,p_input);
  after_save:=public.product_recipe_snapshot(saved_id);

  if p_id is not null and before_save is not null and not exists
    (select 1 from public.product_recipe_history h where h.product_id=p_id) then
    insert into public.product_recipe_history(product_id,version,saved_by,recipe)
    values(p_id,1,'Starting snapshot',before_save);
  end if;

  if before_save is distinct from after_save then
    insert into public.product_recipe_history(product_id,version,actor_id,saved_by,recipe,costs)
    values(saved_id,1+coalesce((select max(version) from public.product_recipe_history where product_id=saved_id),0),
      p_actor_id,p_actor_name,after_save,p_costs);
  end if;
  return saved_id;
end $$;

revoke all on function public.product_recipe_snapshot(text),public.save_recipe_product_with_history(text,jsonb,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.product_recipe_snapshot(text),public.save_recipe_product_with_history(text,jsonb,text,text,jsonb) to service_role;

insert into public.product_recipe_history(product_id,version,saved_by,recipe)
select id,1,'Starting snapshot',public.product_recipe_snapshot(id)
from public.catalog_products
on conflict (product_id,version) do nothing;

notify pgrst,'reload schema';
commit;
