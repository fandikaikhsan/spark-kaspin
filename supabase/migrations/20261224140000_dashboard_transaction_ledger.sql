create or replace view public.dashboard_transaction_ledger
with (security_invoker = true) as
select store_id, 'pos'::text as source, transaction_code, receipt_number,
       null::text as order_id, occurred_at, subtotal, grand_total, discount_amount,
       discount_name, tax_amount, payment_type, null::numeric as payout,
       concat_ws(' ', transaction_code, receipt_number::text) as search_text
from public.pos_transactions
union all
select store_id, platform, transaction_id, null::bigint, order_id, occurred_at,
       null::numeric, reported_sales, null::numeric, null::text, null::numeric,
       null::text, payout, concat_ws(' ', transaction_id, order_id)
from public.platform_payments;

revoke all on public.dashboard_transaction_ledger from public, anon, authenticated;
grant select on public.dashboard_transaction_ledger to service_role;
notify pgrst, 'reload schema';
