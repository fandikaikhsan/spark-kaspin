-- Local ledger integration checks. The catalogue fixtures and ledger entries roll back.
begin;
set local role service_role;
do $$
declare
  branch uuid; local_time text; raw_item text; cooked text; dish text; raw_unit uuid; dish_unit uuid;
  event_id uuid:=gen_random_uuid(); reversal_id uuid:=gen_random_uuid(); invalid_id uuid:=gen_random_uuid();
  addition_id uuid:=gen_random_uuid(); addition_reversal_id uuid:=gen_random_uuid();
  scheduled_id uuid:=gen_random_uuid();
  loss jsonb; addition jsonb; scheduled jsonb; reserved jsonb; result jsonb; reversed jsonb;
begin
  select id,to_char(clock_timestamp() at time zone time_zone,'YYYY-MM-DD"T"HH24:MI') into branch,local_time
    from public.stores where active order by is_default desc,id limit 1;
  if branch is null then raise exception 'An active local branch is required'; end if;
  raw_item:=public.save_inventory_item(null,'{"id":"QA-LOSS-RAW","name":"QA Loss Beef","baseUom":"g","cost":100,"units":[{"name":"g","conversion":1,"isActive":true},{"name":"pack","conversion":1000,"isActive":true},{"name":"bag","conversion":200,"isActive":true}]}');
  cooked:=public.save_recipe_product(null,'{"id":"QA-LOSS-COOKED","name":"QA Loss Cooked Beef","baseUom":"g","yieldQuantity":600,"yieldUom":"g","trackStock":false,"units":[{"name":"g","conversion":1,"isActive":true}],"ingredients":[{"kind":"item","ingredientId":"QA-LOSS-RAW","quantity":1,"uom":"pack"}]}');
  dish:=public.save_recipe_product(null,'{"id":"QA-LOSS-DISH","name":"QA Loss Beef Dish","baseUom":"porsi","yieldQuantity":1,"yieldUom":"porsi","trackStock":false,"units":[{"name":"porsi","conversion":1,"isActive":true},{"name":"tray","conversion":4,"isActive":true}],"ingredients":[{"kind":"product","ingredientId":"QA-LOSS-COOKED","quantity":60,"uom":"g"}]}');
  select id into raw_unit from public.units where item_id=raw_item and name='bag';
  select id into dish_unit from public.catalog_product_units where product_id=dish and name='tray';
  loss:=jsonb_build_object('id',event_id,'storeId',branch,'reason','waste','note','Test spill','occurredAt',local_time,'lines',jsonb_build_array(
    jsonb_build_object('kind','item','targetId',raw_item,'quantity',0.5,'unitId',raw_unit),
    jsonb_build_object('kind','product','targetId',dish,'quantity',2,'unitId',dish_unit)
  ));
  reserved:=public.reserve_inventory_adjustment(event_id,branch,'qa-actor');
  if reserved is distinct from public.reserve_inventory_adjustment(event_id,branch,'qa-actor')
    or exists(select 1 from public.inventory_operations where source_id=event_id::text) then
    raise exception 'A reserved reference must be stable and separate from the posted operations';
  end if;
  begin
    perform public.confirm_inventory_adjustment(loss,'different-actor','QA Manager');
    raise exception 'A different manager used the reserved reference';
  exception when check_violation then null; end;
  result:=public.confirm_inventory_adjustment(loss,'qa-actor','QA Manager');
  if result-'status' is distinct from reserved or result->>'status' is distinct from 'posted'
    or result is distinct from public.confirm_inventory_adjustment(loss,'qa-actor','QA Manager')
    or (select quantity_delta from public.inventory_movements where source_id=event_id::text and item_id=raw_item and store_id=branch) is distinct from -900::numeric
    or not exists(select 1 from public.inventory_operations where source_id=event_id::text and kind='adjustment' and status='posted' and actor='QA Manager')
    or (select used_at from public.units where id=raw_unit) is null
    or (select used_at from public.catalog_product_units where id=dish_unit) is null then
    raise exception 'Posting, unit protection, or idempotent retry failed';
  end if;
  update public.catalog_product_ingredients set quantity=120 where product_id=dish;
  reversed:=public.reverse_inventory_adjustment(reversal_id,event_id,'Wrong incident','qa-actor','QA Manager');
  if reversed is distinct from public.reverse_inventory_adjustment(reversal_id,event_id,'Wrong incident','qa-actor','QA Manager')
    or (select quantity_delta from public.inventory_movements where source_id=reversal_id::text and item_id=raw_item and store_id=branch) is distinct from 900::numeric
    or (select reverses_id from public.inventory_adjustments where id=reversal_id) is distinct from event_id then
    raise exception 'Reversal must match the original movements after the recipe changes';
  end if;
  begin
    perform public.reverse_inventory_adjustment(invalid_id,event_id,'Repeated reversal','qa-actor','QA Manager');
    raise exception 'A second reversal was accepted';
  exception when unique_violation then null; end;

  reserved:=public.reserve_inventory_adjustment(addition_id,branch,'qa-actor');
  addition:=loss||jsonb_build_object('id',addition_id,'reason','return_to_stock','note','');
  begin
    perform public.confirm_inventory_adjustment(addition,'qa-actor','QA Manager');
    raise exception 'A Product was accepted in an addition';
  exception when check_violation then null; end;
  addition:=jsonb_set(addition,'{lines}',jsonb_build_array(loss#>'{lines,0}'));
  result:=public.confirm_inventory_adjustment(addition,'qa-actor','QA Manager');
  perform public.reverse_inventory_adjustment(addition_reversal_id,addition_id,'Wrong return','qa-actor','QA Manager');
  if result-'status' is distinct from reserved
    or not exists(select 1 from public.inventory_adjustment_entries where source_id=addition_id::text and entry_reason='return_to_stock' and entry_direction='addition' and status='posted')
    or (select quantity_delta from public.inventory_movements where source_id=addition_id::text and item_id=raw_item and store_id=branch) is distinct from 100::numeric
    or (select quantity_delta from public.inventory_movements where source_id=addition_reversal_id::text and item_id=raw_item and store_id=branch) is distinct from -100::numeric then
    raise exception 'Posting or reversal of the addition failed';
  end if;

  reserved:=public.reserve_inventory_adjustment(scheduled_id,branch,'qa-actor');
  scheduled:=loss||jsonb_build_object('id',scheduled_id,'occurredAt','9999-01-01T06:00');
  result:=public.confirm_inventory_adjustment(scheduled,'qa-actor','QA Manager');
  if result-'status' is distinct from reserved or result->>'status' is distinct from 'pending'
    or result is distinct from public.confirm_inventory_adjustment(scheduled,'qa-actor','QA Manager')
    or public.post_due_inventory_adjustments(1,scheduled_id)<>0
    or not exists(select 1 from public.inventory_adjustment_entries where source_id=scheduled_id::text and status='pending')
    or exists(select 1 from public.inventory_operations where source_id=scheduled_id::text)
    or exists(select 1 from public.inventory_movements where source_id=scheduled_id::text) then
    raise exception 'Future adjustment should be visible as pending without affecting stock or Operations';
  end if;
  begin
    perform public.reverse_inventory_adjustment(invalid_id,scheduled_id,'Too early','qa-actor','QA Manager');
    raise exception 'A pending adjustment was reversed';
  exception when check_violation then null; end;
  update public.catalog_product_ingredients set quantity=180 where product_id=dish;
  -- Make only the test fixture due while keeping the test entirely inside the rollback.
  reset role;
  update public.inventory_adjustments set effective_at=clock_timestamp()-interval '1 second' where id=scheduled_id;
  set local role service_role;
  if public.post_due_inventory_adjustments(1,scheduled_id)<>1 then raise exception 'A due adjustment was not picked up'; end if;
  if public.post_due_inventory_adjustments(1,scheduled_id)<>0 then raise exception 'Re-running the worker posted the adjustment twice'; end if;
  if (select quantity_delta from public.inventory_movements where source_id=scheduled_id::text and item_id=raw_item) is distinct from -1700::numeric
    or not exists(select 1 from public.inventory_operations where source_id=scheduled_id::text)
    or not exists(select 1 from public.inventory_adjustment_entries where source_id=scheduled_id::text and status='posted') then
    raise exception 'Due adjustment should post the originally confirmed quantities exactly once';
  end if;
  if has_function_privilege('anon','public.confirm_inventory_adjustment(jsonb,text,text)','execute')
    or has_function_privilege('anon','public.reserve_inventory_adjustment(uuid,uuid,text)','execute')
    or has_function_privilege('authenticated','public.reverse_inventory_adjustment(uuid,uuid,text,text,text)','execute')
    or has_table_privilege('authenticated','public.inventory_adjustments','select') then
    raise exception 'Adjustments are accessible to a client database role';
  end if;
end $$;
rollback;
