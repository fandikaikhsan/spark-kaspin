-- Configurable, shared employee forms. Counts are immutable snapshots, not stock movements.
begin;
create table if not exists public.stock_opname_forms (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(btrim(name)) between 1 and 100),
  active boolean not null default false,
  revision integer not null default 1 check(revision>0),
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  -- Internal compatibility baseline only; no recipe/count-version management UI.
  cogs_definition jsonb,
  check(deleted_at is null or not active)
);
create unique index if not exists stock_opname_form_name on public.stock_opname_forms(lower(btrim(name))) where deleted_at is null;
create table if not exists public.stock_opname_form_sections (
  form_id uuid not null references public.stock_opname_forms(id) on delete restrict,
  id text not null check(id ~ '^[a-zA-Z0-9_-]{1,100}$'),
  name text not null check(length(btrim(name)) between 1 and 100),
  note text not null default '' check(length(note)<=1000),
  position integer not null check(position>=0),
  primary key(form_id,id), unique(form_id,position)
);
create table if not exists public.stock_opname_form_fields (
  form_id uuid not null,
  section_id text not null,
  id text not null check(id ~ '^[a-zA-Z0-9_-]{1,100}$'),
  name text not null check(length(btrim(name)) between 1 and 200),
  answer_type text not null check(answer_type in ('quantity','boolean')),
  uom text,
  note text not null default '' check(length(note)<=300),
  required boolean not null default true,
  item_id text references public.items(id) on delete restrict,
  base_id text references public.bases(id) on delete restrict,
  position integer not null check(position>=0),
  primary key(form_id,id), unique(form_id,section_id,position),
  constraint stock_opname_form_fields_section_fk foreign key(form_id,section_id) references public.stock_opname_form_sections(form_id,id) on delete cascade,
  check(item_id is null or base_id is null),
  check((answer_type='quantity' and length(btrim(uom)) between 1 and 40) or (answer_type='boolean' and uom is null))
);
alter table public.stock_opname_form_fields drop constraint if exists stock_form_quantity_unit_required;
alter table public.stock_opname_form_fields add constraint stock_form_quantity_unit_required check(answer_type<>'quantity' or (uom is not null and length(btrim(uom)) between 1 and 40));

create or replace function public.stock_opname_form_snapshot(p_form uuid)
returns jsonb language sql stable set search_path=public as $$
  select jsonb_build_object('id',f.id,'name',f.name,'revision',f.revision,'sections',coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'note',s.note,'fields',coalesce((
      select jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'type',q.answer_type,'uom',q.uom,'note',q.note,'required',q.required,'itemId',q.item_id,'baseId',q.base_id) order by q.position)
        from public.stock_opname_form_fields q where q.form_id=s.form_id and q.section_id=s.id
    ),'[]'::jsonb)) order by s.position) from public.stock_opname_form_sections s where s.form_id=f.id
  ),'[]'::jsonb)) from public.stock_opname_forms f where f.id=p_form;
$$;

