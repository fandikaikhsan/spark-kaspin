-- Audit POS data on the database targeted by the demo worker. Review 0_store_inventory.
-- The UUIDs below came from the spark-kaspin main branch. Update them if the worker targets another database.
-- In the output, `palu` denotes the comparison store Sarkop Tanjung Satu. Its demo identity is unverified.
-- Use transaction codes from the manual test receipts in receipt_codes when available.
-- The result shows credential presence and equality without exposing token values.
with settings as (
  select
    date '2026-12-09' as first_date,
    date '2026-12-12' as last_date,
    '658fc576-2940-4bb4-9b79-a0c1519ff7a0'::uuid as jatinangor_store_id,
    'f5fc6b5f-6ecf-4f2b-9258-df4ec23dd07e'::uuid as palu_store_id,
    array[]::text[] as receipt_codes
), store_inventory as (
  select s.id, s.name, s.time_zone, s.utc_offset, s.is_default, s.active,
    s.created_at, s.updated_at
  from public.stores s
), matched_stores as (
  select s.id, s.name, s.time_zone, s.utc_offset, s.is_default, s.active, b.branch
  from settings cfg
  cross join lateral (values
    ('jatinangor', cfg.jatinangor_store_id),
    ('palu', cfg.palu_store_id)
  ) b(branch, store_id)
  join store_inventory s on s.id = b.store_id
    or (b.store_id is null and s.name ~* ('(^|[^[:alnum:]])' || b.branch || '([^[:alnum:]]|$)'))
), store_resolution as (
  select
    count(*) filter (where branch = 'jatinangor') as jatinangor_matches,
    count(*) filter (where branch = 'palu') as palu_matches,
    count(distinct id) as distinct_stores
  from matched_stores
), stores as (
  select s.* from matched_stores s cross join store_resolution r
  where r.jatinangor_matches = 1 and r.palu_matches = 1 and r.distinct_stores = 2
), credentials as (
  select s.branch, c.access_token, c.refresh_token, c.access_token_expires_at, c.updated_at
  from stores s left join public.integration_credentials c on c.store_id = s.id and c.provider = 'pos'
), sales as (
  select t.*, s.branch, t.occurred_at at time zone s.time_zone as local_timestamp
  from stores s join public.pos_transactions t on t.store_id = s.id cross join settings cfg
  where t.business_date between cfg.first_date and cfg.last_date
), pairs as (
  select p.transaction_code, p.business_date, p.grand_total,
    p.store_id as palu_id, j.store_id as jatinangor_id,
    row(p.receipt_number, p.business_date, p.local_timestamp, p.subtotal, p.grand_total, p.payment_type) =
    row(j.receipt_number, j.business_date, j.local_timestamp, j.subtotal, j.grand_total, j.payment_type) as same_header
  from sales p join sales j on j.transaction_code = p.transaction_code
  where p.branch = 'palu' and j.branch = 'jatinangor'
), compared as (
  select p.*,
    case
      when not p.same_header then 'code_only'
      when lines.palu_items is null or lines.jatinangor_items is null then 'same_header_missing_lines'
      when lines.palu_items = lines.jatinangor_items then 'same_header_and_lines'
      else 'same_header_different_lines'
    end as match_type
  from pairs p
  left join lateral (
    select
      jsonb_agg(x.item order by x.line_number) filter (where x.store_id = p.palu_id) as palu_items,
      jsonb_agg(x.item order by x.line_number) filter (where x.store_id = p.jatinangor_id) as jatinangor_items
    from (
      select i.store_id, i.line_number, jsonb_build_array(i.line_number, i.item_code, i.item_name,
        i.category, i.quantity, i.returned_quantity, i.gross_sales) as item
      from public.pos_transaction_items i
      where p.same_header and i.transaction_code = p.transaction_code
        and i.store_id in (p.palu_id, p.jatinangor_id)
    ) x
  ) lines on true
), sales_by_date as (
  select business_date,
    count(*) filter (where branch = 'palu') as palu_orders,
    count(*) filter (where branch = 'jatinangor') as jatinangor_orders
  from sales group by business_date
), matches_by_date as (
  select business_date,
    count(*) filter (where match_type = 'same_header_and_lines') as same_header_and_lines,
    count(*) filter (where match_type = 'same_header_missing_lines') as same_header_missing_lines,
    count(*) filter (where match_type = 'same_header_different_lines') as same_header_different_lines,
    count(*) filter (where match_type = 'code_only') as code_only,
    coalesce(sum(grand_total) filter (where match_type = 'same_header_and_lines'), 0) as palu_total_for_full_matches
  from compared group by business_date
), sync_by_date as (
  select s.branch, r.business_date, r.trigger,
    count(*) filter (where r.status = 'success') as successful_runs,
    count(*) filter (where r.status = 'failed') as failed_runs,
    count(*) filter (where r.status = 'running') as running_runs,
    sum(r.failed_cycles) as failed_cycles,
    min(r.started_at) as first_retained_run_at,
    max(r.completed_at) filter (where r.status = 'success') as last_success_at
  from stores s join public.sync_runs r on r.store_id = s.id cross join settings cfg
  where r.business_date between cfg.first_date and cfg.last_date
  group by s.branch, r.business_date, r.trigger
), receipt_lookup as (
  select s.branch, code.transaction_code, t.business_date, t.receipt_number, t.occurred_at,
    t.grand_total, t.transaction_code is not null as found
  from stores s cross join settings cfg cross join unnest(cfg.receipt_codes) as code(transaction_code)
  left join public.pos_transactions t on t.store_id = s.id and t.transaction_code = code.transaction_code
)
select '0_store_inventory' as section, coalesce(jsonb_agg(to_jsonb(s) order by s.name), '[]'::jsonb) as details
from store_inventory s
union all
select '1_store_selection', jsonb_build_object(
  'first_date', cfg.first_date,
  'last_date', cfg.last_date,
  'jatinangor_store_id_override', cfg.jatinangor_store_id,
  'palu_store_id_override', cfg.palu_store_id,
  'jatinangor_matches', r.jatinangor_matches,
  'palu_matches', r.palu_matches,
  'matched_stores', coalesce((select jsonb_agg(to_jsonb(s) order by s.branch, s.name) from matched_stores s), '[]'::jsonb),
  'one_store_per_branch', (select count(*) = 2 from stores)
)
from settings cfg cross join store_resolution r
union all
select '2_credentials', jsonb_build_object(
  'stores', coalesce((select jsonb_agg(jsonb_build_object(
    'branch', branch, 'has_access_token', nullif(access_token, '') is not null,
    'has_refresh_token', nullif(refresh_token, '') is not null,
    'access_token_expires_at', access_token_expires_at, 'updated_at', updated_at
  ) order by branch) from credentials), '[]'::jsonb),
  'same_saved_access_token', (select nullif(p.access_token, '') = nullif(j.access_token, '') from credentials p, credentials j
    where p.branch = 'palu' and j.branch = 'jatinangor'),
  'same_saved_refresh_token', (select nullif(p.refresh_token, '') = nullif(j.refresh_token, '') from credentials p, credentials j
    where p.branch = 'palu' and j.branch = 'jatinangor')
)
union all
select '3_daily_overlap', coalesce(jsonb_agg(jsonb_build_object(
  'business_date', d.business_date,
  'palu_orders', coalesce(s.palu_orders, 0),
  'jatinangor_orders', coalesce(s.jatinangor_orders, 0),
  'same_header_and_lines', coalesce(m.same_header_and_lines, 0),
  'same_header_missing_lines', coalesce(m.same_header_missing_lines, 0),
  'same_header_different_lines', coalesce(m.same_header_different_lines, 0),
  'code_only', coalesce(m.code_only, 0),
  'palu_total_for_full_matches', coalesce(m.palu_total_for_full_matches, 0)
) order by d.business_date), '[]'::jsonb)
from settings cfg cross join generate_series(0, cfg.last_date - cfg.first_date) as dates(day_offset)
cross join lateral (select cfg.first_date + dates.day_offset as business_date) d
left join sales_by_date s using (business_date)
left join matches_by_date m using (business_date)
where exists (select 1 from stores)
union all
select '4_overlap_sample', coalesce(jsonb_agg(to_jsonb(c) order by c.business_date desc, c.transaction_code), '[]'::jsonb)
from (
  select business_date, transaction_code, match_type, grand_total as palu_grand_total
  from compared order by business_date desc, transaction_code limit 50
) c
union all
select '5_sync_runs', coalesce(jsonb_agg(to_jsonb(r) order by r.business_date, r.branch, r.trigger), '[]'::jsonb)
from sync_by_date r
union all
select '6_manual_receipts', coalesce(jsonb_agg(to_jsonb(r) order by r.transaction_code, r.branch), '[]'::jsonb)
from receipt_lookup r
order by section;
