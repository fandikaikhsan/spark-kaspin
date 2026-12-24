-- Exercise both actual ingestion paths. All fixtures and postings roll back.
begin;
set local role service_role;
do $$
declare branch uuid; raw text; prep text; dish text; sale_at timestamptz;
  live_code text:='QA-INV-LIVE-'||gen_random_uuid(); upload_code text:='QA-INV-XLSX-'||gen_random_uuid();
  header jsonb; lines jsonb; dish_recipe jsonb; result jsonb;
begin
  select id into strict branch from public.stores where location_code='SKP002' and active;
  raw:=public.save_inventory_item(null,'{"id":"QA-INV-SALE-RAW","name":"QA Beef","baseUom":"g","cost":100,"units":[{"name":"g","conversion":1,"isActive":true},{"name":"pack","conversion":1000,"isActive":true}]}');
  prep:=public.save_recipe_product_with_history(null,'{"id":"QA-INV-SALE-PREP","name":"QA Prep Beef","baseUom":"g","yieldQuantity":600,"yieldUom":"g","trackStock":true,"units":[{"name":"g","conversion":1,"isActive":true}],"ingredients":[{"kind":"item","ingredientId":"QA-INV-SALE-RAW","quantity":1,"uom":"pack"}]}',null,'QA',null);
  dish_recipe:='{"id":"QA-INV-SALE-DISH","name":"QA Beef Dish","baseUom":"porsi","yieldQuantity":1,"yieldUom":"porsi","trackStock":false,"units":[{"name":"porsi","conversion":1,"isActive":true}],"ingredients":[{"kind":"product","ingredientId":"QA-INV-SALE-PREP","quantity":60,"uom":"g"}]}';
  dish:=public.save_recipe_product_with_history(null,dish_recipe,null,'QA',null);
  perform public.save_menu_entry(null,jsonb_build_object('id','QA-INV-SALE-MENU','name','QA Beef Menu','type','menu','productId',dish,
    'productUpdatedAt',(select updated_at from public.catalog_products where id=dish),'uom','porsi','quantity',1,'sellingPrice',200,
    'offerings',jsonb_build_array(jsonb_build_object('storeId',branch,'channel','in_store','price',200,'isAvailable',true,'externalCode','QA-BEEF-DISH'))));
  perform public.save_menu_entry(null,jsonb_build_object('id','QA-INV-SALE-ADDON','name','QA Beef Add-on','type','addon','itemId',raw,
    'productUpdatedAt',(select updated_at from public.items where id=raw),'uom','pack','quantity',0.025,'sellingPrice',10,
    'offerings',jsonb_build_array(jsonb_build_object('storeId',branch,'channel','in_store','price',10,'isAvailable',true,'externalCode','QA-BEEF-RAW'))));
  sale_at:=clock_timestamp();
  header:=jsonb_build_object('transaction_code',live_code,'receipt_number',812,'business_date',sale_at::date,'business_hour',10,
    'occurred_at',sale_at,'subtotal',410,'grand_total',0,'discount_amount',410,'discount_name','Employee meal','tax_amount',0,'payment_type','Cash');
  lines:=jsonb_build_array(
    jsonb_build_object('transaction_code',live_code,'line_number',0,'item_code','QA-BEEF-DISH','item_name','QA Beef Dish','category','QA','quantity',2,'returned_quantity',0,'gross_sales',400),
    jsonb_build_object('transaction_code',live_code,'line_number',1,'item_code','QA-BEEF-RAW','item_name','QA Beef Add-on','category','QA','quantity',1,'returned_quantity',0,'gross_sales',10)
  );
  perform public.sync_inventory_pos_receipts(branch,jsonb_build_array(header),lines);
  if (select quantity_delta from public.inventory_movements where store_id=branch and source_id=live_code and item_id=raw) is distinct from -225::numeric
    or (select status from public.inventory_operations where store_id=branch and source_id=live_code) is distinct from 'posted' then
    raise exception 'A zero-payable ticket must post its nested recipe and direct Item quantities together';
  end if;
  dish_recipe:=jsonb_set(dish_recipe,'{units,0,id}',(select to_jsonb(main_unit_id) from public.catalog_products where id=dish));
  perform public.save_recipe_product_with_history(dish,jsonb_set(dish_recipe,'{ingredients,0,quantity}','120'),null,'QA',null);
  perform public.sync_inventory_pos_receipts(branch,jsonb_build_array(header),lines);
  if exists(select 1 from public.inventory_sale_posting_revisions where store_id=branch and transaction_code=live_code) then
    raise exception 'An unchanged receipt was posted twice';
  end if;
  perform public.sync_inventory_pos_receipts(branch,jsonb_build_array(header),jsonb_set(lines,'{0,quantity}','1'));
  if (select quantity_delta from public.inventory_movements where store_id=branch and source_id=live_code and item_id=raw) is distinct from -125::numeric
    or (select (previous_movements#>>'{0,quantity_delta}')::numeric from public.inventory_sale_posting_revisions where store_id=branch and transaction_code=live_code) is distinct from -225::numeric then
    raise exception 'A correction did not use the sale-time recipe and preserve the earlier posting';
  end if;

  header:=header||jsonb_build_object('transaction_code',upload_code);
  lines:=jsonb_set(jsonb_set(lines,'{0,transaction_code}',to_jsonb(upload_code)),'{1,transaction_code}',to_jsonb(upload_code));
  lines:=jsonb_set(lines,'{1,item_code}','"QA-BEEF-UNMAPPED"');
  result:=public.import_palu_kasirpintar_inventory_sales(branch,jsonb_build_array(header),lines);
  if result->>'pendingDeductions' is distinct from '1'
    or exists(select 1 from public.inventory_movements where store_id=branch and source_id=upload_code)
    or (select status from public.inventory_operations where store_id=branch and source_id=upload_code) is distinct from 'pending' then
    raise exception 'An imported receipt with an unmapped line must not partially post';
  end if;
  update public.menu_offerings set external_code='QA-BEEF-UNMAPPED' where store_id=branch and menu_id='QA-INV-SALE-ADDON';
  result:=public.import_palu_kasirpintar_inventory_sales(branch,jsonb_build_array(header),lines);
  if result->>'insertedReceipts' is distinct from '0' or result->>'pendingDeductions' is distinct from '0'
    or (select quantity_delta from public.inventory_movements where store_id=branch and source_id=upload_code and item_id=raw) is distinct from -225::numeric then
    raise exception 'Re-import did not retry the newly mapped receipt correctly';
  end if;
  if has_function_privilege('anon','public.post_inventory_sales(uuid,text[])','execute')
    or has_function_privilege('authenticated','public.sync_inventory_pos_receipts(uuid,jsonb,jsonb)','execute') then
    raise exception 'Client roles can write sales deductions';
  end if;
end $$;
rollback;
