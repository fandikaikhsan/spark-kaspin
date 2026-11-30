begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set local search_path=public;

alter table staffing_staff add column gender text check(gender in('pria','wanita')),
 add column schedule_preferences jsonb not null default '{}'::jsonb check(jsonb_typeof(schedule_preferences)='object');
alter table staffing_schedule_sessions add column headcount integer check(headcount between 0 and 100);

create function staffing_schedule_preferences_defaults() returns jsonb language sql immutable as $$
 select '{"allowed_sessions":["S1","S2","S3","S4","S5"],"preferred_sessions":[],"morning_percent":null,"off_day":null,"day_sessions":{},"date_overrides":[],"avoid_overlap":[],"avoid_same_session":[],"weekly_together":[]}'::jsonb;
$$;
create function staffing_save_schedule_preferences(p_actor uuid,p_bootstrap boolean,p_staff uuid,p_version text,p_preferences jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare st staffing_staff; v jsonb; x jsonb; g jsonb; k text; ids uuid[]; scope uuid[];
begin
 st:=staffing_require_staff(p_actor,p_bootstrap,p_staff);
 select * into st from staffing_staff where id=p_staff for update;
 if p_version is null or p_version<>md5(st.schedule_preferences::text) then raise exception 'PREFERENCES_STALE'; end if;
 if p_preferences is null or jsonb_typeof(p_preferences)<>'object' or octet_length(p_preferences::text)>20000
  or exists(select 1 from jsonb_object_keys(p_preferences) key where not key=any(array['allowed_sessions','preferred_sessions','morning_percent','off_day','day_sessions','date_overrides','avoid_overlap','avoid_same_session','weekly_together'])) then raise exception 'Preferensi tidak valid'; end if;
 v:=staffing_schedule_preferences_defaults()||p_preferences;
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
 ids:='{}';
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

alter function staffing_staff_detail(uuid,boolean,uuid) rename to staffing_staff_detail_planning_base;
create function staffing_staff_detail(p_actor uuid,p_bootstrap boolean,p_staff uuid) returns jsonb language plpgsql stable set search_path=public as $$
declare v jsonb; begin
 v:=staffing_staff_detail_planning_base(p_actor,p_bootstrap,p_staff);
 return v||jsonb_build_object('preferences_version',md5((v->'profile'->'schedule_preferences')::text));
end $$;

create or replace function staffing_operations(p_actor uuid,p_bootstrap boolean,p_action text,p_data jsonb)returns jsonb language plpgsql set search_path=public as $$declare
 v_stores uuid[];st staffing_staff;se staffing_sessions;sh staffing_shifts;r staffing_requests;v_id uuid;v_actor text;v_money jsonb;v_sum numeric;v_date jsonb;v_last numeric;v_rule staffing_payroll_rules;v_before jsonb;v_mode text;v_key uuid;v_cached staffing_operation_keys;
begin
 v_stores:=staffing_actor_stores(p_actor,p_bootstrap);v_actor:=coalesce(p_actor::text,'bootstrap-super-admin');
 if p_action in('attendance_review','overtime','unpaid_break')then
  select * into se from staffing_sessions where id=(p_data->>'session_id')::uuid;select * into sh from staffing_shifts where id=se.shift_id;
  if se.id is null or not sh.store_id=any(v_stores)then raise exception 'FORBIDDEN';end if;
  select * into st from staffing_staff where id=se.staff_id for update;
 elsif p_action in('approve_request','reject_request','cancel_request','disburse')then
  select * into r from staffing_requests where id=(p_data->>'request_id')::uuid;
  st:=staffing_require_staff(p_actor,p_bootstrap,r.staff_id);perform id from staffing_staff where id=st.id for update;
  select * into r from staffing_requests where id=r.id for update;
 else st:=staffing_require_staff(p_actor,p_bootstrap,(p_data->>'staff_id')::uuid);perform id from staffing_staff where id=st.id for update;end if;

 if p_data->>'client_id' is not null and p_action not in('approve_request','reject_request','cancel_request','disburse')then
  v_key:=(p_data->>'client_id')::uuid;
  insert into staffing_operation_keys(key,actor,action,data_hash)values(v_key,v_actor,p_action,md5((p_data-'client_id')::text))on conflict do nothing;
  if not found then
   select * into v_cached from staffing_operation_keys where key=v_key;
   if v_cached.actor<>v_actor or v_cached.action<>p_action or v_cached.data_hash<>md5((p_data-'client_id')::text)then raise exception 'Pengajuan sudah tercatat dengan data lain; muat ulang';end if;
   return v_cached.result;
  end if;
 end if;
 v_money:=staffing_staff_money(st.id);
 case p_action
 when 'profile' then
  if p_data->>'gender' is not null and p_data->>'gender' not in('','pria','wanita') then raise exception 'Gender tidak valid'; end if;
  update staffing_staff set gender=case when p_data ? 'gender' then nullif(p_data->>'gender','') else st.gender end,full_name=trim(p_data->>'full_name'),active=(p_data->>'active')::boolean,cash_advance_ceiling=nullif(p_data->>'ceiling','')::bigint where id=st.id;v_id:=st.id;
 when 'leave_adjustment' then
  if length(trim(coalesce(p_data->>'reason','')))<5 or coalesce((p_data->>'days')::numeric,0)=0 or abs((p_data->>'days')::numeric)>1000 or (p_data->>'days')::numeric*2<>trunc((p_data->>'days')::numeric*2)then raise exception 'Periksa jumlah hari dan alasan';end if;
  if coalesce((v_money->>'leave_balance')::numeric,0)+(p_data->>'days')::numeric<0 then raise exception 'Saldo izin tidak boleh negatif';end if;
  insert into staffing_leave_entries(staff_id,days,reason,entry_kind)values(st.id,(p_data->>'days')::numeric,trim(p_data->>'reason'),'adjustment')returning id into v_id;
 when 'request' then
  if not st.active then raise exception 'Staff tidak aktif';end if;
  if p_data->>'kind'='cash_advance'then
   if v_money->>'available' is null or (p_data->>'amount')::bigint<=0 or (p_data->>'amount')::bigint>(v_money->>'available')::bigint then raise exception 'Nominal melebihi jatah kasbon tersedia; periksa plafon';end if;
   insert into staffing_requests(staff_id,kind,amount,reason,created_by)values(st.id,'cash_advance',(p_data->>'amount')::bigint,trim(p_data->>'reason'),v_actor)returning id into v_id;
  else
   if p_data->>'kind' not in('paid_leave','unpaid_leave','sick','emergency')or jsonb_typeof(p_data->'leave_dates')<>'array' or jsonb_array_length(p_data->'leave_dates')not between 1 and 62 then raise exception 'Pilih jenis dan tanggal izin';end if;
   if p_data->>'start_date' is null or p_data->>'end_date' is null or (p_data->>'end_date')::date<(p_data->>'start_date')::date or (p_data->>'end_date')::date-(p_data->>'start_date')::date>61 then raise exception 'Rentang izin tidak valid';end if;
   v_sum:=0;
   for v_date in select * from jsonb_array_elements(p_data->'leave_dates')loop
    if v_date->>'date' is null or (v_date->>'date')::date not between(p_data->>'start_date')::date and(p_data->>'end_date')::date or coalesce((v_date->>'units')::numeric,0)not in(0.5,1)then raise exception 'Tanggal atau unit izin tidak valid';end if;v_sum:=v_sum+(v_date->>'units')::numeric;
   end loop;
   if(select count(distinct d->>'date') from jsonb_array_elements(p_data->'leave_dates')d)<>jsonb_array_length(p_data->'leave_dates')then raise exception 'Tanggal izin duplikat';end if;
   v_mode:=case p_data->>'kind' when 'paid_leave'then 'leave' when 'sick'then 'sick' when 'unpaid_leave'then 'none' else p_data->>'payment_mode' end;
   if v_mode is null or v_mode not in('none','leave','sick')then raise exception 'Tentukan perlakuan upah izin darurat';end if;
   insert into staffing_requests(staff_id,kind,payment_mode,start_date,end_date,leave_dates,days,reason,document_note,created_by)values(st.id,p_data->>'kind',v_mode,(p_data->>'start_date')::date,(p_data->>'end_date')::date,p_data->'leave_dates',v_sum,trim(p_data->>'reason'),nullif(trim(p_data->>'document_note'),''),v_actor)returning id into v_id;
  end if;
 when 'approve_request' then
  if r.status='approved'then return jsonb_build_object('id',r.id);end if;if r.status<>'pending'then raise exception 'Pengajuan sudah diproses';end if;
  if r.kind='cash_advance'then
   if v_money->>'available' is null or r.amount>(v_money->>'available')::bigint then raise exception 'Jatah kasbon tidak mencukupi';end if;
  else
   if exists(select 1 from staffing_payrolls p,jsonb_array_elements(r.leave_dates)d where p.staff_id=st.id and(d->>'date')::date between p.period_start and p.period_end)then raise exception 'Periode payroll sudah final; catat penyesuaian pada periode terbuka';end if;
   if exists(select 1 from staffing_shifts s join stores so on so.id=s.store_id where s.staff_id=st.id and not s.store_id=any(v_stores) and exists(select 1 from jsonb_array_elements(r.leave_dates)d where(s.starts_at at time zone so.time_zone)::date=(d->>'date')::date))then raise exception 'FORBIDDEN';end if;
   if exists(select 1 from staffing_requests old,jsonb_array_elements(old.leave_dates)a,jsonb_array_elements(r.leave_dates)b where old.staff_id=st.id and old.status='approved'and old.kind<>'cash_advance'and a->>'date'=b->>'date')then raise exception 'Tanggal izin bertabrakan dengan izin disetujui';end if;
   if r.payment_mode='leave'then
    if coalesce((v_money->>'leave_balance')::numeric,0)<r.days then raise exception 'Saldo izin berbayar tidak mencukupi';end if;
    insert into staffing_leave_entries(staff_id,days,reason,request_id,entry_kind)values(st.id,-r.days,'Izin berbayar disetujui',r.id,'use');
   end if;
  end if;
  update staffing_requests set status='approved',decided_at=now(),decided_by=v_actor,decision_note=nullif(trim(p_data->>'note'),'')where id=r.id;v_id:=r.id;
 when 'reject_request' then
  if r.status='rejected'then return jsonb_build_object('id',r.id);end if;if r.status<>'pending'then raise exception 'Pengajuan sudah diproses';end if;
  if length(trim(coalesce(p_data->>'note','')))<5 then raise exception 'Alasan penolakan wajib diisi';end if;
  update staffing_requests set status='rejected',decided_at=now(),decided_by=v_actor,decision_note=trim(p_data->>'note')where id=r.id;v_id:=r.id;
 when 'cancel_request' then
  if r.status='cancelled'then return jsonb_build_object('id',r.id);end if;
  if r.status not in('pending','approved')then raise exception 'Pengajuan tidak dapat dibatalkan';end if;
  if length(trim(coalesce(p_data->>'note','')))<5 then raise exception 'Alasan pembatalan wajib diisi';end if;
  if r.kind<>'cash_advance'and exists(select 1 from staffing_payrolls p,jsonb_array_elements(r.leave_dates)d where p.staff_id=st.id and(d->>'date')::date between p.period_start and p.period_end)then raise exception 'Izin sudah masuk payroll final; catat penyesuaian terpisah';end if;
  if r.payment_mode='leave'and r.status='approved'then insert into staffing_leave_entries(staff_id,days,reason,request_id,entry_kind)values(st.id,r.days,'Pembatalan izin',r.id,'reversal');end if;
  update staffing_requests set status='cancelled',decided_at=now(),decided_by=v_actor,decision_note=trim(p_data->>'note')where id=r.id;v_id:=r.id;
 when 'disburse' then
  if r.status='disbursed'then return jsonb_build_object('id',r.id);end if;
  if r.kind<>'cash_advance'or r.status<>'approved'then raise exception 'Kasbon harus disetujui sebelum dicairkan';end if;
  insert into staffing_cash_ledger(staff_id,kind,amount,request_id,reason)values(st.id,'disbursement',r.amount,r.id,'Pencairan kasbon');update staffing_requests set status='disbursed'where id=r.id;v_id:=r.id;
 when 'repayment' then
  if (p_data->>'amount')::bigint<=0 or(p_data->>'amount')::bigint>(v_money->>'outstanding')::bigint or length(trim(coalesce(p_data->>'reason','')))<5 then raise exception 'Periksa nominal pelunasan dan alasan';end if;
  insert into staffing_cash_ledger(staff_id,kind,amount,reason)values(st.id,'repayment',-(p_data->>'amount')::bigint,trim(p_data->>'reason'))returning id into v_id;
 when 'bonus' then
  if length(trim(coalesce(p_data->>'reason','')))<5 then raise exception 'Alasan bonus wajib diisi';end if;
  if exists(select 1 from staffing_payrolls where staff_id=st.id and(p_data->>'bonus_date')::date between period_start and period_end)then raise exception 'Periode sudah final; gunakan tanggal penyesuaian pada periode terbuka';end if;
  insert into staffing_bonuses(staff_id,bonus_date,amount,reason)values(st.id,(p_data->>'bonus_date')::date,(p_data->>'amount')::bigint,trim(p_data->>'reason'))returning id into v_id;
 when 'discipline' then
  if length(trim(coalesce(p_data->>'reason','')))<5 then raise exception 'Catatan SP wajib diisi';end if;
  insert into staffing_discipline(staff_id,points,reason)values(st.id,(p_data->>'points')::integer,trim(p_data->>'reason'))returning id into v_id;
 when 'attendance_review' then
  if p_data->>'state' not in('confirmed','rejected')or length(trim(coalesce(p_data->>'note','')))<5 then raise exception 'Keputusan dan alasan review wajib diisi';end if;
  select to_jsonb(s)into v_before from staffing_sessions s where id=se.id;
  update staffing_sessions set verification_state=p_data->>'state',review_note=trim(p_data->>'note'),reviewed_at=now(),reviewed_by=v_actor where id=se.id;v_id:=se.id;p_data:=p_data||jsonb_build_object('before',v_before);
 when 'overtime','unpaid_break' then
  if length(trim(coalesce(p_data->>'reason','')))<5 then raise exception 'Alasan persetujuan waktu wajib diisi';end if;
  if exists(select 1 from staffing_payrolls p where p.staff_id=st.id and daterange(p.period_start,p.period_end,'[]')&&daterange(((p_data->>'starts_at')::timestamptz at time zone(select time_zone from stores where id=st.home_store_id))::date,((p_data->>'ends_at')::timestamptz at time zone(select time_zone from stores where id=st.home_store_id))::date,'[]'))then raise exception 'Periode payroll sudah final';end if;
  if p_action='unpaid_break'and(coalesce(se.corrected_out_at,se.check_out_at)is null or(p_data->>'starts_at')::timestamptz<coalesce(se.corrected_in_at,se.check_in_at)or(p_data->>'ends_at')::timestamptz>coalesce(se.corrected_out_at,se.check_out_at))then raise exception 'Istirahat harus berada di dalam sesi selesai';end if;
  if exists(select 1 from staffing_time_approvals where session_id=se.id and kind=p_action and starts_at<(p_data->>'ends_at')::timestamptz and ends_at>(p_data->>'starts_at')::timestamptz)then raise exception 'Interval persetujuan bertabrakan';end if;
  insert into staffing_time_approvals(session_id,kind,starts_at,ends_at,reason,created_by)values(se.id,p_action,(p_data->>'starts_at')::timestamptz,(p_data->>'ends_at')::timestamptz,trim(p_data->>'reason'),v_actor)returning id into v_id;
 when 'payroll_rule' then
  if jsonb_typeof(coalesce(p_data->'late_tiers','[]'))<>'array' or jsonb_typeof(coalesce(p_data->'frequency_tiers','[]'))<>'array' or jsonb_array_length(coalesce(p_data->'late_tiers','[]'))>20 or jsonb_array_length(coalesce(p_data->'frequency_tiers','[]'))>20 then raise exception 'Tabel penalti maksimal 20 baris';end if;
  v_last:=0;for v_date in select * from jsonb_array_elements(coalesce(p_data->'late_tiers','[]'))loop
   if coalesce(v_date->>'minutes','')!~'^[0-9]+$' or coalesce(v_date->>'amount','')!~'^[0-9]+$' or(v_date->>'minutes')::numeric<=v_last or(v_date->>'minutes')::numeric>100000 or(v_date->>'amount')::numeric>1000000000 then raise exception 'Interval penalti tidak valid';end if;v_last:=(v_date->>'minutes')::numeric;
  end loop;
  v_last:=0;for v_date in select * from jsonb_array_elements(coalesce(p_data->'frequency_tiers','[]'))loop
   if coalesce(v_date->>'count','')!~'^[0-9]+$' or coalesce(v_date->>'amount','')!~'^[0-9]+$' or(v_date->>'count')::numeric<=v_last or(v_date->>'count')::numeric>100000 or(v_date->>'amount')::numeric>1000000000 then raise exception 'Frekuensi penalti tidak valid';end if;v_last:=(v_date->>'count')::numeric;
  end loop;
  if(coalesce((p_data->>'late_enabled')::boolean,false)and jsonb_array_length(p_data->'late_tiers')=0)or(coalesce((p_data->>'frequency_enabled')::boolean,false)and jsonb_array_length(p_data->'frequency_tiers')=0)then raise exception 'Isi tabel penalti sebelum mengaktifkan';end if;
  insert into staffing_payroll_rules(staff_id,effective_from,normal_rate,day_hours,night_enabled,night_rate,night_start,night_end,overtime_percent,leave_day_rate,sick_day_rate,late_enabled,frequency_enabled,late_tiers,frequency_tiers,loan_repayment_cap,created_by)values(st.id,(p_data->>'effective_from')::date,(p_data->>'normal_rate')::bigint,(p_data->>'day_hours')::numeric,(p_data->>'night_enabled')::boolean,nullif(p_data->>'night_rate','')::bigint,(p_data->>'night_start')::time,(p_data->>'night_end')::time,(p_data->>'overtime_percent')::integer,nullif(p_data->>'leave_day_rate','')::bigint,nullif(p_data->>'sick_day_rate','')::bigint,coalesce((p_data->>'late_enabled')::boolean,false),coalesce((p_data->>'frequency_enabled')::boolean,false),coalesce(p_data->'late_tiers','[]'),coalesce(p_data->'frequency_tiers','[]'),nullif(p_data->>'loan_repayment_cap','')::bigint,v_actor)returning id into v_id;
 else raise exception 'Unknown operations action';end case;
 insert into staffing_audit(actor,action,entity_id,details)values(v_actor,p_action,v_id::text,p_data);
 if v_key is not null then update staffing_operation_keys set result=jsonb_build_object('id',v_id)where key=v_key;end if;
 return jsonb_build_object('id',v_id);
end$$;

create or replace function staffing_create_staff(p_actor uuid,p_bootstrap boolean,p_data jsonb)returns jsonb language plpgsql set search_path=public as $$
declare
 v_stores uuid[];v_store uuid;v_name text;v_leave numeric;v_ceiling numeric;
 v_key uuid;v_actor text;v_cached staffing_operation_keys;v_id uuid;v_code text;v_result jsonb;v_number text;
begin
 v_stores:=staffing_actor_stores(p_actor,p_bootstrap);
 v_store:=(p_data->>'home_store_id')::uuid;
 if v_store is null or not v_store=any(v_stores)or not exists(select 1 from stores s join staffing_store_regions sr on sr.store_id=s.id where s.id=v_store and s.active)then raise exception 'FORBIDDEN';end if;
 if p_data->>'gender' is not null and p_data->>'gender' not in('','pria','wanita') then raise exception 'Gender tidak valid'; end if;
 v_name:=trim(p_data->>'full_name');
 v_leave:=coalesce(nullif(p_data->>'initial_leave','')::numeric,0);
 v_ceiling:=coalesce(nullif(p_data->>'ceiling','')::numeric,0);
 if v_name is null or length(v_name)not between 1 and 120 then raise exception 'Isi nama staff, maksimal 120 karakter';end if;
 if v_leave<0 or v_leave>1000 or v_leave*2<>trunc(v_leave*2)then raise exception 'Saldo izin awal harus kelipatan setengah hari, antara 0 dan 1000';end if;
 if v_ceiling<0 or v_ceiling>1000000000000 or v_ceiling<>trunc(v_ceiling)then raise exception 'Plafon kasbon harus berupa rupiah bulat yang valid';end if;
 v_key:=(p_data->>'client_id')::uuid;if v_key is null then raise exception 'Identitas pengajuan wajib diisi';end if;
 v_actor:=coalesce(p_actor::text,'bootstrap-super-admin');
 insert into staffing_operation_keys(key,actor,action,data_hash)values(v_key,v_actor,'create_staff',md5((p_data-'client_id')::text))on conflict do nothing;
 if not found then
  select * into v_cached from staffing_operation_keys where key=v_key;
  if v_cached.actor<>v_actor or v_cached.action<>'create_staff'or v_cached.data_hash<>md5((p_data-'client_id')::text)then raise exception 'Pengajuan sudah tercatat dengan data lain; muat ulang';end if;
  return v_cached.result;
 end if;
 for attempt in 1..128 loop
  v_number:=nextval('staffing_staff_code_sequence')::text;
  v_code:='STAF-'||lpad(v_number,greatest(6,length(v_number)),'0');
  insert into staffing_staff(code,full_name,home_store_id,cash_advance_ceiling,leave_initialized,gender)
  values(v_code,v_name,v_store,v_ceiling::bigint,true,nullif(p_data->>'gender',''))on conflict(code)do nothing returning id into v_id;
  exit when v_id is not null;
 end loop;
 if v_id is null then raise exception 'Kode staff belum dapat dibuat; coba kembali';end if;
 if v_leave>0 then insert into staffing_leave_entries(staff_id,days,reason,entry_kind)values(v_id,v_leave,'Saldo awal saat pendaftaran staff','adjustment');end if;
 v_result:=jsonb_build_object('id',v_id,'code',v_code);
 insert into staffing_audit(actor,action,entity_id,details)values(v_actor,'create_staff',v_id::text,p_data-'client_id'||jsonb_build_object('code',v_code));
 update staffing_operation_keys set result=v_result where key=v_key;
 return v_result;
end$$;

alter function staffing_schedule_settings(uuid) rename to staffing_schedule_settings_planning_base;
create function staffing_schedule_settings(p_store uuid) returns jsonb language sql stable set search_path=public as $$
 select jsonb_set(v,'{sessions}',(select jsonb_agg(x||jsonb_build_object('headcount',s.headcount,'default_headcount',n.total/5+case when substring(x->>'code' from 2)::int<=n.total%5 then 1 else 0 end) order by x->>'code') from jsonb_array_elements(v->'sessions') x cross join (select round(count(*)*6.0/7)::int total from staffing_staff where home_store_id=p_store and active) n left join staffing_schedule_sessions s on s.store_id=p_store and s.code=x->>'code')) from (select staffing_schedule_settings_planning_base(p_store) v) q;
$$;
alter function staffing_save_schedule_settings(uuid,boolean,uuid,text,jsonb,jsonb) rename to staffing_save_schedule_settings_planning_base;
create function staffing_save_schedule_settings(p_actor uuid,p_bootstrap boolean,p_store uuid,p_version text,p_roles jsonb,p_sessions jsonb) returns jsonb language plpgsql set search_path=public as $$
declare v jsonb; before_settings jsonb; x jsonb;
begin
 -- The base function retains authorization, locking and optimistic version checks.
 before_settings:=staffing_schedule_settings(p_store);
 v:=staffing_save_schedule_settings_planning_base(p_actor,p_bootstrap,p_store,p_version,p_roles,p_sessions);
 for x in select * from jsonb_array_elements(p_sessions) loop
  if x ? 'headcount' then
   if x->>'headcount' is not null and (x->>'headcount')!~'^[0-9]{1,3}$' then raise exception 'Target staff tidak valid'; end if;
   update staffing_schedule_sessions set headcount=(x->>'headcount')::int where store_id=p_store and code=x->>'code';
  end if;
 end loop;
 insert into staffing_audit(actor,action,entity_id,details) values(coalesce(p_actor::text,'bootstrap-super-admin'),'schedule_coverage',p_store::text,jsonb_build_object('before',before_settings,'after',staffing_schedule_settings(p_store)));
 return staffing_schedule_settings(p_store)||jsonb_build_object('settings_version',md5(staffing_schedule_settings(p_store)::text));
end $$;

-- Preferences, leave decisions and adjacent weeks participate in stale detection.
-- This contains hashes only; the scoped week RPC controls which rows are visible.
create or replace function staffing_schedule_version(p_store uuid,p_start timestamptz,p_end timestamptz)
returns text language sql stable set search_path=public as $$
 select md5(staffing_schedule_settings(p_store)::text
 ||coalesce((select jsonb_agg(jsonb_build_array(id,staff_id,store_id,starts_at,ends_at,label,session_code,role_ids,role_names) order by id)::text from staffing_shifts where starts_at<p_end+interval '7 days' and ends_at>p_start-interval '35 days'),'[]')
 ||coalesce((select jsonb_agg(jsonb_build_array(id,active,home_store_id,gender,schedule_preferences) order by id)::text from staffing_staff),'[]')
 ||coalesce((select jsonb_agg(jsonb_build_array(id,staff_id,kind,status,leave_dates) order by id)::text from staffing_requests where kind<>'cash_advance' and start_date<=(p_end at time zone 'UTC')::date+1 and end_date>=(p_start at time zone 'UTC')::date-1),'[]'));
$$;
alter function staffing_schedule_week(uuid,boolean,uuid,date) rename to staffing_schedule_week_planning_base;
create function staffing_schedule_week(p_actor uuid,p_bootstrap boolean,p_store uuid,p_week date) returns jsonb language plpgsql stable set search_path=public as $$
declare v jsonb; ids uuid[]; zone text; from_time timestamptz; to_time timestamptz;
begin
 v:=staffing_schedule_week_planning_base(p_actor,p_bootstrap,p_store,p_week);
 select array_agg(id) into ids from staffing_staff where home_store_id=any(staffing_actor_stores(p_actor,p_bootstrap));
 zone:=v->'store'->>'time_zone'; from_time:=p_week::timestamp at time zone zone; to_time:=(p_week+7)::timestamp at time zone zone;
 return v||jsonb_build_object(
  'context',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'staff_id',s.staff_id,'starts_at',s.starts_at,'ends_at',s.ends_at,'session_code',s.session_code,'in_store',s.store_id=p_store) order by s.starts_at,s.id) from staffing_shifts s where s.staff_id=any(ids) and s.starts_at<to_time+interval '7 days' and s.ends_at>from_time-interval '35 days'),'[]'::jsonb),
  'leave',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'staff_id',r.staff_id,'kind',r.kind,'status',r.status,'time_zone',home.time_zone,'dates',(select jsonb_agg(d->>'date' order by d->>'date') from jsonb_array_elements(r.leave_dates) d)) order by r.id) from staffing_requests r join staffing_staff st on st.id=r.staff_id join stores home on home.id=st.home_store_id where r.staff_id=any(ids) and r.kind<>'cash_advance' and r.status in('pending','approved') and r.start_date<=p_week+7 and r.end_date>=p_week-1),'[]'::jsonb));
