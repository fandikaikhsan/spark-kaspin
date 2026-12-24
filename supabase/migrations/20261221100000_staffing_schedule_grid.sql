begin;
set local lock_timeout = '5s';
set local search_path = public;

create table staffing_schedule_days_off (
  store_id uuid not null references stores(id) on delete cascade,
  staff_id uuid not null references staffing_staff(id),
  work_date date not null,
  primary key (store_id, staff_id, work_date)
);
create table staffing_profile_photos (
  staff_id uuid primary key references staffing_staff(id) on delete cascade,
  jpeg bytea not null check(octet_length(jpeg) between 5 and 131072),
  updated_at timestamptz not null default clock_timestamp()
);
alter table staffing_schedule_days_off enable row level security;
alter table staffing_profile_photos enable row level security;
revoke all on staffing_schedule_days_off, staffing_profile_photos from public, anon, authenticated;
grant select, insert, update, delete on staffing_schedule_days_off, staffing_profile_photos to service_role;

-- Older schedule entry points also replace the day-off marker when they assign a shift.
create function staffing_clear_day_off_for_shift() returns trigger language plpgsql set search_path = public as $$
begin
  delete from staffing_schedule_days_off
  where store_id = new.store_id and staff_id = new.staff_id
    and work_date = (new.starts_at at time zone (select time_zone from stores where id = new.store_id))::date;
  return new;
end $$;
create trigger staffing_shift_clears_day_off after insert or update of store_id,staff_id,starts_at
  on staffing_shifts for each row execute function staffing_clear_day_off_for_shift();

create function staffing_schedule_cell(p_store uuid, p_staff uuid, p_day date, p_zone text)
returns jsonb language sql stable set search_path = public as $$
  with assignment as (
    select coalesce(jsonb_agg(to_jsonb(sh) order by sh.starts_at, sh.id), '[]'::jsonb) as shifts,
      coalesce(bool_or(
        exists(select 1 from staffing_attempts a where a.shift_id = sh.id)
        or exists(select 1 from staffing_sessions se where se.shift_id = sh.id)
        or exists(select 1 from staffing_attendance_batch_members m join staffing_attendance_batches b on b.id = m.batch_id
          where m.shift_id = sh.id and b.state in ('confirmation','location','photo') and b.expires_at > now())
      ), false) as locked
    from staffing_shifts sh
    where sh.store_id = p_store and sh.staff_id = p_staff
      and sh.starts_at >= p_day::timestamp at time zone p_zone
      and sh.starts_at < (p_day + 1)::timestamp at time zone p_zone
  ), cell as (
    select assignment.*, exists(select 1 from staffing_schedule_days_off d
      where d.store_id = p_store and d.staff_id = p_staff and d.work_date = p_day) as day_off
    from assignment
  )
  select jsonb_build_object('staff_id', p_staff, 'day', p_day, 'shifts', shifts, 'locked', locked, 'day_off', day_off,
    'version', case when not day_off and shifts = '[]'::jsonb then 'empty' else md5(jsonb_build_array(shifts,day_off)::text) end)
  from cell;
$$;

create function staffing_schedule_grid(p_actor uuid, p_bootstrap boolean, p_store uuid, p_from date, p_to date)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  scope uuid[] := staffing_actor_stores(p_actor, p_bootstrap);
  branch stores;
  settings jsonb;
  result jsonb;
