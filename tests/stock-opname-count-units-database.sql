begin;
set local role service_role;
do $$
declare
  v_store uuid;
  v_form uuid;
  v_count uuid := gen_random_uuid();
  v_item text := 'QA-COUNT-UNIT-' || v_count;
  v_label text := 'QA shared label ' || v_count;
  v_item_category uuid;
  v_product_category uuid;
  v_menu_category uuid;
  v_form_data jsonb;
begin
  select id into strict v_store from public.stores where active order by id limit 1;
  perform public.save_inventory_item(null,jsonb_build_object(
    'id',v_item,'name',v_item,'baseUom','g','cost',1,'units',
    '[{"name":"g","conversion":1,"isActive":true},{"name":"kg","conversion":1000,"isActive":true}]'::jsonb
  ));
  v_form_data := jsonb_build_object('name','QA counting units '||v_count,'active',false,'sections',jsonb_build_array(
    jsonb_build_object('id','beef','name','Beef','fields',jsonb_build_array(
      jsonb_build_object('id','flex','name','Flexible','type','quantity','uom','g','required',true,'itemId',v_item,'unitMode','choice'),
      jsonb_build_object('id','fixed','name','Locked','type','quantity','uom','g','required',true,'itemId',v_item,'unitMode','main')
    ))
  ));
  v_form := public.save_stock_opname_form(null,null,v_form_data);
  perform public.save_stock_opname_form(v_form,1,jsonb_set(v_form_data,'{active}','true'));
  begin
    perform public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','employee-form',
      '{"flex":{"quantity":0.25,"unit":"L"},"fixed":0}');
    raise exception 'An unconfigured unit was accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','employee-form',
      '{"flex":{"quantity":0.25,"unit":"kg"},"fixed":{"quantity":0,"unit":"kg"}}');
    raise exception 'A locked question accepted an alternate unit';
  exception when check_violation then null; end;
  perform public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','employee-form',
    '{"flex":{"quantity":0.25,"unit":"kg"},"fixed":0}');
  if not exists(select 1 from public.stock_opname_lines where stock_opname_id=v_count and field_key='flex' and uom='kg' and quantity=0.25)
    or (select (form_snapshot #>> '{sections,0,fields,0,unitConversion}')::numeric from public.stock_opnames where id=v_count) is distinct from 1000::numeric
    or not exists(select 1 from public.stock_opname_lines where stock_opname_id=v_count and field_key='fixed' and uom='g' and quantity=0) then
    raise exception 'The count did not store its entered quantities, units and conversion';
  end if;

  insert into public.item_categories(name) values(v_label) returning id into v_item_category;
  insert into public.product_categories(name) values(v_label) returning id into v_product_category;
  insert into public.categories(name) values(v_label) returning id into v_menu_category;
  update public.items set category_id=v_item_category where id=v_item;
  update public.item_categories set name=v_label||' renamed' where id=v_item_category;
  if not exists(select 1 from public.product_categories where id=v_product_category and name=v_label)
     or not exists(select 1 from public.categories where id=v_menu_category and name=v_label) then
    raise exception 'Renaming an Item category changed another category list';
  end if;
  begin
    delete from public.item_categories where id=v_item_category;
    raise exception 'A category in use was deleted';
  exception when foreign_key_violation then null; end;
  delete from public.product_categories where id=v_product_category;
  delete from public.categories where id=v_menu_category;
  set constraints all immediate;
end $$;
rollback;