create or replace function public.save_stock_opname_form(p_id uuid,p_revision integer,p_input jsonb)
returns uuid language plpgsql set search_path=public as $$
declare v_id uuid:=coalesce(p_id,gen_random_uuid()); v_section jsonb; v_field jsonb; v_sections integer:=0; v_fields integer:=0; v_position integer; v_current public.stock_opname_forms%rowtype; v_active boolean;
begin
  if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'name') is distinct from 'string'
    or length(btrim(p_input->>'name')) not between 1 and 100 or jsonb_typeof(p_input->'active') is distinct from 'boolean'
    or jsonb_typeof(p_input->'sections') is distinct from 'array' then raise exception 'Invalid form details' using errcode='23514'; end if;
  if jsonb_array_length(p_input->'sections') not between 1 and 20 then raise exception 'Use 1 to 20 sections' using errcode='23514'; end if;
  v_active:=(p_input->>'active')::boolean;
  if p_id is null then
    if v_active then raise exception 'Create an inactive form first' using errcode='23514'; end if;
    insert into public.stock_opname_forms(id,name,active) values(v_id,btrim(p_input->>'name'),false);
  else
    select * into v_current from public.stock_opname_forms where id=p_id and deleted_at is null for update;
    if not found then raise exception 'Form not found' using errcode='P0002'; end if;
    if p_revision is distinct from v_current.revision then raise exception 'Form changed; reload before saving' using errcode='40001'; end if;
    update public.stock_opname_forms set name=btrim(p_input->>'name'),active=v_active,revision=revision+1,updated_at=clock_timestamp() where id=p_id;
    delete from public.stock_opname_form_sections where form_id=p_id;
  end if;
  for v_section in select value from jsonb_array_elements(p_input->'sections') loop
    if jsonb_typeof(v_section->'fields') is distinct from 'array' then raise exception 'Section questions required' using errcode='23514'; end if;
    if length(coalesce(v_section->>'note',''))>1000 or jsonb_array_length(v_section->'fields')>200 or (v_active and jsonb_array_length(v_section->'fields')=0) then raise exception 'Active sections need questions; use at most 200 questions' using errcode='23514'; end if;
    insert into public.stock_opname_form_sections(form_id,id,name,note,position)
      values(v_id,v_section->>'id',btrim(v_section->>'name'),coalesce(v_section->>'note',''),v_sections);
    v_sections:=v_sections+1; v_position:=0;
    for v_field in select value from jsonb_array_elements(v_section->'fields') loop
      if jsonb_typeof(v_field->'required') is distinct from 'boolean' then raise exception 'Required flag missing' using errcode='23514'; end if;
      insert into public.stock_opname_form_fields(form_id,section_id,id,name,answer_type,uom,note,required,item_id,base_id,position)
        values(v_id,v_section->>'id',v_field->>'id',btrim(v_field->>'name'),v_field->>'type',case when v_field->>'type'='boolean' then null else btrim(v_field->>'uom') end,
          coalesce(v_field->>'note',''),(v_field->>'required')::boolean,nullif(v_field->>'itemId',''),nullif(v_field->>'baseId',''),v_position);
      v_position:=v_position+1; v_fields:=v_fields+1;
    end loop;
  end loop;
  if v_fields>200 then raise exception 'At most 200 questions per form' using errcode='23514'; end if;
  return v_id;
end;
$$;
create or replace function public.delete_stock_opname_form(p_id uuid,p_revision integer)
returns void language plpgsql set search_path=public as $$
declare v_revision integer;
begin
  select revision into v_revision from public.stock_opname_forms where id=p_id and deleted_at is null for update;
  if not found then raise exception 'Form not found' using errcode='P0002'; end if;
  if p_revision is distinct from v_revision then raise exception 'Form changed; reload before deleting' using errcode='40001'; end if;
  update public.stock_opname_forms set active=false,deleted_at=clock_timestamp(),updated_at=clock_timestamp(),revision=revision+1 where id=p_id;
  -- Definitions are no longer needed; historical answers retain their own snapshot.
  delete from public.stock_opname_form_sections where form_id=p_id;
end;
$$;

