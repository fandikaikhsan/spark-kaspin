-- READ ONLY. Run after 20261130180000_staffing_store_schedule_controls.sql.
begin transaction read only;
select current_setting('transaction_read_only')='on' as read_only,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='staffing_schedule_sessions' and column_name='color') as session_color_available,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='staffing_schedule_sessions' and column_name='male_headcount') as male_target_available,
 to_regprocedure('public.staffing_store_schedule_settings(uuid,boolean,uuid)') is not null as store_settings_available,
 position('Akun tidak aktif. Hubungi manager.' in pg_get_functiondef('public.staffing_apply_update(jsonb)'::regprocedure))>0 as inactive_message_available,
 not has_function_privilege('anon','public.staffing_store_schedule_settings(uuid,boolean,uuid)','execute')
  and not has_function_privilege('authenticated','public.staffing_store_schedule_settings(uuid,boolean,uuid)','execute')
  and has_function_privilege('service_role','public.staffing_store_schedule_settings(uuid,boolean,uuid)','execute') as reads_server_only;
commit;
