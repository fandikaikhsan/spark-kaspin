-- READ ONLY: inspect prerequisites and objects for the scheduling updates.
-- Run the complete file in a fresh SQL Editor query on the intended project.
-- This does not apply migrations, repair history, or read employee/POS records.
-- Object presence is NOT proof that the matching migration was fully applied.
begin transaction read only;
set local statement_timeout='30s';

with foundation(signature,kind) as (values
 ('public.staffing_staff','table'),('public.staffing_shifts','table'),
 ('public.staffing_actor_stores(uuid,boolean)','function'),
 ('public.staffing_require_staff(uuid,boolean,uuid)','function'),
 ('public.staffing_staff_detail(uuid,boolean,uuid)','function'),
 ('public.staffing_commit_week(uuid,boolean,uuid,date,text,jsonb)','function'),
 ('public.staffing_batch_start(jsonb)','function')
), foundation_checked as (
 select signature,case when kind='table' then to_regclass(signature) is not null else to_regprocedure(signature) is not null end as present from foundation
), expected(version,label,kind,object_name,type_name) as (values
 ('20261130120000','Roles and sessions','table','staffing_schedule_roles',null),
 ('20261130120000','Roles and sessions','table','staffing_schedule_sessions',null),
 ('20261130120000','Roles and sessions','column','staffing_shifts.session_code','text'),
 ('20261130120000','Roles and sessions','column','staffing_shifts.session_start','time without time zone'),
 ('20261130120000','Roles and sessions','column','staffing_shifts.session_end','time without time zone'),
 ('20261130120000','Roles and sessions','column','staffing_shifts.role_ids','uuid[]'),
 ('20261130120000','Roles and sessions','column','staffing_shifts.role_names','text[]'),
 ('20261130120000','Roles and sessions','function','staffing_save_schedule_settings(uuid,boolean,uuid,text,jsonb,jsonb)',null),
 ('20261130120000','Roles and sessions','function','staffing_schedule_week_assignments_base(uuid,boolean,uuid,date)',null),
 ('20261130140000','Gender, planning and /cek','column','staffing_staff.gender','text'),
 ('20261130140000','Gender, planning and /cek','column','staffing_staff.schedule_preferences','jsonb'),
 ('20261130140000','Gender, planning and /cek','column','staffing_schedule_sessions.headcount','integer'),
 ('20261130140000','Gender, planning and /cek','function','staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)',null),
 ('20261130140000','Gender, planning and /cek','function','staffing_save_schedule_settings_week(uuid,boolean,uuid,date,text,text,jsonb,jsonb)',null),
 ('20261130140000','Gender, planning and /cek','function','staffing_staff_detail_planning_base(uuid,boolean,uuid)',null),
 ('20261130140000','Gender, planning and /cek','function','staffing_apply_update_planning_base(jsonb)',null),
 ('20261130160000','Percentage and colleague controls','weights_defaults','staffing_schedule_preferences_defaults()',null),
 ('20261130160000','Percentage and colleague controls','weights_validation','staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)',null),
 ('20261130180000','Store colors, coverage and inactive account messages','column','staffing_schedule_sessions.color','text'),
 ('20261130180000','Store colors, coverage and inactive account messages','column','staffing_schedule_sessions.male_headcount','integer'),
 ('20261130180000','Store colors, coverage and inactive account messages','function','staffing_store_schedule_settings(uuid,boolean,uuid)',null)
), checked as (
 select e.*,case e.kind
  when 'table' then to_regclass('public.'||object_name) is not null
  when 'function' then to_regprocedure('public.'||object_name) is not null
  when 'column' then exists(select 1 from pg_attribute a where a.attrelid=to_regclass('public.'||split_part(object_name,'.',1)) and a.attname=split_part(object_name,'.',2) and a.attnum>0 and not a.attisdropped and format_type(a.atttypid,a.atttypmod)=e.type_name)
  when 'weights_defaults' then coalesce(position('session_weights' in pg_get_functiondef(to_regprocedure('public.'||object_name)))>0 and position('colleague_rules' in pg_get_functiondef(to_regprocedure('public.'||object_name)))>0,false)
  when 'weights_validation' then coalesce(position('Total bobot sesi harus 100 persen' in pg_get_functiondef(to_regprocedure('public.'||object_name)))>0 and position('Tanggal aturan rekan tidak valid' in pg_get_functiondef(to_regprocedure('public.'||object_name)))>0,false)
 end as present from expected e
), stages as (
 select version,label,
  case when bool_and(present) then 'objects_detected' when bool_or(present) then 'partial_review_required' else 'not_detected' end as catalog_status,
  coalesce(jsonb_agg(jsonb_build_object('kind',kind,'object',object_name,'expected_type',type_name) order by kind,object_name) filter(where not present),'[]'::jsonb) as missing_or_incompatible
 from checked group by version,label
)
select jsonb_build_object(
 'read_only',current_setting('transaction_read_only'),
 'database_name',current_database(),
 'verify_project','Confirm the Supabase project name/reference in the dashboard. The database name alone does not identify the project.',
 'cli_history_present',to_regclass('supabase_migrations.schema_migrations') is not null,
 'missing_foundation',coalesce((select jsonb_agg(signature order by signature) from foundation_checked where not present),'[]'::jsonb),
 'scheduling_updates',(select jsonb_agg(to_jsonb(s) order by version) from stages s),
 'interpretation','objects_detected: verify your deployment record; do not replay blindly. not_detected: candidate to apply in order after verified prerequisites. partial_review_required: inspect before any migration. This catalog check does not verify complete function bodies, constraints, permissions, or migration history.'
) as staffing_schedule_rollout_preflight;
commit;