-- Seed the current 40-question form once. Subsequent migrations never restore removed questions.
do $$
declare v_id uuid:='00000000-0000-4000-8000-000000000040'; v_input jsonb;
begin
  if not exists(select 1 from public.stock_opname_forms where id=v_id) then
    v_input := $stock_seed${
  "sections": [
    {
      "id": "prep",
      "name": "Prep stock",
      "note": "Untuk menentukan jumlah prep besok.",
      "fields": [
        {
          "id": "prep-bayam-krispi",
          "name": "Bayam Krispi",
          "type": "quantity",
          "uom": "Box Medium",
          "note": "",
          "aliases": [
            "Bayam Krispi",
            "Base Bayam Krispi"
          ]
        },
        {
          "id": "prep-sambal",
          "name": "Sambal",
          "type": "quantity",
          "uom": "Box Kecil",
          "note": "",
          "aliases": [
            "Sambal",
            "Base Sambal",
            "Base Sambel"
          ]
        },
        {
          "id": "prep-ayam-suwir",
          "name": "Ayam Suwir",
          "type": "quantity",
          "uom": "Porsi",
          "note": "",
          "aliases": [
            "Ayam Suwir",
            "Prep Ayam Suwir"
          ]
        },
        {
          "id": "prep-base-nasgor",
          "name": "Base Nasgor",
          "type": "quantity",
          "uom": "Box Kecil",
          "note": "",
          "aliases": [
            "Base Nasgor",
            "Base Nasi Goreng"
          ]
        },
        {
          "id": "prep-base-carbonara",
          "name": "Base Carbonara",
          "type": "quantity",
          "uom": "Box Kecil",
          "note": "",
          "aliases": [
            "Base Carbonara"
          ]
        },
        {
          "id": "prep-ayam-sous-vide",
          "name": "Ayam Sous Vide",
          "type": "quantity",
          "uom": "Vacuum Pack",
          "note": "",
          "aliases": [
            "Ayam Sous Vide",
            "Prep Ayam Sous Vide"
          ]
        }
      ]
    },
    {
      "id": "inventory",
      "name": "Inventory stock",
      "note": "Hitung dan isi sesuai satuan.",
      "fields": [
        {
          "id": "beef-shortplate",
          "name": "Beef Shortplate",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Beef Shortplate"
          ]
        },
        {
          "id": "dada-ayam-fillet",
          "name": "Dada Ayam Fillet",
          "type": "quantity",
          "uom": "Pack",
          "note": "Untuk Sous Vide",
          "aliases": [
            "Dada Ayam Fillet"
          ]
        },
        {
          "id": "paha-ayam-fillet",
          "name": "Paha Ayam Fillet",
          "type": "quantity",
          "uom": "Pack",
          "note": "Untuk Ayam Suwir",
          "aliases": [
            "Paha Ayam Fillet"
          ]
        },
        {
          "id": "sosis",
          "name": "Sosis",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Sosis"
          ]
        },
        {
          "id": "nugget",
          "name": "Nugget",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Nugget"
          ]
        },
        {
          "id": "kentang",
          "name": "Kentang",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Kentang"
          ]
        },
        {
          "id": "kornet",
          "name": "Kornet",
          "type": "quantity",
          "uom": "Kaleng",
          "note": "",
          "aliases": [
            "Kornet"
          ]
        },
        {
          "id": "roti-kadet",
          "name": "Roti Kadet",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Roti Kadet"
          ]
        },
        {
          "id": "beras",
          "name": "Beras",
          "type": "quantity",
          "uom": "Karung",
          "note": "",
          "aliases": [
            "Beras"
          ]
        },
        {
          "id": "telur",
          "name": "Telur",
          "type": "quantity",
          "uom": "Tray",
          "note": "",
          "aliases": [
            "Telur"
          ]
        },
        {
          "id": "minyak-goreng",
          "name": "Minyak Goreng",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Minyak Goreng"
          ]
        },
        {
          "id": "kaldu-jamur",
          "name": "Kaldu Jamur",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Kaldu Jamur"
          ]
        },
        {
          "id": "lada-hitam",
          "name": "Lada Hitam",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Lada Hitam"
          ]
        },
        {
          "id": "bawang-goreng",
          "name": "Bawang Goreng",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Bawang Goreng"
          ]
        },
        {
          "id": "saus-tiram",
          "name": "Saus Tiram",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Saus Tiram"
          ]
        },
        {
          "id": "saus-teriyaki",
          "name": "Saus Teriyaki",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Saus Teriyaki"
          ]
        },
        {
          "id": "kecap-manis",
          "name": "Kecap Manis",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Kecap Manis",
            "Kecap"
          ]
        },
        {
          "id": "saus-sambal",
          "name": "Saus Sambal",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Saus Sambal"
          ]
        },
        {
          "id": "susu",
          "name": "Susu",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Susu",
            "Susu Full Cream"
          ]
        },
        {
          "id": "stevia",
          "name": "Stevia",
          "type": "quantity",
          "uom": "Botol",
          "note": "",
          "aliases": [
            "Stevia"
          ]
        },
        {
          "id": "mi-telur",
          "name": "Mi Telur",
          "type": "quantity",
          "uom": "Pack",
          "note": "",
          "aliases": [
            "Mi Telur",
            "Mie Telur"
          ]
        },
        {
          "id": "chatramue",
          "name": "Chatramue",
          "type": "quantity",
          "uom": "Pack",
          "note": "Thai Tea, untuk Tesu",
          "aliases": [
            "Chatramue",
            "Chatramue Thai Tea"
          ]
        }
      ]
    },
    {
      "id": "restock",
      "name": "Perlu restock?",
      "note": "Untuk masing-masing barang, perkiraan apakah stocknya cukup sampai H+1 untuk mempertimbangkan pengiriman. Jika akan habis di hari tersebut atau besok, isi \"Ya\"",
      "fields": [
        {
          "id": "bawang-merah",
          "name": "Bawang Merah",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Bawang Merah"
          ]
        },
        {
          "id": "bawang-putih",
          "name": "Bawang Putih",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Bawang Putih"
          ]
        },
        {
          "id": "tomat",
          "name": "Tomat",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Tomat"
          ]
        },
        {
          "id": "cabe-besar",
          "name": "Cabe Besar",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Cabe Besar"
          ]
        },
        {
          "id": "cabe-rawit",
          "name": "Cabe Rawit",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Cabe Rawit",
            "Cabe Rawit Merah"
          ]
        },
        {
          "id": "bayam",
          "name": "Bayam",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Bayam"
          ]
        },
        {
          "id": "daun-bawang",
          "name": "Daun Bawang",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Daun Bawang"
          ]
        },
        {
          "id": "garam",
          "name": "Garam",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Garam"
          ]
        },
        {
          "id": "gula",
          "name": "Gula",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Gula"
          ]
        },
        {
          "id": "jinten",
          "name": "Jinten",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Jinten"
          ]
        },
        {
          "id": "kencur",
          "name": "Kencur",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Kencur"
          ]
        },
        {
          "id": "kemiri",
          "name": "Kemiri",
          "type": "boolean",
          "uom": null,
          "note": "",
          "aliases": [
            "Kemiri"
          ]
        }
      ]
    }
  ]
}$stock_seed$::jsonb;
    insert into public.stock_opname_forms(id,name,active) values(v_id,'Daily stock opname',true);
    insert into public.stock_opname_form_sections(form_id,id,name,note,position)
      select v_id,s->>'id',s->>'name',s->>'note',(n-1)::integer from jsonb_array_elements(v_input->'sections') with ordinality as x(s,n);
    insert into public.stock_opname_form_fields(form_id,section_id,id,name,answer_type,uom,note,required,item_id,base_id,position)
      select v_id,s->>'id',q->>'id',q->>'name',q->>'type',q->>'uom',q->>'note',true,
        case when s->>'id'<>'prep' then (select min(i.id) from public.items i where lower(btrim(i.name)) in (select lower(btrim(a)) from jsonb_array_elements_text(q->'aliases') a) having count(*)=1) end,
        case when s->>'id'='prep' then (select min(b.id) from public.bases b where lower(btrim(b.name)) in (select lower(btrim(a)) from jsonb_array_elements_text(q->'aliases') a) having count(*)=1) end,
        (n-1)::integer
      from jsonb_array_elements(v_input->'sections') s cross join lateral jsonb_array_elements(s->'fields') with ordinality as x(q,n);
    update public.stock_opname_forms set cogs_definition=public.stock_opname_form_snapshot(v_id) where id=v_id;
  end if;
