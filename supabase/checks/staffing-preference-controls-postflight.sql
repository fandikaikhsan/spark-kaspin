-- READ ONLY. After 20261130160000_staffing_preference_controls.sql.
begin transaction read only;
select current_setting('transaction_read_only')='on' as read_only,
 staffing_schedule_preferences_defaults() ? 'session_weights' as session_weights_available,
 staffing_schedule_preferences_defaults() ? 'colleague_rules' as colleague_rules_available,
 position('Total bobot sesi harus 100 persen' in pg_get_functiondef('staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)'::regprocedure))>0 as percentages_validated,
 position('Tanggal aturan rekan tidak valid' in pg_get_functiondef('staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)'::regprocedure))>0 as dated_peer_rules_validated,
 not has_function_privilege('anon','staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)','execute')
 and not has_function_privilege('authenticated','staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)','execute')
 and has_function_privilege('service_role','staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)','execute') as writes_server_only;
commit;
