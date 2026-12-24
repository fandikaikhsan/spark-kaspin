-- One-time employee data reset, not a schema migration.
-- Keeps POS, stores, POS credentials, dashboard accounts, regions, manager access,
-- store-region mappings, Telegram group mappings, functions and permissions.
-- Clears employee profiles/Telegram links and all Staffing activity/financial data.
--
-- Before use: verify the Supabase project, take a backup, and pause Staffing writes
-- and Staffing message delivery on every dashboard/worker sharing this database.
-- Keep the POS poller running; pause only its Staffing notification retry path.
-- Review pending Telegram updates before resuming the bot after the reset.
--
-- Run this ENTIRE file. It defaults to a rehearsal: the final ROLLBACK undoes it.
-- After reviewing the rehearsal report, change ONLY the final ROLLBACK to COMMIT
-- and run the entire file again during the same Staffing maintenance window.
-- A script error aborts the transaction; issue ROLLBACK before another attempt.
-- Postgres sequences intentionally continue, so new staff codes are not reused.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp;

create temporary table staffing_reset_report (
  table_name text primary key,
  action text not null,
  rows_before bigint not null,
  rows_after bigint not null
) on commit drop;

do $reset$
declare
  reset_names constant text[] := array[
    'staffing_absence_fines',
    'staffing_attempts',
    'staffing_attendance_batch_members',
    'staffing_attendance_batches',
    'staffing_audit',
    'staffing_bonuses',
    'staffing_cash_ledger',
    'staffing_discipline',
    'staffing_events',
    'staffing_inbox',
    'staffing_leave_entries',
    'staffing_link_tokens',
    'staffing_operation_keys',
    'staffing_outbox',
    'staffing_overtime_requests',
    'staffing_payroll_deliveries',
    'staffing_payroll_rules',
    'staffing_payrolls',
    'staffing_private_flows',
    'staffing_profile_photos',
    'staffing_reports',
    'staffing_requests',
    'staffing_schedule_days_off',
    'staffing_sessions',
    'staffing_shift_requests',
    'staffing_shifts',
    'staffing_staff',
    'staffing_swap_flows',
    'staffing_time_approvals',
    'staffing_unplanned_sessions',
    'staffing_warning_deliveries',
    'staffing_warning_events',
    'staffing_warning_sequences',
    'staffing_warnings'
  ];
  setup_names constant text[] := array[
    'staffing_regions', 'staffing_store_regions',
    'staffing_manager_regions', 'staffing_groups',
    'staffing_schedule_roles', 'staffing_schedule_sessions'
  ];
  preserve_names text[] := array[
    'staffing_regions', 'staffing_store_regions',
    'staffing_manager_regions', 'staffing_groups', 'app_users'
  ];
  targets oid[];
  target_list text;
  unexpected text;
  v_table text;
  n_before bigint;
  n_after bigint;
  preserved jsonb := '{}'::jsonb;
  fingerprint text;
