begin;
do $$
declare raw text; a text; b text; v_input jsonb; v_units jsonb; v_child_units jsonb; v_recipe jsonb; v_unit uuid; v_main uuid; v_revision timestamptz;
begin
 raw:=public.save_inventory_item(null,'{"id":"QA-RECIPE-RAW","name":"QA raw beef","baseUom":"g","cost":100,"units":[{"name":"g","conversion":1,"isActive":true},{"name":"pack","conversion":1000,"isActive":true}]}');
 v_input:='{"id":"QA-RECIPE-A","name":"Cooked beef","baseUom":"g","yieldQuantity":600,"yieldUom":"g","trackStock":true,"notes":"","units":[{"name":"g","conversion":1,"isActive":true},{"name":"kg","conversion":1000,"isActive":true}],"ingredients":[{"kind":"item","ingredientId":"QA-RECIPE-RAW","quantity":1,"uom":"pack"}]}';
 a:=public.save_recipe_product(null,v_input);
 set constraints all immediate;set constraints all deferred;
 if (select count(*) from catalog_product_ingredients where product_id=a)<>1 or (select used_at from items where id=raw) is null then raise exception 'Atomic recipe or raw Item lock failed';end if;
 select id into v_unit from units where item_id=raw and name='pack';
 if (select used_at from units where id=v_unit) is null then raise exception 'Raw ingredient unit was not locked';end if;
 select jsonb_agg(jsonb_build_object('id',id,'name',name,'conversion',conversion,'isActive',is_active)) into v_units from catalog_product_units where product_id=a;
 v_input:=v_input||jsonb_build_object('units',v_units);
 b:=public.save_recipe_product(null,'{"id":"QA-RECIPE-B","name":"Beef dish","baseUom":"porsi","yieldQuantity":1,"yieldUom":"porsi","trackStock":false,"notes":"","units":[{"name":"porsi","conversion":1,"isActive":true}],"ingredients":[{"kind":"product","ingredientId":"QA-RECIPE-A","quantity":60,"uom":"g"}]}');
 set constraints all immediate;set constraints all deferred;
 if (select used_at from catalog_products where id=a) is null then raise exception 'Child Product not marked used';end if;
 begin
  update catalog_product_ingredients set product_id=b,position=2 where product_id=a;
  set constraints all immediate;raise exception 'Moving a line left an empty recipe';
 exception when check_violation then null;end;
 set constraints all deferred;
 select main_unit_id into v_main from catalog_products where id=a;
 begin update catalog_product_units set conversion=2 where id=v_main;raise exception 'Used unit changed';exception when check_violation then null;end;
 begin update catalog_products set main_uom='kg' where id=a;raise exception 'Used main unit changed';exception when check_violation then null;end;
 begin perform public.delete_recipe_product(a);raise exception 'Used Product deleted';exception when foreign_key_violation then null;end;
 begin
  perform public.save_recipe_product(a,v_input||'{"ingredients":[{"kind":"product","ingredientId":"QA-RECIPE-B","quantity":1,"uom":"porsi"}]}');
  raise exception 'Indirect cycle accepted';
 exception when check_violation then if sqlerrm not like 'Circular recipe%' then raise;end if;end;
 if (select item_id from catalog_product_ingredients where product_id=a)<>raw then raise exception 'Cycle failure damaged original recipe';end if;
 begin perform public.save_recipe_product(a,v_input||'{"ingredients":[{"kind":"product","ingredientId":"QA-RECIPE-A","quantity":1,"uom":"g"}]}');raise exception 'Direct cycle accepted';exception when check_violation then null;end;
 begin perform public.save_recipe_product(a,v_input||'{"ingredients":[]}');raise exception 'Empty recipe accepted';exception when check_violation then null;end;
 begin perform public.save_recipe_product(a,v_input||'{"yieldQuantity":0}');raise exception 'Zero yield accepted';exception when check_violation then null;end;
 select updated_at into v_revision from catalog_products where id=a;
 begin perform public.save_recipe_product(a,v_input||'{"updatedAt":"2000-01-01T00:00:00Z"}');raise exception 'Stale save accepted';exception when serialization_failure then null;end;
 begin perform public.save_recipe_product(null,v_input||'{"id":"QA-CROSS-PRODUCT"}');raise exception 'Cross-product units accepted';exception when foreign_key_violation then null;end;
 if exists(select 1 from catalog_products where id='QA-CROSS-PRODUCT') then raise exception 'Cross-product failure left data';end if;
 perform public.set_recipe_product_active(a,false);
 begin
  perform public.save_recipe_product(null,'{"name":"Invalid archived reference","baseUom":"porsi","yieldQuantity":1,"yieldUom":"porsi","trackStock":false,"notes":"","units":[{"name":"porsi","conversion":1,"isActive":true}],"ingredients":[{"kind":"product","ingredientId":"QA-RECIPE-A","quantity":60,"uom":"g"}]}');
  raise exception 'Archived Product added to new recipe';
 exception when check_violation then null;end;
 select jsonb_agg(jsonb_build_object('id',id,'name',name,'conversion',conversion,'isActive',is_active)) into v_child_units from catalog_product_units where product_id=b;
 perform public.save_recipe_product(b,jsonb_build_object('name','Edited dish','baseUom','porsi','yieldQuantity',2,'yieldUom','porsi','trackStock',false,'notes','','units',v_child_units,'ingredients',jsonb_build_array(jsonb_build_object('kind','product','ingredientId',a,'quantity',60,'uom','g'))));
 perform public.set_recipe_product_active(a,true);
 perform public.delete_recipe_product(b);
 set constraints all immediate;set constraints all deferred;
 if exists(select 1 from catalog_product_units where product_id=b) or exists(select 1 from catalog_product_ingredients where product_id=b) then raise exception 'Unused Product deletion left data';end if;
 begin perform public.delete_recipe_product(a);raise exception 'Deleting parent unlocked a previously used Product';exception when foreign_key_violation then null;end;
 if has_table_privilege('anon','public.catalog_products','select') or has_table_privilege('authenticated','public.catalog_product_ingredients','insert') or has_function_privilege('authenticated','public.save_recipe_product(text,jsonb)','execute') then raise exception 'Public Product access exposed';end if;
end $$;
select 'PASS: recipe atomicity, nested Products, cycles, units, permanent locks, archive, stale saves, cross-owner protection, deletion and private access';
rollback;
