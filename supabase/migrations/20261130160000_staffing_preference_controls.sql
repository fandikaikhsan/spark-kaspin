begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set local search_path=public;
-- Additive preference fields. Existing profiles retain their current scheduling
-- behavior until an admin saves the new table and colleague-rule controls.
do $$ begin
 if to_regprocedure('staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb)') is null then
  raise exception 'Apply staffing_schedule_planning before this migration';
 end if;
end $$;
create or replace function staffing_schedule_preferences_defaults() returns jsonb language sql immutable as $$
 select '{"allowed_sessions":["S1","S2","S3","S4","S5"],"preferred_sessions":[],"morning_percent":null,"session_weights":{},"colleague_rules":[],"off_day":null,"day_sessions":{},"date_overrides":[],"avoid_overlap":[],"avoid_same_session":[],"weekly_together":[]}'::jsonb;
$$;
create or replace function staffing_save_schedule_preferences(p_actor uuid,p_bootstrap boolean,p_staff uuid,p_version text,p_preferences jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare st staffing_staff; v jsonb; x jsonb; g jsonb; k text; percent jsonb; total numeric; count_keys integer; ids uuid[]; scope uuid[];
begin
 st:=staffing_require_staff(p_actor,p_bootstrap,p_staff);
 select * into st from staffing_staff where id=p_staff for update;
 if p_version is null or p_version<>md5(st.schedule_preferences::text) then raise exception 'PREFERENCES_STALE'; end if;
 if p_preferences is null or jsonb_typeof(p_preferences)<>'object' or octet_length(p_preferences::text)>20000
  or exists(select 1 from jsonb_object_keys(p_preferences) key where not key=any(array['allowed_sessions','preferred_sessions','morning_percent','off_day','day_sessions','date_overrides','avoid_overlap','avoid_same_session','weekly_together','session_weights','colleague_rules'])) then raise exception 'Preferensi tidak valid'; end if;
 v:=staffing_schedule_preferences_defaults()||st.schedule_preferences||p_preferences;
 foreach k in array array['allowed_sessions','preferred_sessions'] loop
  x:=v->k;
  if jsonb_typeof(x)<>'array' or jsonb_array_length(x)>5 or (k='allowed_sessions' and jsonb_array_length(x)=0)
   or exists(select 1 from jsonb_array_elements_text(x) code where code is null or code not in('S1','S2','S3','S4','S5'))
   or (select count(distinct code) from jsonb_array_elements_text(x) code)<>jsonb_array_length(x) then raise exception 'Pilih sesi yang valid'; end if;
 end loop;
 if exists(select 1 from jsonb_array_elements_text(v->'preferred_sessions') code where not(v->'allowed_sessions' ? code)) then raise exception 'Sesi prioritas harus diizinkan'; end if;
 if v->>'morning_percent' is not null and ((v->>'morning_percent')!~'^[0-9]{1,3}$' or (v->>'morning_percent')::int not between 0 and 100) then raise exception 'Target pagi harus 0–100'; end if;
 if v->>'off_day' is not null and (v->>'off_day') not in('1','2','3','4','5','6','7') then raise exception 'Hari libur tidak valid'; end if;
 if jsonb_typeof(v->'day_sessions')<>'object' then raise exception 'Aturan hari tidak valid'; end if;
 for k,x in select * from jsonb_each(v->'day_sessions') loop
  if k not in('1','2','3','4','5','6','7') or jsonb_typeof(x)<>'array' or jsonb_array_length(x) not between 1 and 5
   or exists(select 1 from jsonb_array_elements_text(x) code where code is null or not(v->'allowed_sessions' ? code)) then raise exception 'Aturan sesi per hari tidak valid'; end if;
 end loop;
 if jsonb_typeof(v->'date_overrides')<>'array' or jsonb_array_length(v->'date_overrides')>62 then raise exception 'Pengecualian tanggal tidak valid'; end if;
 for x in select * from jsonb_array_elements(v->'date_overrides') loop
  if coalesce(x->>'date','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char((x->>'date')::date,'YYYY-MM-DD')<>x->>'date'
   or (coalesce(x->>'session','')<>'off' and not(v->'allowed_sessions' ? coalesce(x->>'session',''))) then raise exception 'Pengecualian tanggal tidak valid'; end if;
 end loop;
 if (select count(distinct d.value->>'date') from jsonb_array_elements(v->'date_overrides') d(value))<>jsonb_array_length(v->'date_overrides') then raise exception 'Tanggal pengecualian duplikat'; end if;

 if jsonb_typeof(v->'session_weights')<>'object' then raise exception 'Bobot sesi tidak valid'; end if;
 total:=0; count_keys:=0;
 for k,percent in select * from jsonb_each(v->'session_weights') loop
  if not(v->'allowed_sessions' ? k) or jsonb_typeof(percent)<>'number' then raise exception 'Bobot hanya untuk sesi yang diizinkan'; end if;
  if (percent::text)::numeric not between 0 and 100 or (percent::text)::numeric*10<>trunc((percent::text)::numeric*10) then raise exception 'Bobot harus 0–100 dengan satu angka desimal'; end if;
  total:=total+(percent::text)::numeric; count_keys:=count_keys+1;
 end loop;
 if count_keys>0 and (total<>100 or count_keys<>jsonb_array_length(v->'allowed_sessions')) then raise exception 'Total bobot sesi harus 100 persen'; end if;
 ids:='{}';
 if jsonb_typeof(v->'colleague_rules')<>'array' or jsonb_array_length(v->'colleague_rules')>30 then raise exception 'Aturan rekan tidak valid'; end if;
 for g in select * from jsonb_array_elements(v->'colleague_rules') loop
  if jsonb_typeof(g)<>'object' or coalesce(g->>'kind','') not in('avoid_overlap','avoid_same_session','together')
   or jsonb_typeof(g->'staff_ids') is distinct from 'array' or jsonb_array_length(g->'staff_ids') not between 1 and 50
   or jsonb_typeof(g->'dates') is distinct from 'array' or jsonb_array_length(g->'dates')>62 then raise exception 'Pilih rekan dan jenis aturan yang valid'; end if;
  if g->>'kind'='together' and (jsonb_array_length(g->'staff_ids')>9 or not(v->'allowed_sessions' ? coalesce(g->>'session',''))) then raise exception 'Pilih sesi bersama yang diizinkan'; end if;
  if g->>'kind'<>'together' and g->>'session' is not null then raise exception 'Sesi hanya untuk aturan bersama'; end if;
  if (select count(distinct entry) from jsonb_array_elements_text(g->'staff_ids') entry)<>jsonb_array_length(g->'staff_ids') then raise exception 'Rekan duplikat'; end if;
  ids:=ids||array(select jsonb_array_elements_text(g->'staff_ids')::uuid);
  for x in select * from jsonb_array_elements(g->'dates') loop
   if coalesce(x#>>'{}','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char((x#>>'{}')::date,'YYYY-MM-DD')<>(x#>>'{}') then raise exception 'Tanggal aturan rekan tidak valid'; end if;
  end loop;
  if (select count(distinct entry) from jsonb_array_elements_text(g->'dates') entry)<>jsonb_array_length(g->'dates') then raise exception 'Tanggal aturan duplikat'; end if;
 end loop;

 foreach k in array array['avoid_overlap','avoid_same_session'] loop
  x:=v->k;
  if jsonb_typeof(x)<>'array' or jsonb_array_length(x)>50 then raise exception 'Aturan rekan tidak valid'; end if;
  ids:=ids||array(select jsonb_array_elements_text(x)::uuid);
 end loop;
 if jsonb_typeof(v->'weekly_together')<>'array' or jsonb_array_length(v->'weekly_together')>5 then raise exception 'Aturan sesi bersama tidak valid'; end if;
 for g in select * from jsonb_array_elements(v->'weekly_together') loop
  if coalesce(g->>'session','') not in('S1','S2','S3','S4','S5') or jsonb_typeof(g->'staff_ids') is distinct from 'array' or jsonb_array_length(g->'staff_ids') not between 1 and 9
   or jsonb_typeof(g->'dates') is distinct from 'array' or jsonb_array_length(g->'dates')>62 then raise exception 'Aturan sesi bersama tidak valid'; end if;
  ids:=ids||array(select jsonb_array_elements_text(g->'staff_ids')::uuid);
  for x in select * from jsonb_array_elements(g->'dates') loop
   if coalesce(x#>>'{}','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char((x#>>'{}')::date,'YYYY-MM-DD')<>x#>>'{}' then raise exception 'Tanggal sesi bersama tidak valid'; end if;
  end loop;
 end loop;
 scope:=staffing_actor_stores(p_actor,p_bootstrap);
 if exists(select 1 from unnest(ids) wanted(id) where wanted.id is null or wanted.id=p_staff or not exists(select 1 from staffing_staff other where other.id=wanted.id and other.home_store_id=any(scope))) then raise exception 'FORBIDDEN'; end if;
 update staffing_staff set schedule_preferences=v where id=p_staff;
 insert into staffing_audit(actor,action,entity_id,details) values(coalesce(p_actor::text,'bootstrap-super-admin'),'schedule_preferences',p_staff::text,jsonb_build_object('before',st.schedule_preferences,'after',v));
 return jsonb_build_object('preferences',v,'version',md5(v::text));
end $$;

-- CREATE OR REPLACE preserves the service-only permissions of both functions.
commit;
