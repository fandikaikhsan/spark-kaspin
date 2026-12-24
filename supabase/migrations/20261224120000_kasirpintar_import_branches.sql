begin;

create or replace function public.import_kasirpintar_sales(p_store uuid, p_transactions jsonb, p_items jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_receipts integer;
  v_lines integer;
begin
  perform 1 from public.stores where id = p_store and location_code in ('SKP001', 'SKP002') and active for share;
  if not found then raise exception 'Branch is unavailable for Kasirpintar import' using errcode = '23514'; end if;

  with inserted as (
    insert into public.pos_transactions (
      store_id, transaction_code, business_date, business_hour, occurred_at, subtotal,
      grand_total, discount_amount, tax_amount, payment_type, spreadsheet_imported_at
    )
    select p_store, t.transaction_code, t.business_date, t.business_hour, t.occurred_at,
      t.subtotal, t.grand_total, t.discount_amount, t.tax_amount, t.payment_type, statement_timestamp()
    from jsonb_to_recordset(p_transactions) as t(
      transaction_code text, business_date date, business_hour smallint, occurred_at timestamptz,
      subtotal numeric, grand_total numeric, discount_amount numeric, tax_amount numeric, payment_type text
    )
    order by t.transaction_code
    on conflict (store_id, transaction_code) do nothing
    returning transaction_code
  ), inserted_lines as (
    insert into public.pos_transaction_items (
      store_id, transaction_code, line_number, item_code, item_name, category, quantity, returned_quantity, gross_sales
    )
    select p_store, i.transaction_code, i.line_number, i.item_code, i.item_name, i.category, i.quantity, 0, i.gross_sales
    from jsonb_to_recordset(p_items) as i(
      transaction_code text, line_number integer, item_code text, item_name text, category text, quantity numeric, gross_sales numeric
    )
    join inserted using (transaction_code)
    returning transaction_code
  )
  select (select count(*) from inserted), (select count(*) from inserted_lines) into v_receipts, v_lines;
  return jsonb_build_object('insertedReceipts', v_receipts, 'insertedLines', v_lines,
    'existingReceipts', jsonb_array_length(p_transactions) - v_receipts);
end;
$$;

create or replace function public.import_palu_kasirpintar_sales(p_store uuid, p_transactions jsonb, p_items jsonb)
returns jsonb language plpgsql set search_path = public as $$
begin
  perform 1 from public.stores where id = p_store and location_code = 'SKP002' and active for share;
  if not found then raise exception 'Palu is unavailable for import' using errcode = '23514'; end if;
  return public.import_kasirpintar_sales(p_store, p_transactions, p_items);
end;
$$;

create or replace function public.import_kasirpintar_inventory_sales(p_store uuid, p_transactions jsonb, p_items jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  result jsonb;
  codes text[];
begin
  result := public.import_kasirpintar_sales(p_store, p_transactions, p_items);
  codes := array(select value->>'transaction_code' from jsonb_array_elements(p_transactions));
  perform public.post_inventory_sales(p_store, codes);
  return result || jsonb_build_object('pendingDeductions', (
    select count(*) from public.inventory_sale_postings
    where store_id = p_store and transaction_code = any(codes) and cardinality(issues) > 0
  ));
end;
$$;

revoke all on function public.import_kasirpintar_sales(uuid,jsonb,jsonb), public.import_kasirpintar_inventory_sales(uuid,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.import_kasirpintar_sales(uuid,jsonb,jsonb), public.import_kasirpintar_inventory_sales(uuid,jsonb,jsonb)
  to service_role;
notify pgrst, 'reload schema';
commit;
