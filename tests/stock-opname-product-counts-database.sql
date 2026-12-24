-- Integration checks for Product questions. All fixtures and counts roll back.
begin;
set local role service_role;
do $$
declare
  v_store uuid; v_form uuid; v_count uuid:=gen_random_uuid(); v_input jsonb;
  v_field_path text[]:=array['sections','0','fields','0']; v_saved jsonb;
begin
  select id into v_store from public.stores where active order by is_default desc,id limit 1;
  if v_store is null then raise exception 'An active local store is required'; end if;
  perform public.save_inventory_item(null,'{"id":"QA-COUNT-RAW","name":"QA Count Raw","baseUom":"g","cost":100,"units":[{"name":"g","conversion":1,"isActive":true}]}');
  perform public.save_recipe_product(null,'{"id":"QA-COUNT-PRODUCT","name":"QA Cooked Prep","baseUom":"g","yieldQuantity":600,"yieldUom":"g","trackStock":false,"units":[{"name":"g","conversion":1,"isActive":true},{"name":"kg","conversion":1000,"isActive":true}],"ingredients":[{"kind":"item","ingredientId":"QA-COUNT-RAW","quantity":1000,"uom":"g"}]}');
  v_input:='{"name":"QA Product count","active":false,"sections":[{"id":"prep","name":"Prep","fields":[{"id":"cooked","name":"Cooked prep","type":"quantity","uom":"kg","required":true,"productId":"QA-COUNT-PRODUCT"}]}]}';
  begin
    perform public.save_stock_opname_form(null,null,v_input);
    raise exception 'An untracked Product was linked';
  exception when check_violation then null; end;

  update public.catalog_products set track_stock=true where id='QA-COUNT-PRODUCT';
  begin
    perform public.save_stock_opname_form(null,null,jsonb_set(v_input,v_field_path||array['uom'],'"crate"'));
    raise exception 'An undefined Product unit was accepted';
  exception when check_violation then null; end;
  begin
    perform public.save_stock_opname_form(null,null,jsonb_set(v_input,v_field_path||array['itemId'],'"QA-COUNT-RAW"'));
    raise exception 'A question referenced both an Item and a Product';
  exception when check_violation then null; end;

  v_form:=public.save_stock_opname_form(null,null,v_input);
  v_input:=jsonb_set(v_input,'{active}','true');
  perform public.save_stock_opname_form(v_form,1,v_input);
  perform public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','qa','{"cooked":0.75}');
  v_saved:=(select form_snapshot from public.stock_opnames where id=v_count);
  if v_saved#>>(v_field_path||array['productId']) is distinct from 'QA-COUNT-PRODUCT'
    or not exists(select 1 from public.stock_opname_lines where stock_opname_id=v_count
      and product_id='QA-COUNT-PRODUCT' and field_key='cooked' and uom='kg' and quantity=0.75)
    or exists(select 1 from public.inventory_movements where kind='stock_opname' and source_id=v_count::text) then
    raise exception 'Product count identity, quantity or snapshot was not preserved';
  end if;
  update public.catalog_products set track_stock=false,name='QA Renamed Prep' where id='QA-COUNT-PRODUCT';
  perform public.save_stock_opname_form(v_form,2,v_input);
  if (select form_snapshot from public.stock_opnames where id=v_count) is distinct from v_saved then
    raise exception 'Updating a Product or form changed a saved count';
  end if;
  set constraints all immediate;
end $$;
rollback;
