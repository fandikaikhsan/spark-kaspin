begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set local search_path=public;

-- Store-specific scheduling overrides only. Existing defaults and POS data stay intact.
alter table staffing_schedule_sessions
 add column color text check(color ~ '^#[0-9A-Fa-f]{6}$'),
 add column male_headcount integer not null default 1 check(male_headcount between 0 and 100);

create or replace function staffing_schedule_settings(p_store uuid) returns jsonb language sql stable set search_path=public as $$
 select jsonb_set(v,'{sessions}',(
  select jsonb_agg(x||jsonb_build_object(
   'headcount',s.headcount,
   'default_headcount',n.total/5+case when substring(x->>'code' from 2)::int<=n.total%5 then 1 else 0 end,
   'color',coalesce(s.color,case x->>'code' when 'S1' then '#ffe45c' when 'S2' then '#65cfe3' when 'S3' then '#ffad59' when 'S4' then '#8d5cf4' else '#183f70' end),
   'male_headcount',coalesce(s.male_headcount,1)) order by x->>'code')
  from jsonb_array_elements(v->'sessions') x
  cross join (select round(count(*)*6.0/7)::int total from staffing_staff where home_store_id=p_store and active) n
  left join staffing_schedule_sessions s on s.store_id=p_store and s.code=x->>'code'))
 from (select staffing_schedule_settings_planning_base(p_store) v) q;
$$;

create or replace function staffing_save_schedule_settings(p_actor uuid,p_bootstrap boolean,p_store uuid,p_version text,p_roles jsonb,p_sessions jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare before_settings jsonb; x jsonb;
begin
 before_settings:=staffing_schedule_settings(p_store);
 -- Retains authorization, row locking, validation and optimistic version checks.
 perform staffing_save_schedule_settings_planning_base(p_actor,p_bootstrap,p_store,p_version,p_roles,p_sessions);
 for x in select * from jsonb_array_elements(p_sessions) loop
  if x ? 'headcount' then
   if x->>'headcount' is not null and (x->>'headcount')!~'^[0-9]{1,3}$' then raise exception 'Target staff tidak valid'; end if;
   update staffing_schedule_sessions set headcount=(x->>'headcount')::int where store_id=p_store and code=x->>'code';
  end if;
  if x ? 'color' then
   if x->>'color' is not null and (x->>'color')!~'^#[0-9A-Fa-f]{6}$' then raise exception 'Warna sesi tidak valid'; end if;
   update staffing_schedule_sessions set color=lower(x->>'color') where store_id=p_store and code=x->>'code';
  end if;
  if x ? 'male_headcount' then
   if coalesce(x->>'male_headcount','')!~'^[0-9]{1,3}$' or (x->>'male_headcount')::int not between 0 and 100
    or (x->>'headcount' is not null and (x->>'male_headcount')::int>(x->>'headcount')::int) then raise exception 'Target pria tidak valid'; end if;
   update staffing_schedule_sessions set male_headcount=(x->>'male_headcount')::int where store_id=p_store and code=x->>'code';
  end if;
 end loop;
 insert into staffing_audit(actor,action,entity_id,details) values(coalesce(p_actor::text,'bootstrap-super-admin'),'schedule_coverage',p_store::text,jsonb_build_object('before',before_settings,'after',staffing_schedule_settings(p_store)));
 return staffing_schedule_settings(p_store)||jsonb_build_object('settings_version',md5(staffing_schedule_settings(p_store)::text));
end $$;

-- Managers can read settings only for stores in their authorized regions.
create function staffing_store_schedule_settings(p_actor uuid,p_bootstrap boolean,p_store uuid)
returns jsonb language plpgsql stable set search_path=public as $$
declare v jsonb;
begin
 if not p_store=any(staffing_actor_stores(p_actor,p_bootstrap)) then raise exception 'FORBIDDEN'; end if;
 select jsonb_build_object('id',s.id,'name',s.name,'time_zone',s.time_zone,'active',s.active,'region_id',r.region_id)
 into v from stores s left join staffing_store_regions r on r.store_id=s.id where s.id=p_store and s.active;
 if v is null then raise exception 'FORBIDDEN'; end if;
 return staffing_schedule_settings(p_store)||jsonb_build_object('store',v,'settings_version',md5(staffing_schedule_settings(p_store)::text));
end $$;

create or replace function staffing_apply_update(p_update jsonb) returns void language plpgsql set search_path=public as $$
declare uid bigint; chat bigint; st staffing_staff; kind text:=p_update->>'kind';
begin
 -- Inactive and unlinked accounts are different states. Keep /cek's detailed
 -- identity response and invitation processing for active/unlinked senders.
 if kind is distinct from 'identity' and p_update->>'chatType'='private' then
  uid:=(p_update->>'userId')::bigint; chat:=(p_update->>'chatId')::bigint;
  if uid>0 and uid=chat and nullif(p_update->>'updateId','') is not null then
   perform staffing_lock_group(chat);
   perform pg_advisory_xact_lock(hashtext('staffing-bot'),hashtext(uid::text));
   select * into st from staffing_staff where telegram_user_id=uid;
   if st.id is not null and not st.active then
    insert into staffing_inbox(update_id) values((p_update->>'updateId')::bigint) on conflict do nothing;
    if not found then return; end if;
    if coalesce((p_update->>'sentAt')::timestamptz,now()) between now()-interval '24 hours' and now()+interval '1 minute' then
     insert into staffing_outbox(payload) values(jsonb_build_object('chat_id',chat,'text','Akun tidak aktif. Hubungi manager.'));
    end if;
    return;
   end if;
  end if;
 end if;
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

revoke all on function staffing_store_schedule_settings(uuid,boolean,uuid) from public,anon,authenticated;
grant execute on function staffing_store_schedule_settings(uuid,boolean,uuid) to service_role;
-- CREATE OR REPLACE preserves existing service-only permissions.
commit;
