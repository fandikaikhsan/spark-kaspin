begin;
do $$
declare v_id text; v_category uuid; v_input jsonb; v_units jsonb; v_stamp timestamptz;
begin
 insert into public.product_categories(name) values('QA product costing category') returning id into v_category;
 perform public.save_inventory_item(null,'{"id":"QA-COSTING-RAW","name":"QA rice","baseUom":"g","cost":18,"units":[{"name":"g","conversion":1,"isActive":true}]}');
 v_input:=jsonb_build_object('id','QA-COSTING-PREP','name','QA rice prep','baseUom','porsi','yieldQuantity',2400,'yieldUom','g','trackStock',true,'notes','','categoryId',v_category,'miscCostEnabled',true,'miscCostPercentage',5,
  'units','[{"name":"porsi","conversion":1,"isActive":true},{"name":"g","conversion":0.005,"isActive":true}]'::jsonb,
  'ingredients','[{"kind":"item","ingredientId":"QA-COSTING-RAW","quantity":1000,"uom":"g"}]'::jsonb);
 v_id:=public.save_recipe_product(null,v_input);
 set constraints all immediate;set constraints all deferred;
 if not exists(select 1 from public.catalog_products where id=v_id and category_id=v_category and misc_cost_enabled and misc_cost_percentage=5 and yield_qty=2400) then raise exception 'Product costing metadata did not persist';end if;
 if (select quantity from public.catalog_product_ingredients where product_id=v_id)<>1000 then raise exception 'Allowance changed ingredient quantities';end if;
 select jsonb_agg(jsonb_build_object('id',id,'name',name,'conversion',conversion,'isActive',is_active)) into v_units from public.catalog_product_units where product_id=v_id;
 select updated_at into v_stamp from public.catalog_products where id=v_id;
 v_input:=v_input||jsonb_build_object('units',v_units,'updatedAt',v_stamp,'miscCostEnabled',false,'miscCostPercentage',7.5);
 perform public.save_recipe_product(v_id,v_input);
 if not exists(select 1 from public.catalog_products where id=v_id and not misc_cost_enabled and misc_cost_percentage=7.5 and category_id=v_category) then raise exception 'Disabling allowance lost percentage/category';end if;
 begin perform public.save_recipe_product(v_id,v_input);raise exception 'Stale costing update accepted';exception when serialization_failure then null;end;
 begin perform public.save_recipe_product(null,v_input||'{"id":"QA-COSTING-INVALID","miscCostPercentage":101}');raise exception 'Invalid percentage accepted';exception when check_violation then null;end;
 begin update public.catalog_products set misc_cost_percentage=-1 where id=v_id;raise exception 'Negative percentage persisted';exception when check_violation then null;end;
 begin update public.catalog_products set category_id='00000000-0000-4000-8000-999999999999' where id=v_id;raise exception 'Missing category accepted';exception when foreign_key_violation then null;end;
 begin delete from public.product_categories where id=v_category;raise exception 'Referenced category deleted';exception when foreign_key_violation then null;end;
 if has_table_privilege('anon','public.catalog_products','select') or has_function_privilege('authenticated','public.save_recipe_product(text,jsonb)','execute') then raise exception 'Public recipe access exposed';end if;
end $$;
select 'PASS: Product category, monetary allowance, physical quantities, validation, stale saves and private access';
rollback;
