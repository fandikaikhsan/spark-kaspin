begin;

create table if not exists public.stock_opname_sessions (
  id uuid primary key,
  store_id uuid not null references public.stores(id),
  form_id uuid not null references public.stock_opname_forms(id),
  counted_by text not null,
  submitted_by text not null,
  started_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  outcome text check (outcome in ('submitted','cancelled','abandoned')),
  closed_by text,
  check ((closed_at is null and outcome is null and closed_by is null)
      or (closed_at is not null and outcome is not null and closed_by is not null))
);

create unique index if not exists stock_opname_one_active_session
  on public.stock_opname_sessions(store_id, form_id) where closed_at is null;

alter table public.stock_opname_sessions enable row level security;
revoke all on public.stock_opname_sessions from public, anon, authenticated, service_role;
grant select on public.stock_opname_sessions to service_role;

create or replace function public.start_stock_opname_session(
  p_id uuid, p_store uuid, p_form uuid, p_revision integer, p_counter text, p_submitter text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_session public.stock_opname_sessions%rowtype;
begin
  perform 1 from public.stores where id=p_store and active for share;
  if not found then raise exception 'Pilih toko yang aktif.' using errcode='23514'; end if;
  perform 1 from public.stock_opname_forms
    where id=p_form and revision=p_revision and active and deleted_at is null for share;
  if not found then
    raise exception 'Formulir berubah atau sudah tidak aktif. Muat ulang formulir.' using errcode='40001';
  end if;

  insert into public.stock_opname_sessions(id,store_id,form_id,counted_by,submitted_by)
    values(p_id,p_store,p_form,p_counter,p_submitter) on conflict do nothing;

  select * into v_session from public.stock_opname_sessions where id=p_id;
  if found then
    if v_session.closed_at is null and v_session.store_id=p_store and v_session.form_id=p_form
        and v_session.counted_by=p_counter and v_session.submitted_by=p_submitter then
      return jsonb_build_object('active',true);
    end if;
    raise exception 'Sesi hitung sudah ditutup atau tidak cocok. Mulai hitung baru.' using errcode='55000';
  end if;

  select * into v_session from public.stock_opname_sessions
    where store_id=p_store and form_id=p_form and closed_at is null;
  if found then
    return jsonb_build_object('active',false,'owner',v_session.counted_by,'sessionId',v_session.id);
  end if;
  raise exception 'Sesi baru saja ditutup. Coba mulai lagi.' using errcode='40001';
end;
$$;

create or replace function public.close_stock_opname_session(p_id uuid, p_actor text, p_abandon boolean)
returns void language plpgsql security definer set search_path=public as $$
declare v_session public.stock_opname_sessions%rowtype;
begin
  select * into v_session from public.stock_opname_sessions where id=p_id for update;
  if not found or (not p_abandon and v_session.submitted_by<>p_actor) then
    raise exception 'Sesi hitung tidak ditemukan.' using errcode='P0002';
  end if;
  if v_session.closed_at is null then
    update public.stock_opname_sessions
      set closed_at=clock_timestamp(), outcome=case when p_abandon then 'abandoned' else 'cancelled' end, closed_by=p_actor
      where id=p_id;
  end if;
end;
$$;

create or replace function public.submit_stock_opname_session(
  p_id uuid, p_form uuid, p_revision integer, p_store uuid, p_counter text, p_submitter text, p_answers jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_session public.stock_opname_sessions%rowtype; v_result jsonb;
begin
  select * into v_session from public.stock_opname_sessions where id=p_id for update;
  if not found or v_session.store_id<>p_store or v_session.form_id<>p_form
      or v_session.counted_by<>p_counter or v_session.submitted_by<>p_submitter
      or (v_session.closed_at is not null and v_session.outcome<>'submitted') then
    raise exception 'Sesi hitung sudah ditutup atau belum dimulai. Mulai hitung baru.' using errcode='55000';
  end if;
  v_result := public.submit_stock_opname_form(p_id,p_form,p_revision,p_store,p_counter,p_submitter,p_answers);
  if v_session.closed_at is null then
    update public.stock_opname_sessions set closed_at=clock_timestamp(), outcome='submitted', closed_by=p_counter where id=p_id;
  end if;
  return v_result;
end;
$$;

revoke all on function public.start_stock_opname_session(uuid,uuid,uuid,integer,text,text),
  public.close_stock_opname_session(uuid,text,boolean),
  public.submit_stock_opname_session(uuid,uuid,integer,uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.start_stock_opname_session(uuid,uuid,uuid,integer,text,text),
  public.close_stock_opname_session(uuid,text,boolean),
  public.submit_stock_opname_session(uuid,uuid,integer,uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
