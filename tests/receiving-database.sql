-- Local integration checks. All receiving/catalog fixtures are rolled back.
begin;
do $$
declare v_store uuid; v_id uuid:=gen_random_uuid(); v_bad uuid:=gen_random_uuid(); v_lines jsonb; v_result jsonb;
  v_priced uuid:=gen_random_uuid(); v_optional uuid:=gen_random_uuid(); v_priced_lines jsonb; v_reference text;
  v_revision timestamptz; v_before bigint; v_received timestamptz;
begin
  select id into v_store from public.stores where active order by is_default desc,id limit 1;
  if v_store is null then raise exception 'Active local store required'; end if;
  select count(*) into v_before from public.stock_opnames;
  perform public.save_inventory_item(null,'{"id":"QA-RECEIVING-BEEF","name":"QA Receiving Beef","baseUom":"g","purchasePrice":50000,"purchaseQuantity":1,"purchaseUnitName":"pack","purchaseConversion":500}');
  perform public.save_inventory_item(null,'{"id":"QA-RECEIVING-WATER","name":"QA Receiving Water","baseUom":"pcs","purchasePrice":5000,"purchaseQuantity":1,"purchaseUnitName":"bottle","purchaseConversion":1}');
  set constraints all immediate; set constraints all deferred;
  select jsonb_agg(jsonb_build_object('itemId',id,'quantity',case when id='QA-RECEIVING-BEEF' then 10 else 1.5 end,'itemUpdatedAt',updated_at) order by id) into v_lines
    from public.items where id in ('QA-RECEIVING-BEEF','QA-RECEIVING-WATER');
  v_result:=public.submit_receiving(v_id,v_store,'Andi Salsa','qa-receiving',v_lines);
  set constraints all immediate; set constraints all deferred;
  if v_result->>'replayed'<>'false' or (select count(*) from public.receiving_lines where receiving_id=v_id)<>2 then raise exception 'Delivery not fully saved'; end if;
  if (select quantity from public.receiving_lines where receiving_id=v_id and item_id='QA-RECEIVING-WATER')<>1.5 then raise exception 'Fraction lost'; end if;
  if not exists(select 1 from public.receiving_lines where receiving_id=v_id and item_id='QA-RECEIVING-BEEF' and purchase_unit_name='pack' and purchase_conversion=500 and quantity=10) then raise exception 'Wrong catalog unit'; end if;
  if not exists(select 1 from public.inventory_movements where receiving_id=v_id and store_id=v_store
    and source_id=v_id::text and item_id='QA-RECEIVING-BEEF' and quantity_delta=5000 and main_unit='g') then
    raise exception 'Receiving movement was not recorded in the Main Unit';
  end if;
  if not exists(select 1 from public.inventory_operations where store_id=v_store and source_id=v_id::text and kind='receiving' and reference like 'R-%') then
    raise exception 'Receiving was not listed in Operations';
  end if;
  select received_at into v_received from public.receivings where id=v_id;
  if v_received is null then raise exception 'Server receipt time missing'; end if;
  if (select count(*) from public.stock_opnames)<>v_before then raise exception 'Physical counts were overwritten'; end if;
  v_priced_lines:=jsonb_set(jsonb_set(v_lines,'{0,lineTotal}','138000'),'{1,lineTotal}','15000');
  v_result:=public.submit_priced_receiving(v_priced,v_store,'Andi Salsa','qa-receiving',v_priced_lines,'Pemasok Palu',20000,'/9j/Af/Z','/9j/Av/Z',null,10000);
  v_reference:=v_result->>'referenceNumber';
  if v_result->>'replayed'<>'false'
    or v_reference is null
    or (select count(*) from public.receiving_photos where receiving_id=v_priced)<>2
    or (select sum(line_total) from public.receiving_lines where receiving_id=v_priced)<>153000
    or (select tax_amount from public.receivings where id=v_priced) is distinct from 10000
    or (select shipping_amount from public.receivings where id=v_priced)<>20000 then
    raise exception 'Receipt details were not saved together';
  end if;
  v_result:=public.submit_priced_receiving(v_priced,v_store,'Andi Salsa','qa-receiving',v_priced_lines,'Pemasok Palu',20000,'/9j/Af/Z','/9j/Av/Z',null,10000);
  if v_result->>'replayed'<>'true' or v_result->>'referenceNumber' is distinct from v_reference then raise exception 'Receipt details replay failed'; end if;
  begin
    perform public.submit_priced_receiving(v_priced,v_store,'Andi Salsa','qa-receiving',v_priced_lines,'Pemasok Palu',20000,'/9j/Af/Z','/9j/Av/Z',null,11000);
    raise exception 'Conflicting receiving tax replay accepted';
  exception when unique_violation then null; end;
  v_result:=public.submit_priced_receiving(v_optional,v_store,'Andi Salsa','qa-receiving',v_priced_lines,null,null,'/9j/Af/Z','/9j/Av/Z',' Barang datang sore. ');
  if v_result->>'referenceNumber' is null or v_result->>'referenceNumber'=v_reference
    or not exists(select 1 from public.receivings where id=v_optional and supplier is null and shipping_amount is null and note='Barang datang sore.') then
    raise exception 'Optional purchase details or unique reference failed';
  end if;
  v_result:=public.submit_priced_receiving(v_optional,v_store,'Andi Salsa','qa-receiving',v_priced_lines,' ',null,'/9j/Af/Z','/9j/Av/Z','Barang datang sore.');
  if v_result->>'replayed'<>'true' then raise exception 'Receipt without supplier or shipping failed to replay'; end if;
  begin
    perform public.submit_priced_receiving(v_optional,v_store,'Andi Salsa','qa-receiving',v_priced_lines,null,null,'/9j/Af/Z','/9j/Av/Z','Different note');
    raise exception 'Conflicting receiving note replay accepted';
  exception when unique_violation then null; end;
  begin
    perform public.submit_priced_receiving(v_priced,v_store,'Andi Salsa','qa-receiving',v_priced_lines,'Pemasok Palu',21000,'/9j/Af/Z','/9j/Av/Z');
    raise exception 'Conflicting receipt details replay accepted';
  exception when unique_violation then null; end;
  begin
    perform public.submit_priced_receiving(v_bad,v_store,'Andi Salsa','qa-receiving',v_lines,'Pemasok Palu',20000,'/9j/Af/Z','/9j/Av/Z');
    raise exception 'Missing receipt line amounts accepted';
  exception when check_violation then null; end;
  if exists(select 1 from public.receivings where id=v_bad) or has_table_privilege('anon','public.receiving_photos','select') then
    raise exception 'Partial receipt or public photo access';
  end if;
  v_result:=public.submit_receiving(v_id,v_store,'Andi Salsa','qa-receiving',v_lines);
  if v_result->>'replayed'<>'true' then raise exception 'Retry created another delivery'; end if;
  if (select count(*) from public.inventory_movements where receiving_id=v_id)<>2 then raise exception 'Retry duplicated movement lines'; end if;
  begin
    perform public.submit_receiving(v_id,v_store,'Chandra','qa-receiving',v_lines); raise exception 'Conflicting retry accepted';
  exception when unique_violation then null; end;
  begin
    perform public.submit_receiving(v_bad,v_store,'Andi Salsa','qa-receiving','[]'); raise exception 'Empty delivery accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_receiving(v_bad,v_store,'Unknown','qa-receiving',v_lines); raise exception 'Unknown receiver accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_receiving(v_bad,v_store,'Andi Salsa','qa-receiving',jsonb_set(v_lines,'{1,itemId}','"QA-RECEIVING-NONEXISTENT"')); raise exception 'Unknown item accepted';
  exception when no_data_found then null; end;
  begin
    perform public.submit_receiving(v_bad,v_store,'Andi Salsa','qa-receiving',jsonb_set(v_lines,'{1,quantity}','0')); raise exception 'Zero received quantity accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_receiving(v_bad,v_store,'Andi Salsa','qa-receiving',jsonb_set(v_lines,'{1}',v_lines->0)); raise exception 'Duplicate item accepted';
  exception when unique_violation then null; end;
  if exists(select 1 from public.receivings where id=v_bad) then raise exception 'Failed receipt left partial data'; end if;
  update public.stores set active=false where id=v_store;
  begin
    perform public.submit_receiving(v_bad,v_store,'Andi Salsa','qa-receiving',v_lines); raise exception 'Inactive store accepted';
  exception when check_violation then null; end;
  update public.stores set active=true where id=v_store;
  -- Used units are immutable; name/cost edits preserve receipt snapshots and retries.
  begin
    perform public.save_inventory_item('QA-RECEIVING-BEEF','{"name":"QA Renamed Beef","baseUom":"g","purchasePrice":70000,"purchaseQuantity":1,"purchaseUnitName":"carton","purchaseConversion":1000}');
    raise exception 'Used receiving unit changed';
  exception when check_violation then null; end;
  perform public.save_inventory_item('QA-RECEIVING-BEEF','{"name":"QA Renamed Beef","baseUom":"g","purchasePrice":70000,"purchaseQuantity":1,"purchaseUnitName":"pack","purchaseConversion":500}');
  begin
    perform public.submit_receiving(v_bad,v_store,'Andi Salsa','qa-receiving',v_lines); raise exception 'Stale unit accepted';
  exception when serialization_failure then null; end;
  v_result:=public.submit_receiving(v_id,v_store,'Andi Salsa','qa-receiving',v_lines);
  if v_result->>'replayed'<>'true' or (select received_at from public.receivings where id=v_id)<>v_received then raise exception 'Retry rewrote history'; end if;
  if not exists(select 1 from public.receiving_lines where receiving_id=v_id and item_id='QA-RECEIVING-BEEF' and item_name='QA Receiving Beef' and purchase_unit_name='pack' and purchase_conversion=500) then raise exception 'Catalog edit rewrote received unit'; end if;
  begin
    perform public.delete_inventory_item('QA-RECEIVING-BEEF'); raise exception 'Used item deleted';
  exception when foreign_key_violation then null; end;
  begin
    delete from public.receiving_lines where receiving_id=v_id;
    set constraints all immediate; raise exception 'Empty saved receiving accepted';
  exception when check_violation then null; end;
  set constraints all deferred;
  if has_table_privilege('anon','public.receivings','select') or has_table_privilege('authenticated','public.receiving_lines','insert')
    or has_table_privilege('anon','public.inventory_operations','select') or has_table_privilege('authenticated','public.inventory_movements','insert')
    or has_function_privilege('anon','public.submit_receiving(uuid,uuid,text,text,jsonb)','execute') then raise exception 'Public receiving access granted'; end if;
  delete from public.receivings where id=v_id;
  set constraints all immediate;
  if exists(select 1 from public.receiving_lines where receiving_id=v_id) then raise exception 'Orphaned receipt lines'; end if;
end;
$$;
rollback;
