-- READ ONLY: inventory for a Staffing data reset on an existing Spark database.
-- Verify the Supabase project name/reference in the dashboard before running.
-- This query does not delete data, change settings, or contact Telegram.
-- The proposed scope keeps POS, dashboard accounts, and organization/group setup.
-- Estimated row counts are informational; they are not a backup or integrity check.
begin transaction read only;
set local statement_timeout = '30s';

with tables_checked as (
  select c.oid, n.nspname as schema_name, c.relname as table_name,
    c.relrowsecurity as rls,
    s.n_live_tup as estimated_rows,
    case
      when c.relname in (
        'staffing_regions', 'staffing_store_regions',
        'staffing_manager_regions', 'staffing_groups',
        'staffing_schedule_roles', 'staffing_schedule_sessions'
      ) then 'preserve_organization_and_group_setup'
      when left(c.relname, 9) = 'staffing_' then 'review_for_staffing_reset'
      else 'preserve'
    end as proposed_scope
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  left join pg_stat_user_tables s on s.relid = c.oid
  where n.nspname = 'public' and c.relkind in ('r', 'p')
), related_foreign_keys as (
  select co.conname as constraint_name,
    sn.nspname as source_schema, sc.relname as source_table,
    tn.nspname as target_schema, tc.relname as target_table,
    pg_get_constraintdef(co.oid) as definition,
    (sn.nspname <> 'public' or left(sc.relname, 9) <> 'staffing_')
      and tn.nspname = 'public' and left(tc.relname, 9) = 'staffing_'
      as external_table_references_staffing
  from pg_constraint co
  join pg_class sc on sc.oid = co.conrelid
  join pg_namespace sn on sn.oid = sc.relnamespace
  join pg_class tc on tc.oid = co.confrelid
  join pg_namespace tn on tn.oid = tc.relnamespace
  where co.contype = 'f' and (
    (sn.nspname = 'public' and left(sc.relname, 9) = 'staffing_') or
    (tn.nspname = 'public' and left(tc.relname, 9) = 'staffing_')
  )
), staffing_sequences as (
  select schemaname as schema_name, sequencename as sequence_name,
    start_value, increment_by
  from pg_sequences
  where schemaname = 'public' and left(sequencename, 9) = 'staffing_'
)
select jsonb_build_object(
  'read_only', current_setting('transaction_read_only'),
  'database_name', current_database(),
  'project_verification', 'Confirm the project name/reference in Supabase; database_name alone does not identify the project.',
  'tables', (select coalesce(jsonb_agg(to_jsonb(t) - 'oid' order by t.table_name), '[]'::jsonb) from tables_checked t),
  'staffing_foreign_keys', (select coalesce(jsonb_agg(to_jsonb(f) order by f.source_schema, f.source_table, f.constraint_name), '[]'::jsonb) from related_foreign_keys f),
  'external_references_need_review', (select count(*) from related_foreign_keys where external_table_references_staffing),
  'staffing_sequences', (select coalesce(jsonb_agg(to_jsonb(s) order by s.sequence_name), '[]'::jsonb) from staffing_sequences s),
  'dashboard_accounts_and_roles', (select coalesce(jsonb_object_agg(role, total), '{}'::jsonb) from (select role, count(*) as total from public.app_users group by role) u)
) as staffing_reset_preflight;

commit;