end;
$$;

alter table public.stock_opnames add column if not exists form_id uuid references public.stock_opname_forms(id) on delete restrict;
alter table public.stock_opnames add column if not exists form_snapshot jsonb;
alter table public.stock_opnames add column if not exists form_answers jsonb;
alter table public.stock_opnames add column if not exists cogs_eligible boolean not null default true;
create index if not exists stock_opnames_form_recent on public.stock_opnames(form_id,submitted_at desc);
alter table public.stock_opname_lines add column if not exists answer_type text;
alter table public.stock_opname_lines add column if not exists section_name text;
alter table public.stock_opname_lines add column if not exists position integer;
-- Replace only the old fixed-field CHECKs, retaining PKs and catalogue/store FKs.
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid='public.stock_opname_lines'::regclass and contype='c' loop
    execute format('alter table public.stock_opname_lines drop constraint %I',c.conname);
  end loop;
end $$;
alter table public.stock_opname_lines add constraint stock_opname_answer_valid check(
  length(btrim(name)) between 1 and 200 and length(btrim(field_key)) between 1 and 100
  and (quantity is null or (quantity>=0 and quantity<=1000000000000))
  and (item_id is null or base_id is null)
  and ((coalesce(answer_type,case when section='restock' then 'boolean' else 'quantity' end)='quantity' and needs_restock is null and uom is not null and length(btrim(uom)) between 1 and 40)
    or (coalesce(answer_type,case when section='restock' then 'boolean' else 'quantity' end)='boolean' and quantity is null and uom is null))
);
update public.stock_opnames set form_id='00000000-0000-4000-8000-000000000040',
  form_snapshot=(select cogs_definition from public.stock_opname_forms where id='00000000-0000-4000-8000-000000000040') where form_id is null;

