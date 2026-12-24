begin;
set local lock_timeout = '5s';
set local search_path = public;

-- Page zero is reserved for the dashboard summary. Keep the criteria in the attendance queue.
create or replace function staffing_attendance_queue(
  p_actor uuid, p_bootstrap boolean, p_store uuid, p_reviewed boolean,
  p_from date, p_to date, p_query text, p_oldest boolean, p_page integer
) returns jsonb language plpgsql stable set search_path = public as $$
declare
  branch stores;
  v_result jsonb;
begin
  if p_store is null or not (p_store = any(staffing_actor_stores(p_actor, p_bootstrap))) then
    raise exception 'FORBIDDEN';
  end if;
  select * into strict branch from stores where id = p_store;

  with entries as materialized (
    select se.id, se.staff_id, st.full_name, st.code, sh.starts_at,
      (sh.starts_at at time zone branch.time_zone)::date as work_date,
      se.verification_state = 'pending' as needs_review, false as unscheduled
    from staffing_shifts sh
    join staffing_sessions se on se.shift_id = sh.id
    join staffing_staff st on st.id = se.staff_id
    where sh.store_id = p_store
    union all
    select u.id, u.staff_id, st.full_name, st.code, u.check_in_at,
      (u.check_in_at at time zone branch.time_zone)::date,
      u.verification_state <> 'rejected', true
    from staffing_unplanned_sessions u
    join staffing_staff st on st.id = u.staff_id
    where u.store_id = p_store and u.resolution_session_id is null
  ), filtered as materialized (
    select * from entries e
    where p_page is distinct from 0 and e.needs_review <> p_reviewed
      and (p_from is null or e.work_date >= p_from)
      and (p_to is null or e.work_date <= p_to)
      and strpos(lower(e.full_name), lower(coalesce(btrim(p_query), ''))) > 0
  ), totals as (
    select count(*)::integer as total from filtered
  ), bounds as (
    select total, least(greatest(1, p_page), greatest(1, (total + 49) / 50)) as page from totals
  ), paged as (
    select * from filtered
    order by case when p_oldest then starts_at end asc, starts_at desc, id
    limit 50 offset (select (page - 1) * 50 from bounds)
  ), details as (
    select q.*, case when q.unscheduled then (
      select item - array['last_location', 'in_batch_id', 'out_batch_id', 'check_in_reporter_id', 'check_out_reporter_id', 'reviewed_by', 'resolved_by']
      from jsonb_array_elements(staffing_unplanned_view(p_actor, p_bootstrap, p_store, q.staff_id)) item
      where item->>'id' = q.id::text
    ) else (
      select jsonb_build_object(
        'id', se.id, 'shift_id', sh.id, 'staff_id', se.staff_id, 'store_id', p_store, 'store_name', branch.name,
        'time_zone', branch.time_zone, 'full_name', q.full_name, 'label', sh.label,
        'starts_at', sh.starts_at, 'ends_at', sh.ends_at, 'session_code', sh.session_code, 'role_names', sh.role_names,
        'check_in_at', se.check_in_at, 'check_out_at', se.check_out_at,
        'corrected_in_at', se.corrected_in_at, 'corrected_out_at', se.corrected_out_at,
        'verification_state', se.verification_state, 'review_note', se.review_note, 'reviewed_at', se.reviewed_at,
        'can_quick_approve', se.verification_state = 'pending'
          and coalesce(se.corrected_out_at, se.check_out_at) is not null
          and staffing_attendance_time_warnings(coalesce(se.corrected_in_at, se.check_in_at), coalesce(se.corrected_out_at, se.check_out_at)) = '[]'::jsonb
          and not (meta.value->>'payroll_locked')::boolean
      ) || meta.value
      from staffing_sessions se join staffing_shifts sh on sh.id = se.shift_id
      cross join lateral (select staffing_attendance_metadata(se.id) as value) meta
      where se.id = q.id
    ) end as value
    from paged q
  )
  select case when p_page = 0 then
    jsonb_build_object('pendingCount', (select count(*) from entries where needs_review))
  else jsonb_build_object(
    'page', b.page, 'total', b.total,
    'pendingCount', (select count(*) from entries where needs_review),
    'sessions', staffing_schedule_settings(p_store)->'sessions',
    'rows', coalesce((select jsonb_agg(value || jsonb_build_object('staff_code', code, 'work_date', work_date)
      order by case when p_oldest then starts_at end asc, starts_at desc, id) from details), '[]'::jsonb)
  ) end into v_result from bounds b;
  return v_result;
end $$;

notify pgrst, 'reload schema';
commit;
