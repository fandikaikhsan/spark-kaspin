begin;
alter table public.receivings
  add column if not exists tax_amount numeric(12,0) check (tax_amount >= 0);

create or replace function public.submit_priced_receiving(
  p_id uuid, p_store uuid, p_receiver text, p_submitted_by text, p_lines jsonb,
  p_supplier text, p_shipping numeric, p_receipt_base64 text, p_goods_base64 text, p_note text, p_tax numeric
) returns jsonb language plpgsql set search_path=public as $$
declare v_result jsonb;
begin
  if p_tax not between 0 and 999999999999 or p_tax <> trunc(p_tax) then
    raise exception 'Invalid receiving tax amount' using errcode='23514';
  end if;
  v_result := public.submit_priced_receiving(p_id,p_store,p_receiver,p_submitted_by,p_lines,p_supplier,p_shipping,p_receipt_base64,p_goods_base64,p_note);
  if (v_result->>'replayed')::boolean then
    if (select tax_amount from public.receivings where id=p_id) is distinct from p_tax then
      raise exception 'Receiving ID already used with a different tax amount' using errcode='23505';
    end if;
  elsif p_tax is not null then
    update public.receivings set tax_amount=p_tax where id=p_id;
  end if;
  return v_result;
end $$;
revoke all on function public.submit_priced_receiving(uuid,uuid,text,text,jsonb,text,numeric,text,text,text,numeric) from public,anon,authenticated;
grant execute on function public.submit_priced_receiving(uuid,uuid,text,text,jsonb,text,numeric,text,text,text,numeric) to service_role;
notify pgrst,'reload schema';
commit;
