begin;
set local lock_timeout = '5s';
set local search_path = public;

alter table staffing_schedule_roles add column abbreviation text
  check (abbreviation ~ '^[A-Z0-9][A-Z0-9-]{0,7}$');
create unique index staffing_schedule_roles_active_abbreviation
  on staffing_schedule_roles(store_id, abbreviation) where active and abbreviation is not null;

alter function staffing_schedule_settings(uuid) rename to staffing_schedule_settings_abbreviations_base;
create function staffing_schedule_settings(p_store uuid) returns jsonb language sql stable set search_path = public as $$
  select jsonb_set(base.settings, '{roles}', coalesce((
    select jsonb_agg(role.value || jsonb_build_object('abbreviation', r.abbreviation) order by role.position)
    from jsonb_array_elements(base.settings->'roles') with ordinality as role(value, position)
    join staffing_schedule_roles r on r.id = (role.value->>'id')::uuid
  ), '[]'::jsonb))
  || jsonb_build_object('role_abbreviations', coalesce((
    select jsonb_object_agg(r.id, r.abbreviation) from staffing_schedule_roles r
    where r.store_id = p_store and r.abbreviation is not null
  ), '{}'::jsonb))
  from (select staffing_schedule_settings_abbreviations_base(p_store) as settings) base;
$$;

-- The existing save chain continues to apply coverage, colors, and weekly version
-- checks. Save each abbreviation as part of the role catalog update.
create or replace function staffing_save_schedule_settings_planning_base(
  p_actor uuid,p_bootstrap boolean,p_store uuid,p_version text,p_roles jsonb,p_sessions jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_before jsonb;
  r jsonb;
  v_id uuid;
  v_code text;
  v_seen uuid[] := '{}';
begin
  if not p_store=any(staffing_actor_stores(p_actor,p_bootstrap)) then raise exception 'FORBIDDEN'; end if;
  perform id from stores where id=p_store and active for update;
  if not found then raise exception 'Choose an active store'; end if;
  v_before := staffing_schedule_settings(p_store);
  if p_version is null or p_version <> md5(v_before::text) then raise exception 'SCHEDULE_STALE'; end if;
  if p_roles is null or jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) > 50
     or p_sessions is null or jsonb_typeof(p_sessions) <> 'array' or jsonb_array_length(p_sessions) <> 5 then
    raise exception 'Invalid schedule settings';
  end if;
  if exists(select 1 from jsonb_array_elements(p_roles) x where jsonb_typeof(x) <> 'object' or nullif(trim(x->>'name'),'') is null or length(trim(x->>'name')) > 40)
     or (select count(distinct lower(trim(x->>'name'))) from jsonb_array_elements(p_roles) x) <> jsonb_array_length(p_roles) then
    raise exception 'Invalid role names';
  end if;
  if exists(select 1 from jsonb_array_elements(p_roles) x where
      (x ? 'abbreviation' and jsonb_typeof(x->'abbreviation') not in ('null','string'))
      or nullif(upper(trim(x->>'abbreviation')), '') !~ '^[A-Z0-9][A-Z0-9-]{0,7}$') then
    raise exception 'INVALID_ROLE_ABBREVIATION';
  end if;

  -- Archiving first also allows two active roles to exchange abbreviations.
  update staffing_schedule_roles set active=false where store_id=p_store;
  for r in select * from jsonb_array_elements(p_roles) loop
    v_id := nullif(r->>'id','')::uuid;
    v_code := nullif(upper(trim(r->>'abbreviation')), '');
    if v_id is null then
      insert into staffing_schedule_roles(store_id,name,abbreviation)
      values(p_store,trim(r->>'name'),v_code) returning id into v_id;
    else
      if v_id=any(v_seen) then raise exception 'Duplicate role ID'; end if;
      update staffing_schedule_roles set name=trim(r->>'name'),active=true,
        abbreviation=case when r ? 'abbreviation' then v_code else abbreviation end
      where id=v_id and store_id=p_store;
      if not found then raise exception 'FORBIDDEN'; end if;
    end if;
    v_seen := array_append(v_seen,v_id);
  end loop;

  if (select count(distinct x->>'code') from jsonb_array_elements(p_sessions) x where x->>'code' in ('S1','S2','S3','S4','S5')) <> 5 then
    raise exception 'Invalid sessions';
  end if;
  for r in select * from jsonb_array_elements(p_sessions) loop
    if coalesce(r->>'starts_at','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(r->>'ends_at','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Invalid session time';
    end if;
    insert into staffing_schedule_sessions(store_id,code,starts_at,ends_at)
    values(p_store,r->>'code',(r->>'starts_at')::time,(r->>'ends_at')::time)
    on conflict(store_id,code) do update set starts_at=excluded.starts_at,ends_at=excluded.ends_at;
  end loop;
  insert into staffing_audit(actor,action,entity_id,details)
  values(coalesce(p_actor::text,'bootstrap-super-admin'),'schedule_settings',p_store::text,
    jsonb_build_object('before',v_before,'after',staffing_schedule_settings(p_store)));
  return staffing_schedule_settings(p_store)||jsonb_build_object('settings_version',md5(staffing_schedule_settings(p_store)::text));
end $$;

revoke all on function staffing_schedule_settings(uuid) from public,anon,authenticated;
grant execute on function staffing_schedule_settings(uuid) to service_role;
notify pgrst, 'reload schema';
commit;
