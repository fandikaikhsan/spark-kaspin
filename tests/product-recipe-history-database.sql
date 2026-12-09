begin;
do $$
declare
  id_saved text;
  payload jsonb;
  costs jsonb:='{"lineCosts":[8000],"ingredientCost":8000,"miscellaneousCost":0,"batchCost":8000,"yieldMain":1,"unitCost":8000}';
begin
  perform public.save_inventory_item(null,'{"id":"QA-VERSION-RAW","name":"Version ingredient","baseUom":"g","cost":80,"units":[{"name":"g","conversion":1,"isActive":true}]}');
  payload:='{"id":"QA-RECIPE-VERSION","name":"Versioned dish","baseUom":"porsi","yieldQuantity":1,"yieldUom":"porsi","trackStock":false,"notes":"","units":[{"name":"porsi","conversion":1,"isActive":true}],"ingredients":[{"kind":"item","ingredientId":"QA-VERSION-RAW","quantity":100,"uom":"g"}]}';
  id_saved:=public.save_recipe_product_with_history(null,payload,'qa','QA Manager',costs);
  select payload||jsonb_build_object('units',jsonb_agg(jsonb_build_object('id',id,'name',name,'conversion',conversion,'isActive',is_active)))
    into payload from public.catalog_product_units where product_id=id_saved;
  perform public.save_recipe_product_with_history(id_saved,payload||'{"notes":"Changed notes only"}','qa','QA Manager',costs);
  if (select count(*) from product_recipe_history where product_id=id_saved)<>1 then raise exception 'Notes-only save created a version'; end if;
  perform public.save_recipe_product_with_history(id_saved,payload||'{"yieldQuantity":2}','qa','QA Manager',costs||'{"yieldMain":2,"unitCost":4000}');
  if not exists(select 1 from product_recipe_history where product_id=id_saved and version=1
    and recipe->'ingredients'->0->>'name'='Version ingredient' and (product_recipe_history.costs->>'unitCost')::numeric=8000) then raise exception 'Original recipe snapshot was changed'; end if;
  if not exists(select 1 from product_recipe_history where product_id=id_saved and version=2 and saved_by='QA Manager'
    and (recipe->>'yieldQty')::numeric=2 and (product_recipe_history.costs->>'unitCost')::numeric=4000) then raise exception 'Updated recipe snapshot missing'; end if;
  begin
    perform public.save_recipe_product_with_history(id_saved,payload||'{"yieldQuantity":0}','qa','QA Manager',costs);
    raise exception 'Invalid yield was saved';
  exception when check_violation then null; end;
  if (select count(*) from product_recipe_history where product_id=id_saved)<>2 then raise exception 'Failed save wrote history'; end if;
  if has_table_privilege('authenticated','public.product_recipe_history','select') then raise exception 'Recipe history is public'; end if;
end $$;
rollback;
