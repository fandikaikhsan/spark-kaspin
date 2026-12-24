begin;
do $$
declare
  branch uuid;
  other_branch uuid;
  product_id text;
  menu_id text;
  revision timestamptz;
  payload jsonb;
begin
  select id into branch from stores where active limit 1;
  update stores set restaurant_tax_rate=10 where id=branch;
  perform public.save_inventory_item(null,'{"id":"QA-CHANNEL-RAW","name":"Pricing raw","baseUom":"g","cost":80,"units":[{"name":"g","conversion":1,"isActive":true}]}');
  product_id:=public.save_recipe_product(null,'{"id":"QA-CHANNEL-PRODUCT","name":"Pricing dish","baseUom":"porsi","yieldQuantity":1,"yieldUom":"porsi","trackStock":false,"notes":"","units":[{"name":"porsi","conversion":1,"isActive":true}],"ingredients":[{"kind":"item","ingredientId":"QA-CHANNEL-RAW","quantity":100,"uom":"g"}]}');
  select updated_at into revision from catalog_products where id=product_id;
  payload:=jsonb_build_object('id','QA-CHANNEL-MENU','name','Pricing dish','type','menu','productId',product_id,'productUpdatedAt',revision,'quantity',1,'uom','porsi','sellingPrice',0,
    'taxRates',jsonb_build_object(branch::text,10),
    'offerings',jsonb_build_array(
      jsonb_build_object('storeId',branch,'channel','in_store','price',17600,'isAvailable',true),
      jsonb_build_object('storeId',branch,'channel','gofood','price',null,'isAvailable',true)));
  menu_id:=public.save_menu_with_pricing(null,payload,'qa-id','QA Manager');
  if not exists(select 1 from menu_pricing_history where channel='in_store' and changed_by='QA Manager' and (current->>'preTaxPrice')::numeric=16000) then
    raise exception 'Taxed pricing history missing';
  end if;
  select updated_at into revision from catalog_products where id=product_id;
  payload:=payload||jsonb_build_object('productUpdatedAt',revision);
  perform public.save_menu_with_pricing(menu_id,payload,'qa-id','QA Manager');
  if (select count(*) from menu_pricing_history h where h.menu_id='QA-CHANNEL-MENU')<>2 then raise exception 'Unchanged save created extra events'; end if;
  payload:=jsonb_set(payload,'{offerings,0,price}','19800');
  perform public.save_menu_with_pricing(menu_id,payload,'qa-id','QA Manager');
  if not exists(select 1 from menu_pricing_history where channel='gofood' and (previous->>'effectivePrice')::numeric=17600 and (current->>'effectivePrice')::numeric=19800) then
    raise exception 'Online inheritance change missing from ledger';
  end if;
  begin
    perform public.save_menu_with_pricing(menu_id,payload||'{"offerings":[]}','qa-id','QA Manager');
    raise exception 'Menu without active offering saved';
  exception when check_violation then null; end;
  begin
    perform public.save_menu_with_pricing(menu_id,jsonb_set(payload,'{offerings,0,price}','null'),'qa-id','QA Manager');
    raise exception 'Active channel without price saved';
  exception when check_violation then null; end;
  begin
    perform public.save_menu_with_pricing(menu_id,payload||jsonb_build_object('taxRates',jsonb_build_object(branch::text,0)),'qa-id','QA Manager');
    raise exception 'Stale store tax rate accepted';
  exception when serialization_failure then null; end;
  if (select count(*) from menu_pricing_history h where h.menu_id='QA-CHANNEL-MENU')<>4 then raise exception 'Failed save changed history'; end if;
  if has_table_privilege('authenticated','public.menu_pricing_history','select') then raise exception 'History is public'; end if;

  -- One changed channel should create one complete store revision.
  perform public.save_menu_store_pricing(menu_id,jsonb_set(payload,'{offerings,1,price}','21000'),'qa-id','QA Manager');
  if (select count(*) from menu_store_pricing_history where menu_store_pricing_history.menu_id='QA-CHANNEL-MENU')<>1
    then raise exception 'Expected one store-wide revision'; end if;
  if not exists(select 1 from menu_store_pricing_history h where h.menu_id='QA-CHANNEL-MENU'
    and (h.current->'in_store'->>'effectivePrice')::numeric=19800
    and (h.previous->'gofood'->>'effectivePrice')::numeric=19800
    and (h.current->'gofood'->>'effectivePrice')::numeric=21000
    and h.current ?& array['in_store','grabfood','gofood','shopeefood'])
    then raise exception 'Revision did not snapshot all channels'; end if;
  perform public.save_menu_store_pricing(menu_id,jsonb_set(payload,'{offerings,1,price}','21000'),'qa-id','QA Manager');
  if (select count(*) from menu_store_pricing_history where menu_store_pricing_history.menu_id='QA-CHANNEL-MENU')<>1
    then raise exception 'No-op save created a store revision'; end if;
  select id into other_branch from stores where active and id<>branch limit 1;
  if other_branch is not null then
    update stores set restaurant_tax_rate=0 where id=other_branch;
    payload:=jsonb_set(payload,'{offerings,1,price}','21000');
    payload:=jsonb_set(payload,'{offerings}',payload->'offerings'||jsonb_build_array(
      jsonb_build_object('storeId',other_branch,'channel','in_store','price',16000,'isAvailable',true)
    ));
    perform public.save_menu_store_pricing(menu_id,payload,'qa-id','QA Manager');
    update stores set restaurant_tax_rate=10 where id=other_branch;
    payload:=jsonb_set(payload,'{offerings,1,price}','22000')||jsonb_build_object('pricingStoreId',branch);
    perform public.save_menu_store_pricing(menu_id,payload,'qa-id','QA Manager');
    if (select count(*) from menu_store_pricing_history h where h.menu_id='QA-CHANNEL-MENU' and h.store_id=other_branch)<>1
      then raise exception 'Saving one store recorded another store tax change'; end if;
  end if;
end $$;
rollback;
