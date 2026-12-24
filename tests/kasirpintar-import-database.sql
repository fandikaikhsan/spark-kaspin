begin;
set local role service_role;

do $$
declare
  v_store uuid;
  v_old text := 'QA-LIVE-' || gen_random_uuid();
  v_new text := 'QA-XLSX-' || gen_random_uuid();
  v_headers jsonb;
  v_items jsonb;
  v_result jsonb;
begin
  select id into strict v_store from public.stores where location_code='SKP002' and active;
  insert into public.pos_transactions (store_id,transaction_code,receipt_number,business_date,business_hour,occurred_at,subtotal,grand_total)
    values (v_store,v_old,504,'2026-12-01',9,'2026-12-01T09:00:00+08:00',100,110);
  insert into public.pos_transaction_items (store_id,transaction_code,line_number,item_code,item_name,quantity,gross_sales)
    values (v_store,v_old,0,'LIVE','Live item',1,100);
  v_headers := (
    select jsonb_agg(jsonb_build_object('transaction_code',code,'business_date','2026-12-01','business_hour',9,
      'occurred_at','2026-12-01T09:00:00+08:00','subtotal',200,'grand_total',0,'discount_amount',200,'tax_amount',0,'payment_type','Cash'))
    from unnest(array[v_old,v_new]) as code
  );
  v_items := (
    select jsonb_agg(jsonb_build_object('transaction_code',code,'line_number',0,'item_code','XLSX',
      'item_name','Imported item','category','QA','quantity',2,'gross_sales',200))
    from unnest(array[v_old,v_new]) as code
  );
  v_result := public.import_palu_kasirpintar_sales(v_store,v_headers,v_items);
  if v_result <> '{"insertedReceipts":1,"insertedLines":1,"existingReceipts":1}'
    or not exists(select 1 from public.pos_transactions where store_id=v_store and transaction_code=v_old and receipt_number=504 and grand_total=110)
    or not exists(select 1 from public.pos_transaction_items where store_id=v_store and transaction_code=v_old and item_code='LIVE')
    or not exists(select 1 from public.pos_transactions where store_id=v_store and transaction_code=v_new and receipt_number is null and spreadsheet_imported_at is not null and grand_total=0)
    or not exists(select 1 from public.pos_transaction_items where store_id=v_store and transaction_code=v_new and item_code='XLSX' and quantity=2) then
    raise exception 'Upload did not preserve the live receipt or the free meal quantities';
  end if;
  if public.import_palu_kasirpintar_sales(v_store,v_headers,v_items) <> '{"insertedReceipts":0,"insertedLines":0,"existingReceipts":2}' then
    raise exception 'Repeated upload was not idempotent';
  end if;
end $$;

rollback;
