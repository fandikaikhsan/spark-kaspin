begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = public;

-- Catalogs belong to a branch. Omitted session overrides use the five defaults;
-- no trigger or schema change on any POS table is required for new branches.
create table staffing_schedule_roles (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete cascade,
  name text not null check(length(trim(name)) between 1 and 40),
  active boolean not null default true
);
create unique index staffing_schedule_roles_name on staffing_schedule_roles(store_id,lower(trim(name))) where active;
create table staffing_schedule_sessions (
  store_id uuid not null references stores(id) on delete cascade,
  code text not null check(code in ('S1','S2','S3','S4','S5')),
  starts_at time not null,
  ends_at time not null,
  primary key(store_id,code),
  check(extract(second from starts_at)=0 and extract(second from ends_at)=0),
  check(case when ends_at=starts_at then interval '24 hours' when ends_at<starts_at then ends_at-starts_at+interval '24 hours' else ends_at-starts_at end >= interval '30 minutes')
);
alter table staffing_schedule_roles enable row level security;
alter table staffing_schedule_sessions enable row level security;
revoke all on staffing_schedule_roles,staffing_schedule_sessions from public,anon,authenticated;
grant select,insert,update,delete on staffing_schedule_roles,staffing_schedule_sessions to service_role;

-- Snapshots prevent a later catalog rename/time edit from rewriting history.
alter table staffing_shifts
  add column session_code text check(session_code in ('S1','S2','S3','S4','S5')),
  add column session_start time,
  add column session_end time,
  add column role_ids uuid[] not null default '{}',
  add column role_names text[] not null default '{}',
  add constraint staffing_shift_session_snapshot check((session_code is null and session_start is null and session_end is null) or (session_code is not null and session_start is not null and session_end is not null)),
  add constraint staffing_shift_role_snapshot check(cardinality(role_ids)=cardinality(role_names) and cardinality(role_ids)<=10);

create function staffing_schedule_settings(p_store uuid) returns jsonb language sql stable set search_path=public as $$
 select jsonb_build_object(
  'roles',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id) from staffing_schedule_roles where store_id=p_store and active),'[]'::jsonb),
  'sessions',(select jsonb_agg(jsonb_build_object('code',d.code,'starts_at',to_char(coalesce(s.starts_at,d.starts_at),'HH24:MI'),'ends_at',to_char(coalesce(s.ends_at,d.ends_at),'HH24:MI')) order by d.code)
   from (values ('S1',time '06:00',time '14:00'),('S2',time '08:00',time '16:00'),('S3',time '14:00',time '22:00'),('S4',time '18:00',time '02:00'),('S5',time '22:00',time '06:00')) d(code,starts_at,ends_at)
   left join staffing_schedule_sessions s on s.store_id=p_store and s.code=d.code));
$$;
create or replace function staffing_schedule_version(p_store uuid,p_start timestamptz,p_end timestamptz)
returns text language sql stable set search_path=public as $$
 select md5(coalesce((select jsonb_agg(to_jsonb(sh) order by sh.id)::text from staffing_shifts sh where sh.store_id=p_store and sh.starts_at<p_end and sh.ends_at>p_start),'[]')||staffing_schedule_settings(p_store)::text);
$$;
alter function staffing_schedule_week(uuid,boolean,uuid,date) rename to staffing_schedule_week_assignments_base;
create function staffing_schedule_week(p_actor uuid,p_bootstrap boolean,p_store uuid,p_week date) returns jsonb language plpgsql stable set search_path=public as $$
declare v jsonb; c jsonb;
begin
 v:=staffing_schedule_week_assignments_base(p_actor,p_bootstrap,p_store,p_week);
 c:=staffing_schedule_settings(p_store);
 return v||c||jsonb_build_object('settings_version',md5(c::text));
end $$;