begin
  -- Session/role catalogs are setup, including on older installations where
  -- the optional scheduling update has not been applied yet.
  preserve_names := preserve_names || array(
    select x from unnest(array['staffing_schedule_roles','staffing_schedule_sessions']) x
    where to_regclass(format('public.%I',x)) is not null
  );
  if to_regclass('public.staffing_staff') is null then
    raise exception 'STAFFING_RESET_NOT_INSTALLED: no employee table exists';
  end if;

  -- Every preserved configuration table must exist. Partial setup needs review.
  foreach v_table in array preserve_names loop
    if to_regclass(format('public.%I', v_table)) is null then
      raise exception 'STAFFING_RESET_SETUP_MISSING: %', v_table;
    end if;
  end loop;

  -- A future/unreviewed table is a stop condition, never an automatic target.
  select string_agg(c.relname, ', ' order by c.relname) into unexpected
  from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
  where ns.nspname = 'public' and c.relkind in ('r', 'p', 'f')
    and left(c.relname, 9) = 'staffing_'
    and not (c.relname = any(reset_names || setup_names));
  if unexpected is not null then
    raise exception 'STAFFING_RESET_UNKNOWN_TABLE: %', unexpected;
  end if;

  -- Older installed versions may lack later feature tables; only explicit names
  -- that actually exist are selected. The SQL does not create missing tables.
  select array_agg(c.oid order by c.relname),
    string_agg(format('%I.%I', ns.nspname, c.relname), ', ' order by c.relname)
    into targets, target_list
  from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
  where ns.nspname = 'public' and c.relname = any(reset_names)
    and c.relkind in ('r', 'p', 'f');

  -- This repository uses ordinary tables. Refuse inheritance/partition layouts
  -- that could expand a TRUNCATE beyond the reviewed allow-list.
  if exists(select 1 from pg_class where oid = any(targets) and relkind <> 'r')
    or exists(select 1 from pg_inherits where inhrelid = any(targets) or inhparent = any(targets)) then
    raise exception 'STAFFING_RESET_UNSUPPORTED_LAYOUT: partition/inheritance/foreign table';
  end if;

  -- Lock only employee/activity tables. Fail quickly rather than wait indefinitely.
  execute 'lock table ' || target_list || ' in access exclusive mode';

  -- Never follow a foreign key into an account, setup, POS, or other table.
  select string_agg(co.conrelid::regclass::text || '.' || quote_ident(co.conname), ', ')
    into unexpected
  from pg_constraint co
  where co.contype = 'f' and co.confrelid = any(targets)
    and not (co.conrelid = any(targets));
  if unexpected is not null then
    raise exception 'STAFFING_RESET_EXTERNAL_DEPENDENCY: %', unexpected;
  end if;

  -- TRUNCATE skips DELETE triggers, but a custom TRUNCATE trigger could modify
  -- unrelated tables. Stop if one exists, even if it is currently disabled.
  if exists(select 1 from pg_trigger where tgrelid = any(targets)
      and not tgisinternal and (tgtype::integer & 32) <> 0) then
    raise exception 'STAFFING_RESET_CUSTOM_TRUNCATE_TRIGGER: review before resetting';
  end if;

  foreach v_table in array preserve_names loop
    execute format(
      'select count(*), md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text, ''[]'')) from public.%I t',
      v_table
    ) into n_before, fingerprint;
    preserved := preserved || jsonb_build_object(v_table, fingerprint);
    insert into pg_temp.staffing_reset_report values(v_table, 'preserve', n_before, n_before);
  end loop;

  foreach v_table in array reset_names loop
    if to_regclass(format('public.%I', v_table)) is not null then
      execute format('select count(*) from public.%I', v_table) into n_before;
      insert into pg_temp.staffing_reset_report values(v_table, 'clear', n_before, 0);
    end if;
  end loop;

  -- One statement handles mutual Staffing foreign keys. RESTRICT forbids any
  -- implicit expansion. CONTINUE IDENTITY leaves every numbering sequence alone.
  execute 'truncate table ' || target_list || ' continue identity restrict';

  foreach v_table in array reset_names loop
    if to_regclass(format('public.%I', v_table)) is not null then
      execute format('select count(*) from public.%I', v_table) into n_after;
      if n_after <> 0 then
        raise exception 'STAFFING_RESET_NOT_EMPTY: %', v_table;
      end if;
      update pg_temp.staffing_reset_report r set rows_after = n_after where r.table_name = v_table;
    end if;
  end loop;

  foreach v_table in array preserve_names loop
    execute format(
      'select count(*), md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text, ''[]'')) from public.%I t',
      v_table
    ) into n_after, fingerprint;
    if fingerprint is distinct from preserved ->> v_table then
      raise exception 'STAFFING_RESET_PRESERVED_DATA_CHANGED: %', v_table;
    end if;
    update pg_temp.staffing_reset_report r set rows_after = n_after where r.table_name = v_table;
  end loop;
end;
$reset$;

-- These results describe the transaction BEFORE the final ROLLBACK/COMMIT.
-- No employee records, passwords, POS credentials, or bot tokens are returned.
select * from pg_temp.staffing_reset_report order by action, table_name;

rollback;