begin
  if p_store is null or not p_store = any(scope) then raise exception 'FORBIDDEN'; end if;
  select * into branch from stores where id = p_store and active;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to - p_from not between 0 and 30 then raise exception 'Select a schedule period of up to 31 days'; end if;
  settings := staffing_schedule_settings(p_store);
  with dates as materialized (
    select sh.staff_id, (sh.starts_at at time zone branch.time_zone)::date as day
    from staffing_shifts sh where sh.store_id = p_store
      and sh.starts_at >= p_from::timestamp at time zone branch.time_zone
      and sh.starts_at < (p_to + 1)::timestamp at time zone branch.time_zone
    union
    select d.staff_id, d.work_date from staffing_schedule_days_off d
    where d.store_id = p_store and d.work_date between p_from and p_to
  ), staff as (
    select st.id, st.full_name, st.code, st.active and st.home_store_id = any(scope) as editable,
      case when st.home_store_id = any(scope) then ph.updated_at end as photo_version
    from staffing_staff st left join staffing_profile_photos ph on ph.staff_id = st.id
    where (st.home_store_id = p_store and st.active) or exists(select 1 from dates d where d.staff_id = st.id)
  )
  select settings || jsonb_build_object(
    'settings_version', md5(jsonb_build_array(settings, branch.time_zone)::text),
    'staff', (select coalesce(jsonb_agg(to_jsonb(s) order by s.full_name, s.id),'[]'::jsonb) from staff s),
    'cells', (select coalesce(jsonb_agg(staffing_schedule_cell(p_store, d.staff_id, d.day, branch.time_zone)), '[]'::jsonb) from dates d)
  ) into result;
  return result;
end $$;