create function staffing_save_schedule_settings(p_actor uuid,p_bootstrap boolean,p_store uuid,p_version text,p_roles jsonb,p_sessions jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare v_before jsonb; r jsonb; v_id uuid; v_seen uuid[]:='{}';
begin
 if not p_store=any(staffing_actor_stores(p_actor,p_bootstrap)) then raise exception 'FORBIDDEN'; end if;
 perform id from stores where id=p_store and active for update;
 if not found then raise exception 'Choose an active store'; end if;
 v_before:=staffing_schedule_settings(p_store);
 if p_version is null or p_version<>md5(v_before::text) then raise exception 'SCHEDULE_STALE'; end if;
 if p_roles is null or jsonb_typeof(p_roles)<>'array' or jsonb_array_length(p_roles)>50
  or p_sessions is null or jsonb_typeof(p_sessions)<>'array' or jsonb_array_length(p_sessions)<>5 then raise exception 'Invalid schedule settings'; end if;
 if exists(select 1 from jsonb_array_elements(p_roles) x where jsonb_typeof(x)<>'object' or nullif(trim(x->>'name'),'') is null or length(trim(x->>'name'))>40)
  or (select count(distinct lower(trim(x->>'name'))) from jsonb_array_elements(p_roles) x)<>jsonb_array_length(p_roles) then raise exception 'Invalid role names'; end if;
 -- Archive first to allow atomic name swaps. Referenced IDs and snapshots survive.
 update staffing_schedule_roles set active=false where store_id=p_store;
 for r in select * from jsonb_array_elements(p_roles) loop
  v_id:=nullif(r->>'id','')::uuid;
  if v_id is null then
   insert into staffing_schedule_roles(store_id,name) values(p_store,trim(r->>'name')) returning id into v_id;
  else
   if v_id=any(v_seen) then raise exception 'Duplicate role ID'; end if;
   update staffing_schedule_roles set name=trim(r->>'name'),active=true where id=v_id and store_id=p_store;
   if not found then raise exception 'FORBIDDEN'; end if;
  end if;
  v_seen:=array_append(v_seen,v_id);
 end loop;
 if (select count(distinct x->>'code') from jsonb_array_elements(p_sessions) x where x->>'code' in ('S1','S2','S3','S4','S5'))<>5 then raise exception 'Invalid sessions'; end if;
 for r in select * from jsonb_array_elements(p_sessions) loop
  if coalesce(r->>'starts_at','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(r->>'ends_at','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Invalid session time'; end if;
  insert into staffing_schedule_sessions(store_id,code,starts_at,ends_at) values(p_store,r->>'code',(r->>'starts_at')::time,(r->>'ends_at')::time)
   on conflict(store_id,code) do update set starts_at=excluded.starts_at,ends_at=excluded.ends_at;
 end loop;
 insert into staffing_audit(actor,action,entity_id,details) values(coalesce(p_actor::text,'bootstrap-super-admin'),'schedule_settings',p_store::text,jsonb_build_object('before',v_before,'after',staffing_schedule_settings(p_store)));
 return staffing_schedule_settings(p_store)||jsonb_build_object('settings_version',md5(staffing_schedule_settings(p_store)::text));
end $$;

create function staffing_schedule_assignment_snapshot() returns trigger language plpgsql set search_path=public as $$
declare v_settings jsonb; v_session jsonb; v_zone text; v_date date; v_changed boolean;
begin
 select time_zone into v_zone from stores where id=new.store_id;
 v_changed:=tg_op='INSERT';
 if tg_op='UPDATE' then v_changed:=new.session_code is distinct from old.session_code or new.store_id<>old.store_id; end if;
 if new.session_code is null then new.session_start:=null; new.session_end:=null;
 elsif v_changed then
  v_settings:=staffing_schedule_settings(new.store_id);
  select x into v_session from jsonb_array_elements(v_settings->'sessions') x where x->>'code'=new.session_code;
  if v_session is null then raise exception 'Invalid schedule session'; end if;
  new.session_start:=(v_session->>'starts_at')::time; new.session_end:=(v_session->>'ends_at')::time;
 else new.session_start:=old.session_start; new.session_end:=old.session_end;
 end if;
 if new.session_code is not null then
  v_date:=(new.starts_at at time zone v_zone)::date;
  if new.starts_at<>(v_date+new.session_start) at time zone v_zone or new.ends_at<>((v_date+case when new.session_end<=new.session_start then 1 else 0 end)+new.session_end) at time zone v_zone then
   if v_changed then raise exception 'Session times do not match'; end if;
   -- Re-selecting the same code may explicitly adopt its updated branch hours.
   select x into v_session from jsonb_array_elements(staffing_schedule_settings(new.store_id)->'sessions') x where x->>'code'=new.session_code;
   if new.starts_at=(v_date+(v_session->>'starts_at')::time) at time zone v_zone
    and new.ends_at=((v_date+case when (v_session->>'ends_at')::time<=(v_session->>'starts_at')::time then 1 else 0 end)+(v_session->>'ends_at')::time) at time zone v_zone then
    new.session_start:=(v_session->>'starts_at')::time; new.session_end:=(v_session->>'ends_at')::time;
   else
    -- Existing manual editors may move/resize a session to custom hours.
    new.session_code:=null; new.session_start:=null; new.session_end:=null;
   end if;
  end if;
 end if;
 v_changed:=tg_op='INSERT';
 if tg_op='UPDATE' then v_changed:=new.role_ids is distinct from old.role_ids or new.store_id<>old.store_id; end if;
 if v_changed then
  if new.role_ids is null or cardinality(new.role_ids)>10 or cardinality(new.role_ids)<>(select count(distinct x) from unnest(new.role_ids) x)
   or exists(select 1 from unnest(new.role_ids) x where not exists(select 1 from staffing_schedule_roles where id=x and store_id=new.store_id and (active or (tg_op='UPDATE' and new.store_id=old.store_id and x=any(old.role_ids))))) then raise exception 'Invalid branch roles'; end if;
  select coalesce(array_agg(case when tg_op='UPDATE' and new.store_id=old.store_id and u.id=any(old.role_ids) then old.role_names[array_position(old.role_ids,u.id)] else r.name end order by u.ord),'{}') into new.role_names from unnest(new.role_ids) with ordinality u(id,ord) join staffing_schedule_roles r on r.id=u.id;
 else new.role_names:=old.role_names;
 end if;
 return new;
end $$;
create trigger staffing_schedule_assignment_snapshot before insert or update on staffing_shifts for each row execute function staffing_schedule_assignment_snapshot();

create or replace function public.staffing_commit_week(p_actor uuid,p_bootstrap boolean,p_store uuid,p_week date,p_version text,p_shifts jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare
  v_stores uuid[]; v_store stores; v_start timestamptz; v_end timestamptz;
  v_before jsonb; v_ids uuid[]; v_keep uuid[]; v_row jsonb; v_old staffing_shifts;
  v_roles uuid[]; v_session text; v_id uuid; v_staff uuid; v_from timestamptz; v_to timestamptz; v_label text;
begin
  v_stores:=staffing_actor_stores(p_actor,p_bootstrap);
  if not p_store=any(v_stores) then raise exception 'FORBIDDEN'; end if;
  select * into v_store from stores where id=p_store and active for share;
  if v_store.id is null then raise exception 'Choose an active store'; end if;
  if p_week is null or extract(isodow from p_week)<>1 then raise exception 'Week must start on Monday'; end if;
  if jsonb_typeof(p_shifts)<>'array' or p_shifts is null or jsonb_array_length(p_shifts)>1000 then raise exception 'Invalid weekly schedule'; end if;
  v_start:=p_week::timestamp at time zone v_store.time_zone;
  v_end:=(p_week+7)::timestamp at time zone v_store.time_zone;
  perform pg_advisory_xact_lock(hashtext('staffing-schedule'),hashtext(p_store::text||p_week::text));
  -- Serialize with other-store commits, individual shift publication, and bot
  -- attendance (all acquire the staff row before mutating a shift/attempt).
  perform st.id from staffing_staff st where st.id in (
    select (r->>'staff_id')::uuid from jsonb_array_elements(p_shifts) r
    union select staff_id from staffing_shifts where store_id=p_store and starts_at<v_end and ends_at>v_start
  ) order by st.id for update;
  if p_version is null or p_version<>staffing_schedule_version(p_store,v_start,v_end) then raise exception 'SCHEDULE_STALE'; end if;
  select coalesce(jsonb_agg(to_jsonb(sh) order by sh.id),'[]'::jsonb),coalesce(array_agg(sh.id),'{}'::uuid[]) into v_before,v_ids
    from staffing_shifts sh where sh.store_id=p_store and sh.starts_at>=v_start and sh.starts_at<v_end;
  select coalesce(array_agg((r->>'id')::uuid),'{}'::uuid[]) into v_keep from jsonb_array_elements(p_shifts) r where nullif(r->>'id','') is not null;
  if cardinality(v_keep)<>(select count(distinct x) from unnest(v_keep) x) then raise exception 'Duplicate shift ID'; end if;
  if exists(select 1 from unnest(v_keep) x where not x=any(v_ids)) then raise exception 'FORBIDDEN'; end if;
  for v_old in select * from staffing_shifts where id=any(v_ids) loop
    select r into v_row from jsonb_array_elements(p_shifts) r where r->>'id'=v_old.id::text;
    if v_row is null or (v_row->>'staff_id')::uuid<>v_old.staff_id or (v_row->>'starts_at')::timestamptz<>v_old.starts_at or (v_row->>'ends_at')::timestamptz<>v_old.ends_at or trim(v_row->>'label')<>v_old.label or (v_row ? 'role_ids' and v_row->'role_ids' is distinct from to_jsonb(v_old.role_ids)) or (v_row ? 'session_code' and v_row->>'session_code' is distinct from v_old.session_code) then
      if exists(select 1 from staffing_attempts where shift_id=v_old.id) or exists(select 1 from staffing_sessions where shift_id=v_old.id) then raise exception 'SCHEDULE_LOCKED'; end if;
      if not exists(select 1 from staffing_staff where id=v_old.staff_id and home_store_id=any(v_stores) and active) then raise exception 'FORBIDDEN'; end if;
    end if;
  end loop;
  -- Only remove IDs in the versioned snapshot. A concurrent legacy insertion for
  -- a different staff member must never be silently removed by replacement.
  delete from staffing_shifts where id=any(v_ids) and not id=any(v_keep);
  -- Existing rows are updated before conflict checks, allowing atomic swaps.
  for v_row in select * from jsonb_array_elements(p_shifts) loop
    v_id:=nullif(v_row->>'id','')::uuid;
    v_staff:=(v_row->>'staff_id')::uuid;
    v_from:=(v_row->>'starts_at')::timestamptz;
    v_to:=(v_row->>'ends_at')::timestamptz;
    v_label:=trim(v_row->>'label');
    select * into v_old from staffing_shifts where id=v_id;
    if v_row ? 'role_ids' and jsonb_typeof(v_row->'role_ids')<>'array' then raise exception 'Invalid branch roles'; end if;
    v_roles:=case when v_row ? 'role_ids' then array(select jsonb_array_elements_text(v_row->'role_ids')::uuid) else coalesce(v_old.role_ids,'{}') end;
    v_session:=case when v_row ? 'session_code' then v_row->>'session_code' else v_old.session_code end;
    if v_id is not null and exists(select 1 from staffing_shifts where id=v_id and staff_id=v_staff and starts_at=v_from and ends_at=v_to and label=v_label and role_ids=v_roles and session_code is not distinct from v_session) then continue; end if;
    if v_staff is null or v_from is null or v_to is null or v_label is null or length(v_label) not between 1 and 80 or v_from<v_start or v_from>=v_end or v_to<v_from+interval '30 minutes' or v_to>v_from+interval '24 hours' then raise exception 'Invalid shift time or label'; end if;
    if not exists(select 1 from staffing_staff where id=v_staff and active and home_store_id=any(v_stores)) then raise exception 'FORBIDDEN'; end if;
    if v_id is null then
      insert into staffing_shifts(staff_id,store_id,label,starts_at,ends_at,role_ids,session_code) values(v_staff,p_store,v_label,v_from,v_to,v_roles,v_session);
    else
      update staffing_shifts set staff_id=v_staff,label=v_label,starts_at=v_from,ends_at=v_to,role_ids=v_roles,session_code=v_session where id=v_id;
    end if;
  end loop;
  if exists(
    select 1 from staffing_shifts a join staffing_shifts b on a.staff_id=b.staff_id and a.id<>b.id and a.starts_at<b.ends_at and a.ends_at>b.starts_at
    where a.store_id=p_store and a.starts_at>=v_start and a.starts_at<v_end
  ) then raise exception 'SCHEDULE_OVERLAP'; end if;
  insert into staffing_audit(actor,action,entity_id,details) values(coalesce(p_actor::text,'bootstrap-super-admin'),'commit_week',p_store::text,jsonb_build_object('week_start',p_week,'before',v_before,'after',(select coalesce(jsonb_agg(to_jsonb(sh) order by sh.id),'[]'::jsonb) from staffing_shifts sh where sh.store_id=p_store and sh.starts_at>=v_start and sh.starts_at<v_end)));
  return staffing_schedule_week(p_actor,p_bootstrap,p_store,p_week);
end $$;


revoke all on function staffing_schedule_settings(uuid),staffing_schedule_week_assignments_base(uuid,boolean,uuid,date),staffing_schedule_week(uuid,boolean,uuid,date),staffing_save_schedule_settings(uuid,boolean,uuid,text,jsonb,jsonb),staffing_schedule_assignment_snapshot() from public,anon,authenticated;
grant execute on function staffing_schedule_settings(uuid),staffing_schedule_week_assignments_base(uuid,boolean,uuid,date),staffing_schedule_week(uuid,boolean,uuid,date),staffing_save_schedule_settings(uuid,boolean,uuid,text,jsonb,jsonb),staffing_schedule_assignment_snapshot() to service_role;
commit;
