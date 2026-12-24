begin;
alter table public.receivings
  add column if not exists supplier text check (length(btrim(supplier)) between 1 and 120),
  add column if not exists shipping_amount numeric(12,0) check (shipping_amount >= 0);
alter table public.receiving_lines
  add column if not exists line_total numeric(12,0) check (line_total >= 0);

create table if not exists public.receiving_photos (
  receiving_id uuid not null references public.receivings(id) on delete cascade,
  kind text not null check (kind in ('receipt','goods')),
  jpeg bytea not null check (octet_length(jpeg) between 5 and 800000),
  primary key(receiving_id, kind)
);
alter table public.receiving_photos enable row level security;
revoke all on public.receiving_photos from public, anon, authenticated;
grant select, insert on public.receiving_photos to service_role;

create or replace function public.submit_priced_receiving(
  p_id uuid, p_store uuid, p_receiver text, p_submitted_by text, p_lines jsonb,
  p_supplier text, p_shipping numeric, p_receipt_base64 text, p_goods_base64 text
) returns jsonb language plpgsql set search_path=public as $$
declare v_result jsonb; v_receipt bytea; v_goods bytea; v_row record; v_total numeric;
begin
  if p_supplier is null or length(btrim(p_supplier)) not between 1 and 120
    or p_shipping is null or p_shipping not between 0 and 999999999999 or p_shipping <> trunc(p_shipping)
    or p_receipt_base64 is null or length(p_receipt_base64) > 1066668
    or p_goods_base64 is null or length(p_goods_base64) > 1066668 then
    raise exception 'Supplier, shipping and both photos are required' using errcode='23514';
  end if;
  v_receipt := decode(p_receipt_base64,'base64');
  v_goods := decode(p_goods_base64,'base64');
  if v_receipt = v_goods then raise exception 'Photos must be different' using errcode='23514'; end if;

  v_result := public.submit_receiving(p_id,p_store,p_receiver,p_submitted_by,p_lines);
  if (v_result->>'replayed')::boolean then
    if exists (select 1 from public.receivings where id=p_id and supplier=btrim(p_supplier) and shipping_amount=p_shipping)
      and exists (select 1 from public.receiving_photos where receiving_id=p_id and kind='receipt' and jpeg=v_receipt)
      and exists (select 1 from public.receiving_photos where receiving_id=p_id and kind='goods' and jpeg=v_goods)
      and not exists (
        select 1 from jsonb_array_elements(p_lines) l(value)
        join public.receiving_lines s on s.receiving_id=p_id and s.item_id=l.value->>'itemId'
        where s.line_total is distinct from (l.value->>'lineTotal')::numeric
      ) then return v_result; end if;
    raise exception 'Receiving ID already used with different purchase details' using errcode='23505';
  end if;
  update public.receivings set supplier=btrim(p_supplier), shipping_amount=p_shipping where id=p_id;
  for v_row in select value from jsonb_array_elements(p_lines) loop
    v_total := (v_row.value->>'lineTotal')::numeric;
    if v_total is null or v_total not between 0 and 999999999999 or v_total <> trunc(v_total) then
      raise exception 'Valid receipt line total required' using errcode='23514';
    end if;
    update public.receiving_lines set line_total=v_total where receiving_id=p_id and item_id=v_row.value->>'itemId';
  end loop;
  insert into public.receiving_photos(receiving_id,kind,jpeg) values (p_id,'receipt',v_receipt),(p_id,'goods',v_goods);
  return v_result;
end $$;
revoke all on function public.submit_priced_receiving(uuid,uuid,text,text,jsonb,text,numeric,text,text) from public,anon,authenticated;
grant execute on function public.submit_priced_receiving(uuid,uuid,text,text,jsonb,text,numeric,text,text) to service_role;
notify pgrst,'reload schema';
commit;
