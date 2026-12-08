-- Read-only postflight for 20261208090000_pos_item_status_tracking.sql
select jsonb_build_object(
  'item_columns', (select jsonb_agg(jsonb_build_object('column', column_name, 'nullable', is_nullable, 'default', column_default) order by column_name)
                   from information_schema.columns
                   where table_schema = 'public' and table_name = 'pos_transaction_items' and column_name in ('status', 'done_at')),
  'events_table_exists', to_regclass('public.pos_item_status_events') is not null,
  'events_rls_enabled', (select relrowsecurity from pg_class where oid = to_regclass('public.pos_item_status_events')),
  'trigger_exists', exists (select 1 from pg_trigger where tgname = 'pos_item_status_change' and not tgisinternal),
  'in_realtime_publication', exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pos_item_status_events'),
  'items_with_unknown_status', (select count(*) from public.pos_transaction_items where status not in ('pending', 'done'))
) as pos_item_status_postflight;