create function staffing_save_schedule_grid(
  p_actor uuid, p_bootstrap boolean, p_store uuid, p_key uuid, p_settings_version text, p_changes jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  scope uuid[] := staffing_actor_stores(p_actor, p_bootstrap);
  actor_name text := coalesce(p_actor::text, 'bootstrap-super-admin');
  signature text := md5(jsonb_build_array(p_store, p_settings_version, p_changes)::text);
  cached staffing_operation_keys;
  branch stores;
  settings jsonb;
  entry record;
  week_start date;
  snapshot jsonb;
  prior staffing_shifts;
  shift_preset jsonb;
  starts timestamptz;
  ends timestamptz;
  shift_id uuid;
  touched uuid[] := '{}';
  result jsonb;
begin
  if p_store is null or not p_store = any(scope) then raise exception 'FORBIDDEN'; end if;
  select * into branch from stores where id = p_store and active for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_key is null or jsonb_typeof(p_changes) is distinct from 'array' then raise exception 'Invalid schedule changes'; end if;
  if jsonb_array_length(p_changes) not between 1 and 1000 or
    (select count(distinct (staff_id, day)) from jsonb_to_recordset(p_changes) e(staff_id uuid, day date))
      <> jsonb_array_length(p_changes) then raise exception 'Invalid schedule changes'; end if;

  insert into staffing_operation_keys(key,actor,action,data_hash)
  values (p_key,actor_name,'save_schedule_grid',signature) on conflict do nothing;
  if not found then
    select * into cached from staffing_operation_keys where key = p_key;
    if cached.actor <> actor_name or cached.action <> 'save_schedule_grid' or cached.data_hash <> signature then raise exception 'SCHEDULE_STALE'; end if;
    return cached.result;
  end if;

  -- The weekly and grid editors acquire the same week locks before taking staff locks.
  for week_start in select distinct e.day - (extract(isodow from e.day)::int - 1)
    from jsonb_to_recordset(p_changes) e(day date) where e.day is not null order by 1
  loop
    perform pg_advisory_xact_lock(hashtext('staffing-schedule'), hashtext(p_store::text || week_start::text));
  end loop;
  perform st.id from staffing_staff st where st.id in
    (select distinct staff_id from jsonb_to_recordset(p_changes) e(staff_id uuid)) order by st.id for update;
  settings := staffing_schedule_settings(p_store);
  if p_settings_version is distinct from md5(jsonb_build_array(settings, branch.time_zone)::text) then raise exception 'SCHEDULE_STALE'; end if;

  for entry in select * from jsonb_to_recordset(p_changes)
    e(staff_id uuid, day date, version text, mode text, session_code text, role_ids uuid[])
    order by staff_id, day
  loop
    if entry.day is null or entry.mode is null or entry.mode not in ('shift','off','clear')
      or entry.role_ids is null or cardinality(entry.role_ids) > 10 then raise exception 'Invalid schedule assignment'; end if;
    if not exists(select 1 from staffing_staff where id = entry.staff_id and active and home_store_id = any(scope)) then
      raise exception 'FORBIDDEN';
    end if;
    snapshot := staffing_schedule_cell(p_store, entry.staff_id, entry.day, branch.time_zone);
    if entry.version is distinct from snapshot->>'version' then raise exception 'SCHEDULE_STALE'; end if;
    if (snapshot->>'locked')::boolean then raise exception 'SCHEDULE_LOCKED'; end if;
    if jsonb_array_length(snapshot->'shifts') > 1 then raise exception 'This day has multiple shifts. Edit it in the detailed planner.'; end if;
    select * into prior from staffing_shifts where id = (snapshot->'shifts'->0->>'id')::uuid;
    if entry.mode in ('off','clear') then
      delete from staffing_shifts where id = prior.id;
      if entry.mode = 'off' then
        insert into staffing_schedule_days_off(store_id, staff_id, work_date)
        values (p_store, entry.staff_id, entry.day) on conflict do nothing;
      else
        delete from staffing_schedule_days_off where store_id = p_store and staff_id = entry.staff_id and work_date = entry.day;
      end if;
    else
      if prior.id is not null and entry.session_code is not distinct from prior.session_code then
        starts := prior.starts_at;
        ends := prior.ends_at;
      else
        select value into shift_preset from jsonb_array_elements(settings->'sessions') where value->>'code' = entry.session_code;
        if not found then raise exception 'Choose a configured shift'; end if;
        starts := (entry.day + (shift_preset->>'starts_at')::time) at time zone branch.time_zone;
        ends := (entry.day + (shift_preset->>'ends_at')::time +
          case when (shift_preset->>'ends_at')::time <= (shift_preset->>'starts_at')::time then interval '1 day' else interval '0' end)
          at time zone branch.time_zone;
      end if;
      if prior.id is null then
        insert into staffing_shifts(store_id, staff_id, label, starts_at, ends_at, session_code, role_ids)
        values (p_store, entry.staff_id, entry.session_code, starts, ends, entry.session_code, entry.role_ids)
        returning id into shift_id;
      else
        update staffing_shifts set starts_at = starts, ends_at = ends, session_code = entry.session_code,
          label = case when session_code is not distinct from entry.session_code then label else entry.session_code end,
          role_ids = entry.role_ids where id = prior.id returning id into shift_id;
      end if;
      touched := array_append(touched, shift_id);
    end if;
    insert into staffing_audit(actor,action,entity_id,details) values (actor_name,'save_schedule_cell',p_store::text,
      jsonb_build_object('before',snapshot,'after',staffing_schedule_cell(p_store, entry.staff_id, entry.day, branch.time_zone)));
  end loop;
  if exists(select 1 from staffing_shifts sh join staffing_shifts other
    on sh.staff_id = other.staff_id and sh.id <> other.id and sh.starts_at < other.ends_at and sh.ends_at > other.starts_at
    where sh.id = any(touched)) then raise exception 'SCHEDULE_OVERLAP'; end if;

  result := jsonb_build_object('saved', jsonb_array_length(p_changes));
  update staffing_operation_keys set result = jsonb_build_object('saved', jsonb_array_length(p_changes)) where key = p_key;
  return result;
end $$;

create function staffing_schedule_month_summary(p_actor uuid, p_bootstrap boolean, p_store uuid, p_staff uuid, p_month date)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  scope uuid[] := staffing_actor_stores(p_actor, p_bootstrap);
  branch stores;
  from_time timestamptz;
  to_time timestamptz;
  result jsonb;
begin
  if p_store is null or not p_store = any(scope) or not exists(select 1 from staffing_staff st where st.id = p_staff and
      (st.home_store_id = any(scope) or exists(select 1 from staffing_shifts sh where sh.staff_id = p_staff and sh.store_id = p_store)))
    then raise exception 'FORBIDDEN'; end if;
  select * into strict branch from stores where id = p_store;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Select a valid month'; end if;
  from_time := p_month::timestamp at time zone branch.time_zone;
  to_time := (p_month + interval '1 month') at time zone branch.time_zone;
  with assigned as (
    select starts_at, ends_at from staffing_shifts where staff_id = p_staff and store_id = p_store and not overtime_only
  ), worked as (
    select coalesce(se.corrected_in_at, se.check_in_at) as starts_at, coalesce(se.corrected_out_at, se.check_out_at) as ends_at
    from staffing_sessions se join staffing_shifts sh on sh.id = se.shift_id
    where se.staff_id = p_staff and sh.store_id = p_store and se.verification_state = 'confirmed'
    union all
    select coalesce(u.corrected_in_at,u.check_in_at), coalesce(u.corrected_out_at,u.check_out_at)
    from staffing_unplanned_sessions u where u.staff_id = p_staff and u.store_id = p_store
      and u.verification_state = 'confirmed' and u.resolution_session_id is null
  ), periods as (
    select 'scheduled' as kind, * from assigned union all select 'worked', * from worked
  ), totals as (
    select kind, count(*) filter(where starts_at >= from_time) as shifts,
      coalesce(sum(extract(epoch from least(ends_at,to_time) - greatest(starts_at,from_time)) / 60),0) as minutes
    from periods where ends_at > starts_at and ends_at > from_time and starts_at < to_time group by kind
  )
  select jsonb_build_object('scheduled', jsonb_build_object('shifts',0,'minutes',0), 'worked', jsonb_build_object('shifts',0,'minutes',0))
    || coalesce(jsonb_object_agg(kind, jsonb_build_object('shifts',shifts,'minutes',minutes)), '{}'::jsonb)
    into result from totals;
  return result;
end $$;

create function staffing_read_profile_photo(p_actor uuid,p_bootstrap boolean,p_staff uuid)
returns text language plpgsql stable set search_path = public as $$
begin
  if not exists(select 1 from staffing_staff where id = p_staff and home_store_id = any(staffing_actor_stores(p_actor,p_bootstrap)))
  then raise exception 'FORBIDDEN'; end if;
  return (select encode(jpeg,'base64') from staffing_profile_photos where staff_id = p_staff);
end $$;

create function staffing_set_profile_photo(p_actor uuid,p_bootstrap boolean,p_staff uuid,p_jpeg text)
returns void language plpgsql set search_path = public as $$
begin
  if not exists(select 1 from staffing_staff where id = p_staff and home_store_id = any(staffing_actor_stores(p_actor,p_bootstrap)))
  then raise exception 'FORBIDDEN'; end if;
  if p_jpeg is null then delete from staffing_profile_photos where staff_id = p_staff;
  else
    insert into staffing_profile_photos(staff_id,jpeg) values(p_staff,decode(p_jpeg,'base64'))
    on conflict(staff_id) do update set jpeg = excluded.jpeg, updated_at = clock_timestamp();
  end if;
end $$;

revoke all on function staffing_clear_day_off_for_shift(), staffing_schedule_cell(uuid,uuid,date,text),
  staffing_schedule_grid(uuid,boolean,uuid,date,date), staffing_save_schedule_grid(uuid,boolean,uuid,uuid,text,jsonb),
  staffing_schedule_month_summary(uuid,boolean,uuid,uuid,date),
  staffing_read_profile_photo(uuid,boolean,uuid), staffing_set_profile_photo(uuid,boolean,uuid,text)
  from public,anon,authenticated;
grant execute on function staffing_clear_day_off_for_shift(), staffing_schedule_cell(uuid,uuid,date,text),
  staffing_schedule_grid(uuid,boolean,uuid,date,date), staffing_save_schedule_grid(uuid,boolean,uuid,uuid,text,jsonb),
  staffing_schedule_month_summary(uuid,boolean,uuid,uuid,date),
  staffing_read_profile_photo(uuid,boolean,uuid), staffing_set_profile_photo(uuid,boolean,uuid,text) to service_role;
notify pgrst, 'reload schema';
commit;
