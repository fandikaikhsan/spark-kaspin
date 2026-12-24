begin;

create or replace function public.sync_inventory_pos_receipts(p_store uuid,p_transactions jsonb,p_items jsonb)
returns void language plpgsql set search_path=public as $$
declare codes text[];
begin
  codes:=array(select value->>'transaction_code' from jsonb_array_elements(p_transactions));
  insert into public.pos_transactions(store_id,transaction_code,receipt_number,business_date,business_hour,occurred_at,subtotal,grand_total,discount_amount,discount_name,tax_amount,payment_type,synced_at)
    select p_store,t.transaction_code,t.receipt_number,t.business_date,t.business_hour,t.occurred_at,t.subtotal,t.grand_total,t.discount_amount,t.discount_name,t.tax_amount,t.payment_type,statement_timestamp()
    from jsonb_populate_recordset(null::public.pos_transactions,p_transactions) t order by t.transaction_code
    on conflict(store_id,transaction_code) do update set receipt_number=excluded.receipt_number,business_date=excluded.business_date,business_hour=excluded.business_hour,
      occurred_at=excluded.occurred_at,subtotal=excluded.subtotal,grand_total=excluded.grand_total,discount_amount=excluded.discount_amount,
      discount_name=excluded.discount_name,tax_amount=excluded.tax_amount,payment_type=excluded.payment_type,synced_at=excluded.synced_at;

  -- Preserve stored metadata unless the POS explicitly supplies a value or null.
  update public.pos_transactions as receipt
    set customer_name = case when payload ? 'customer_name'
      then payload->>'customer_name' else receipt.customer_name end,
      table_number = case when payload ? 'table_number'
      then payload->>'table_number' else receipt.table_number end
    from jsonb_array_elements(p_transactions) as entry(payload)
    where receipt.store_id = p_store and receipt.transaction_code = payload->>'transaction_code'
      and (payload ? 'customer_name' or payload ? 'table_number');

  -- Keep surviving line records so kitchen status and its audit history survive a resync.
  delete from public.pos_transaction_items as item
    where item.store_id = p_store and item.transaction_code = any(codes)
      and not exists (
        select 1 from jsonb_to_recordset(p_items) as incoming(transaction_code text, line_number integer)
        where incoming.transaction_code = item.transaction_code and incoming.line_number = item.line_number
      );

  insert into public.pos_transaction_items as item
    (store_id, transaction_code, line_number, item_code, item_name, category, quantity, returned_quantity, gross_sales)
  select p_store, incoming.transaction_code, incoming.line_number, incoming.item_code, incoming.item_name,
    incoming.category, incoming.quantity, incoming.returned_quantity, incoming.gross_sales
  from jsonb_populate_recordset(null::public.pos_transaction_items, p_items) as incoming
  where incoming.transaction_code = any(codes)
  order by incoming.transaction_code, incoming.line_number
  on conflict (store_id, transaction_code, line_number) do update set
    item_code = excluded.item_code, item_name = excluded.item_name, category = excluded.category,
    quantity = excluded.quantity, returned_quantity = excluded.returned_quantity, gross_sales = excluded.gross_sales
  where (item.item_code, item.item_name, item.category, item.quantity, item.returned_quantity, item.gross_sales)
    is distinct from (excluded.item_code, excluded.item_name, excluded.category, excluded.quantity, excluded.returned_quantity, excluded.gross_sales);
  perform public.post_inventory_sales(p_store,codes);
end $$;

notify pgrst, 'reload schema';
commit;
