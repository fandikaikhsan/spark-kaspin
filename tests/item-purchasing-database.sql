begin;
do $$
declare a text; b text; v_input jsonb; v_units jsonb; v_cost numeric; v_unit uuid;
begin
  v_input:='{"id":"QA-PURCHASING","name":"QA Coffee","baseUom":"sachet","cost":2000,"notes":"Keep dry","units":[{"name":"sachet","conversion":1,"isActive":true},{"name":"Lusin","conversion":12,"isActive":true}],"purchasing":[{"supplier":"Tokopedia","unitName":"Lusin","quantity":7,"price":100000},{"supplier":"Local market","unitName":"sachet","quantity":10,"price":22000}]}';
  a:=public.save_inventory_item(null,v_input);
  set constraints all immediate;set constraints all deferred;
  if abs((select cost from items where id=a)-100000::numeric/84)>.00000001 or (select notes from items where id=a)<>'Keep dry' then raise exception 'First reference Cost or Notes incorrect';end if;
  if (select count(*) from item_purchase_references where item_id=a)<>2 then raise exception 'Missing purchasing rows';end if;
  select jsonb_agg(jsonb_build_object('id',id,'name',name,'conversion',conversion,'isActive',is_active)) into v_units from units where item_id=a;
  v_input:=v_input||jsonb_build_object('units',v_units,'purchasing',jsonb_build_array(jsonb_build_object('supplier','New shop','unitName','Lusin','quantity',2,'price',1)));
  perform public.save_inventory_item(a,v_input);
  if abs((select cost from items where id=a)-1::numeric/24)>.00000001 or (select count(*) from item_purchase_references where item_id=a)<>1 then raise exception 'Updated reference did not change Cost or duplicated rows';end if;
  begin
    perform public.save_inventory_item(a,v_input||'{"notes":"Should roll back","purchasing":[{"supplier":"Invalid","unitName":"Unknown unit","quantity":1,"price":1}]}');
    raise exception 'Undefined purchasing unit allowed';
  exception when check_violation then null;end;
  if (select notes from items where id=a)<>'Keep dry' or (select supplier from item_purchase_references where item_id=a)<>'New shop' then raise exception 'Failed save partially changed data';end if;
  begin
    perform public.save_inventory_item(a,v_input||'{"purchasing":[{"supplier":"Invalid","unitName":"Lusin","quantity":0,"price":1}]}');
    raise exception 'Zero purchasing quantity allowed';
  exception when check_violation then null;end;
  -- Clearing references permits removal of an unused referenced unit in one save.
  select id into v_unit from units where item_id=a and name='Lusin';
  perform public.save_inventory_item(a,v_input||jsonb_build_object('purchasing','[]'::jsonb,'units',(select jsonb_agg(value) from jsonb_array_elements(v_units) where value->>'name'='sachet')));
  set constraints all immediate;set constraints all deferred;
  if exists(select 1 from units where id=v_unit) then raise exception 'Unused unit not removed';end if;
  perform public.delete_inventory_item(a);
  if exists(select 1 from item_purchase_references where item_id=a) then raise exception 'Reference orphaned';end if;
  if has_table_privilege('anon','public.item_purchase_references','select') or has_table_privilege('authenticated','public.item_purchase_references','insert') then raise exception 'Purchasing references publicly exposed';end if;
end $$;
select 'PASS: first-reference Cost, separate Notes, item-owned units, atomic rollback and private access';
rollback;
