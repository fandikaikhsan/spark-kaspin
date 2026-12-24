-- Preserve receipt discounts separately from tax. Old worker imports stay readable.
begin;
alter table public.pos_transactions add column if not exists discount_amount numeric(14,2);
alter table public.pos_transactions add column if not exists discount_name text;
alter table public.pos_transactions add column if not exists tax_amount numeric(14,2);

-- Allocate the receipt-level discount proportionally across its existing item
-- subtotals. Quantities/gross item amounts are untouched (including staff meals).
create or replace view public.pos_hourly_item_net_sales
with (security_invoker=true) as
with priced as (
  select t.store_id,t.business_date,t.business_hour,i.item_code,i.item_name,i.category,
    greatest(i.quantity-i.returned_quantity,0) as quantity,i.gross_sales,
    sum(i.gross_sales) over(partition by t.store_id,t.transaction_code) as line_total,
    case when t.discount_amount is not null then t.subtotal-t.discount_amount
      else least(t.subtotal,t.grand_total) end as net_sales
  from public.pos_transactions t join public.pos_transaction_items i
    on i.store_id=t.store_id and i.transaction_code=t.transaction_code
)
select store_id,business_date,business_hour,item_code,max(item_name) as item_name,max(category) as category,
  sum(quantity) as quantity,
  sum(case when line_total<>0 then gross_sales*net_sales/line_total else 0 end) as revenue
from priced group by store_id,business_date,business_hour,item_code;
revoke all on public.pos_hourly_item_net_sales from public,anon,authenticated;
grant select on public.pos_hourly_item_net_sales to service_role;
notify pgrst,'reload schema';
commit;