create or replace function public.validate_stock_opname(p_id uuid)
returns void language plpgsql set search_path=public as $$
declare v_header public.stock_opnames%rowtype; v_section jsonb; v_field jsonb; v_line public.stock_opname_lines%rowtype; v_expected integer:=0;
begin
  select * into v_header from public.stock_opnames where id=p_id;
  if not found then return; end if;
  if v_header.form_snapshot is null or v_header.form_answers is null then
    if (select count(*) from public.stock_opname_lines where stock_opname_id=p_id)<>40
      or exists(select 1 from public.stock_opname_lines where stock_opname_id=p_id and (public.stock_opname_field_section(field_key) is null or section<>public.stock_opname_field_section(field_key))) then
      raise exception 'Legacy stock opname requires the original 40 fields' using errcode='23514';
    end if;
    return;
  end if;
  for v_section in select value from jsonb_array_elements(v_header.form_snapshot->'sections') loop
    for v_field in select value from jsonb_array_elements(v_section->'fields') loop
      v_expected:=v_expected+1;
      select * into v_line from public.stock_opname_lines where stock_opname_id=p_id and field_key=v_field->>'id';
      if not found or v_line.section<>v_section->>'id' or v_line.name<>v_field->>'name' or v_line.uom is distinct from v_field->>'uom'
        or v_line.answer_type<>v_field->>'type' or v_line.item_id is distinct from v_field->>'itemId' or v_line.base_id is distinct from v_field->>'baseId'
        or ((v_field->>'required')::boolean and v_line.quantity is null and v_line.needs_restock is null) then
        raise exception 'Answers must match the form snapshot' using errcode='23514';
      end if;
    end loop;
  end loop;
  if v_expected<>(select count(*) from public.stock_opname_lines where stock_opname_id=p_id) then raise exception 'Unexpected or missing questions' using errcode='23514'; end if;
end;
$$;