end $$;

-- Update settings during a draft without accepting someone else's newer shifts.
create function staffing_save_schedule_settings_week(p_actor uuid,p_bootstrap boolean,p_store uuid,p_week date,p_schedule_version text,p_version text,p_roles jsonb,p_sessions jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare zone text; scope uuid[];
begin
 scope:=staffing_actor_stores(p_actor,p_bootstrap);
 if not p_store=any(scope) then raise exception 'FORBIDDEN'; end if;
 if p_week is null or extract(isodow from p_week)<>1 then raise exception 'Invalid week'; end if;
 select time_zone into zone from stores where id=p_store and active for update;
 if zone is null then raise exception 'FORBIDDEN'; end if;
 perform pg_advisory_xact_lock(hashtext('staffing-schedule'),hashtext(p_store::text||p_week::text));
 perform id from staffing_staff where home_store_id=any(scope) order by id for update;
 if p_schedule_version is null or p_schedule_version<>staffing_schedule_version(p_store,p_week::timestamp at time zone zone,(p_week+7)::timestamp at time zone zone) then raise exception 'SCHEDULE_STALE'; end if;
 perform staffing_save_schedule_settings(p_actor,p_bootstrap,p_store,p_version,p_roles,p_sessions);
 return staffing_schedule_week(p_actor,p_bootstrap,p_store,p_week);
end $$;

alter function staffing_apply_update(jsonb) rename to staffing_apply_update_planning_base;
create function staffing_apply_update(p_update jsonb) returns void language plpgsql set search_path=public as $$
declare uid bigint; chat bigint; st staffing_staff; kind text:=p_update->>'kind';
begin
 if kind is distinct from 'identity' then perform staffing_apply_update_planning_base(p_update); return; end if;
 uid:=(p_update->>'userId')::bigint; chat:=(p_update->>'chatId')::bigint;
 if uid is null or uid<=0 or chat is null or nullif(p_update->>'updateId','') is null then return; end if;
 if p_update->>'chatType'='private' then if uid<>chat then return; end if;
 elsif p_update->>'chatType' in('group','supergroup') then
  if not exists(select 1 from staffing_groups where chat_id=chat) then return; end if;
 else return; end if;
 perform staffing_lock_group(chat); perform pg_advisory_xact_lock(hashtext('staffing-bot'),hashtext(uid::text));
 insert into staffing_inbox(update_id) values((p_update->>'updateId')::bigint) on conflict do nothing; if not found then return; end if;
 select * into st from staffing_staff where telegram_user_id=uid;
 if st.id is not null and p_update->>'chatType'<>'private' and not exists(select 1 from staffing_groups where chat_id=chat and store_id=st.home_store_id) then return; end if;
 insert into staffing_outbox(payload) values(jsonb_build_object('chat_id',chat,'text',case when st.id is null then 'Belum terhubung ke staff. Minta tautan undangan dari admin.' else 'Terhubung ke '||st.full_name||' status '||case when st.active then 'aktif' else 'tidak aktif' end end));
end $$;

revoke all on function staffing_schedule_preferences_defaults(),staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb),staffing_staff_detail_planning_base(uuid,boolean,uuid),staffing_staff_detail(uuid,boolean,uuid),staffing_schedule_settings_planning_base(uuid),staffing_schedule_settings(uuid),staffing_save_schedule_settings_planning_base(uuid,boolean,uuid,text,jsonb,jsonb),staffing_save_schedule_settings(uuid,boolean,uuid,text,jsonb,jsonb),staffing_schedule_week_planning_base(uuid,boolean,uuid,date),staffing_schedule_week(uuid,boolean,uuid,date),staffing_save_schedule_settings_week(uuid,boolean,uuid,date,text,text,jsonb,jsonb),staffing_apply_update_planning_base(jsonb),staffing_apply_update(jsonb) from public,anon,authenticated;
grant execute on function staffing_schedule_preferences_defaults(),staffing_save_schedule_preferences(uuid,boolean,uuid,text,jsonb),staffing_staff_detail_planning_base(uuid,boolean,uuid),staffing_staff_detail(uuid,boolean,uuid),staffing_schedule_settings_planning_base(uuid),staffing_schedule_settings(uuid),staffing_save_schedule_settings_planning_base(uuid,boolean,uuid,text,jsonb,jsonb),staffing_save_schedule_settings(uuid,boolean,uuid,text,jsonb,jsonb),staffing_schedule_week_planning_base(uuid,boolean,uuid,date),staffing_schedule_week(uuid,boolean,uuid,date),staffing_save_schedule_settings_week(uuid,boolean,uuid,date,text,text,jsonb,jsonb),staffing_apply_update_planning_base(jsonb),staffing_apply_update(jsonb) to service_role;
commit;
