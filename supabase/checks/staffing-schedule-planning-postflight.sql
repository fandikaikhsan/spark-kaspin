-- READ ONLY. Run after 20261130140000_staffing_schedule_planning.sql.
-- Does not send Telegram messages or change schedules.
begin transaction read only;
select
 current_setting('transaction_read_only')='on' as read_only,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='staffing_staff' and column_name='gender') as gender_available,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='staffing_staff' and column_name='schedule_preferences') as preferences_available,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='staffing_schedule_sessions' and column_name='headcount') as session_targets_available,
 to_regprocedure('staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)') is not null as preference_editor_available,
 to_regprocedure('staffing_save_schedule_settings_week(uuid,boolean,uuid,date,text,text,jsonb,jsonb)') is not null as draft_settings_available,
 position('identity' in pg_get_functiondef('staffing_apply_update(jsonb)'::regprocedure))>0
  and position('staffing_apply_update_planning_base' in pg_get_functiondef('staffing_apply_update(jsonb)'::regprocedure))>0
  and position('staffing_batch_start' in pg_get_functiondef('staffing_apply_update_planning_base(jsonb)'::regprocedure))>0 as identity_and_attendance_connected,
 (select bool_and(not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('authenticated',p.oid,'execute') and has_function_privilege('service_role',p.oid,'execute')) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and left(p.proname,9)='staffing_') as functions_server_only;
commit;