create or replace function public.submit_stock_opname_form(p_id uuid,p_form uuid,p_revision integer,p_store uuid,p_counter text,p_submitter text,p_answers jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare v_form public.stock_opname_forms%rowtype; v_previous public.stock_opnames%rowtype; v_snapshot jsonb; v_section jsonb; v_field jsonb; v_answer jsonb; v_zone text; v_time timestamptz; v_position integer:=0; v_answered integer:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended('stock-opname:'||p_id::text,0));
  select * into v_previous from public.stock_opnames where id=p_id;
  if found then
    if v_previous.form_id=p_form and (v_previous.form_snapshot->>'revision')::integer=p_revision and v_previous.store_id=p_store and v_previous.counted_by=p_counter and v_previous.submitted_by=p_submitter and v_previous.form_answers=p_answers then
      return jsonb_build_object('id',p_id,'replayed',true);
    end if;
    raise exception 'Submission ID already used with different answers' using errcode='23505';
  end if;
  select * into v_form from public.stock_opname_forms where id=p_form and deleted_at is null for share;
  if not found then raise exception 'Form not found' using errcode='P0002'; end if;
  if not v_form.active then raise exception 'Formulir sudah tidak aktif. Pilih formulir aktif lainnya.' using errcode='40001'; end if;
  if p_revision is distinct from v_form.revision then raise exception 'Form changed; reload before submitting' using errcode='40001'; end if;
  select time_zone into v_zone from public.stores where id=p_store and active for share;
  if v_zone is null then raise exception 'Pilih toko yang aktif' using errcode='23514'; end if;
  if jsonb_typeof(p_answers) is distinct from 'object' then raise exception 'Jawaban diperlukan' using errcode='23514'; end if;
  if exists(select 1 from jsonb_object_keys(p_answers) k where not exists(select 1 from public.stock_opname_form_fields where form_id=p_form and id=k)) then raise exception 'Pertanyaan tidak ada pada formulir' using errcode='23514'; end if;
  v_snapshot:=public.stock_opname_form_snapshot(p_form); v_time:=clock_timestamp();
  insert into public.stock_opnames(id,store_id,count_date,counted_by,submitted_by,submitted_at,counted_at,form_id,form_snapshot,form_answers,cogs_eligible)
    values(p_id,p_store,(v_time at time zone v_zone)::date,p_counter,p_submitter,v_time,v_time,p_form,v_snapshot,p_answers,
      v_form.cogs_definition is not null and v_form.cogs_definition->'sections'=v_snapshot->'sections');
  for v_section in select value from jsonb_array_elements(v_snapshot->'sections') loop
    for v_field in select value from jsonb_array_elements(v_section->'fields') loop
      v_answer:=p_answers->(v_field->>'id');
      if v_answer is null or v_answer='null'::jsonb then
        if (v_field->>'required')::boolean then raise exception 'Isi %',v_field->>'name' using errcode='23514'; end if;
      else
        v_answered:=v_answered+1;
        if (v_field->>'type'='quantity' and (jsonb_typeof(v_answer)<>'number')) or (v_field->>'type'='boolean' and jsonb_typeof(v_answer)<>'boolean') then raise exception 'Jenis jawaban tidak sesuai: %',v_field->>'name' using errcode='23514'; end if;
      end if;
      insert into public.stock_opname_lines(stock_opname_id,field_key,section,section_name,name,uom,note,answer_type,quantity,needs_restock,item_id,base_id,position)
        values(p_id,v_field->>'id',v_section->>'id',v_section->>'name',v_field->>'name',v_field->>'uom',v_field->>'note',v_field->>'type',
          case when v_field->>'type'='quantity' then (v_answer#>>'{}')::numeric end,
          case when v_field->>'type'='boolean' then (v_answer#>>'{}')::boolean end,v_field->>'itemId',v_field->>'baseId',v_position);
      v_position:=v_position+1;
    end loop;
  end loop;
  if v_position=0 or v_answered=0 then raise exception 'Isi setidaknya satu jawaban' using errcode='23514'; end if;
  perform public.validate_stock_opname(p_id);
  return jsonb_build_object('id',p_id,'replayed',false);
end;
$$;

alter table public.stock_opname_forms enable row level security;
alter table public.stock_opname_form_sections enable row level security;
alter table public.stock_opname_form_fields enable row level security;
revoke all on public.stock_opname_forms,public.stock_opname_form_sections,public.stock_opname_form_fields from public,anon,authenticated;
grant all on public.stock_opname_forms,public.stock_opname_form_sections,public.stock_opname_form_fields to service_role;
revoke all on function public.stock_opname_form_snapshot(uuid),public.save_stock_opname_form(uuid,integer,jsonb),public.delete_stock_opname_form(uuid,integer),public.submit_stock_opname_form(uuid,uuid,integer,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.stock_opname_form_snapshot(uuid),public.save_stock_opname_form(uuid,integer,jsonb),public.delete_stock_opname_form(uuid,integer),public.submit_stock_opname_form(uuid,uuid,integer,uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
