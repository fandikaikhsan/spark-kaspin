-- Local rollback-only integration: actual SQL locks, atomic saves and receiving.
begin;
do $$
declare a text; b text; u uuid; main_id uuid; recipe uuid; base_id text; store uuid; revision timestamptz; input jsonb; lines jsonb; receipt uuid:=gen_random_uuid();
begin
  input:='{"id":"QA-UNIT-ENGINE","name":"QA Beef","baseUom":"g","cost":133.5,"supplier":"Market / notes","units":[{"name":"g","conversion":1,"isActive":true},{"name":"Pack (500 g)","conversion":500,"isActive":true}]}';
  a:=public.save_inventory_item(null,input);
  set constraints all immediate; set constraints all deferred;
  select main_unit_id into main_id from items where id=a;
  select id into u from units where item_id=a and name='Pack (500 g)';
  if (select cost from items where id=a)<>133.5 or public.base_ingredient_factor(a,'Pack (500 g)')<>500 then raise exception 'Cost or direct factor failed'; end if;
  begin perform public.base_ingredient_factor(a,'kg'); raise exception 'Undefined standard unit accepted'; exception when check_violation then null; end;
  -- Units keep stable IDs; unused conversions may be corrected.
  select jsonb_agg(jsonb_build_object('id',id,'name',name,'conversion',case when id=u then 600 else conversion end,'isActive',true)) into lines from units where item_id=a;
  perform public.save_inventory_item(a,input||jsonb_build_object('units',lines));
  if public.base_ingredient_factor(a,'Pack (500 g)')<>600 then raise exception 'Unused unit could not be edited'; end if;
  base_id:=public.save_prepared_base(null,jsonb_build_object('name','QA unit base','baseUom','porsi','yieldQuantity',10,'ingredients',jsonb_build_array(jsonb_build_object('itemId',a,'quantity',2,'uom','Pack (500 g)'))));
  select recipe_id into recipe from bases where id=base_id;
  if (select unit_id from recipe_ingredients where recipe_id=recipe)<>u then raise exception 'Stable recipe unit identity lost'; end if;
  if (select used_at from items where id=a) is null or (select used_at from units where id=u) is null then raise exception 'Usage not marked'; end if;
  begin update units set conversion=700 where id=u; raise exception 'Used conversion changed'; exception when check_violation then null; end;
  begin update items set base_uom='kg' where id=a; raise exception 'Used main unit changed'; exception when check_violation then null; end;
  begin perform public.delete_inventory_item(a); raise exception 'Used item deleted'; exception when foreign_key_violation then null; end;
  begin update items set main_unit_id=(select id from units where item_id=a and id<>main_id limit 1) where id=a; raise exception 'Used main ID changed'; exception when check_violation then null; end;
  begin update units set is_active=false where id=main_id; set constraints all immediate; raise exception 'Main unit archived'; exception when check_violation then null; end;
  set constraints all deferred;
  select id into store from stores where active order by is_default desc,id limit 1;
  select updated_at into revision from items where id=a;
  lines:=jsonb_build_array(jsonb_build_object('itemId',a,'quantity',2,'uom','Pack (500 g)','itemUpdatedAt',revision));
  perform public.submit_receiving(receipt,store,'Andi Salsa','qa-unit-engine',lines);
  if (select updated_at from items where id=a)<>revision then raise exception 'Receiving invalidated open item revisions'; end if;
  if (select quantity_base from receiving_lines where receiving_id=receipt)<>1200 or (select received_unit_id from receiving_lines where receiving_id=receipt)<>u then raise exception 'Receipt conversion snapshot failed'; end if;
  update units set is_active=false where id=u;
  if (public.submit_receiving(receipt,store,'Andi Salsa','qa-unit-engine',lines)->>'replayed')<>'true' then raise exception 'Retry failed after unit archival'; end if;
  begin perform public.submit_receiving(gen_random_uuid(),store,'Andi Salsa','qa-unit-engine',lines); raise exception 'Archived receipt unit allowed'; exception when check_violation then null; end;
  perform public.set_inventory_item_active(a,false);
  if (select is_active from items where id=a) then raise exception 'Archive failed'; end if;
  if public.base_ingredient_factor(a,'Pack (500 g)')<>600 then raise exception 'Archive broke historical conversion'; end if;
  perform public.set_inventory_item_active(a,true);
  select jsonb_agg(jsonb_build_object('id',id,'name',name,'conversion',conversion,'isActive',is_active)) into lines from units where item_id=a;
  perform public.save_inventory_item(a,input||jsonb_build_object('name','QA Updated','cost',140,'units',lines));
  if (select cost from items where id=a)<>140 then raise exception 'Manual cost update failed'; end if;
  begin perform public.save_inventory_item(a,input||jsonb_build_object('units',lines,'updatedAt','2000-01-01T00:00:00Z')); raise exception 'Stale save accepted'; exception when serialization_failure then null; end;
  -- Cross-item IDs are rejected and failure leaves no orphan item.
  begin perform public.save_inventory_item(null,input||jsonb_build_object('id','QA-CROSS-UNIT','units',lines)); raise exception 'Cross-item unit accepted'; exception when foreign_key_violation then null; end;
  if exists(select 1 from items where id='QA-CROSS-UNIT') then raise exception 'Partial save left item'; end if;
  -- Removing a recipe never unlocks definitions that have been used.
  perform public.delete_prepared_base(base_id);
  begin update units set name='Different size' where id=u; raise exception 'Removed recipe unlocked unit'; exception when check_violation then null; end;
  b:=public.save_inventory_item(null,'{"id":"QA-UNIT-UNUSED","name":"Unused","baseUom":"bottle","cost":0,"units":[{"name":"bottle","conversion":1,"isActive":true},{"name":"Carton (12 bottles)","conversion":12,"isActive":true}]}');
  perform public.delete_inventory_item(b);
  set constraints all immediate; set constraints all deferred;
  if exists(select 1 from units where item_id=b) then raise exception 'Unused delete left units'; end if;
  if has_function_privilege('anon','public.set_inventory_item_active(text,boolean)','execute') or has_table_privilege('authenticated','public.units','update') then raise exception 'Public catalogue write exposed'; end if;
end $$;
do $$
declare egg_id text;
begin
  egg_id:=public.save_inventory_item(null,'{"id":"QA-UNIT-EGG","name":"QA Egg","baseUom":"pcs","cost":2500,"units":[{"name":"pcs","conversion":1,"isActive":true},{"name":"tray","conversion":30,"isActive":true},{"name":"ml","conversion":0.022222222222222223,"isActive":true}]}');
  set constraints all immediate;
  if not coalesce(abs(public.base_ingredient_factor(egg_id,'ml')*45-1)<0.000000001,false) then
    raise exception 'An item-specific ml factor must resolve to pieces';
  end if;
  begin
    set constraints all deferred;
    perform public.save_inventory_item(null,'{"id":"QA-WRONG-VOLUME","name":"QA Wrong Volume","baseUom":"ml","cost":0,"units":[{"name":"ml","conversion":1,"isActive":true},{"name":"l","conversion":45,"isActive":true}]}');
    set constraints all immediate;
    raise exception 'Incorrect l to ml conversion accepted';
  exception when check_violation then null;
  end;
end $$;
select 'PASS: item-specific ml per piece and fixed litre-to-millilitre conversion';
select 'PASS: cost, direct units, stable IDs, persistent locks, archive, receipt snapshots/retry, stale and cross-item guards, unused deletion and private grants';
rollback;
