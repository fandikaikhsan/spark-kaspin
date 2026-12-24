begin;
alter table public.receivings
  add column if not exists note text check (length(btrim(note)) between 1 and 1000);

create or replace function public.submit_priced_receiving(
  p_id uuid, p_store uuid, p_receiver text, p_submitted_by text, p_lines jsonb,
  p_supplier text, p_shipping numeric, p_receipt_base64 text, p_goods_base64 text, p_note text
) returns jsonb language plpgsql set search_path=public as $$
declare
  v_result jsonb;
  v_note text := nullif(btrim(p_note), '');
begin
  if length(v_note) > 1000 then
    raise exception 'Receiving note exceeds 1000 characters' using errcode='23514';
  end if;
  v_result := public.submit_priced_receiving(p_id,p_store,p_receiver,p_submitted_by,p_lines,p_supplier,p_shipping,p_receipt_base64,p_goods_base64);
  if (v_result->>'replayed')::boolean then
    if (select note from public.receivings where id=p_id) is distinct from v_note then
      raise exception 'Receiving ID already used with a different note' using errcode='23505';
    end if;
  elsif v_note is not null then
    update public.receivings set note=v_note where id=p_id;
  end if;
  return v_result;
end $$;
revoke all on function public.submit_priced_receiving(uuid,uuid,text,text,jsonb,text,numeric,text,text,text) from public,anon,authenticated;
grant execute on function public.submit_priced_receiving(uuid,uuid,text,text,jsonb,text,numeric,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
