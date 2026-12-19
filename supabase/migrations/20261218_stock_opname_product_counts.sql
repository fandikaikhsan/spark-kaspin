begin;

alter table public.stock_opname_form_fields
  add column if not exists product_id text references public.catalog_products(id) on delete restrict;
alter table public.stock_opname_lines
  add column if not exists product_id text references public.catalog_products(id) on delete restrict;

alter table public.stock_opname_form_fields drop constraint if exists stock_form_single_count_reference;
alter table public.stock_opname_form_fields add constraint stock_form_single_count_reference
  check(num_nonnulls(item_id,base_id,product_id)<=1 and (product_id is null or answer_type='quantity'));
alter table public.stock_opname_lines drop constraint if exists stock_line_single_count_reference;
alter table public.stock_opname_lines add constraint stock_line_single_count_reference
  check(num_nonnulls(item_id,base_id,product_id)<=1 and (product_id is null or answer_type is not distinct from 'quantity'));
create index if not exists stock_form_product_reference on public.stock_opname_form_fields(product_id) where product_id is not null;
create index if not exists stock_line_product_reference on public.stock_opname_lines(product_id) where product_id is not null;

-- Preserve the exact legacy snapshot shape for questions without a Product link.
create or replace function public.stock_opname_form_snapshot(p_form uuid)
returns jsonb language sql stable set search_path=public as $$
  select jsonb_build_object('id',f.id,'name',f.name,'revision',f.revision,'sections',coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'note',s.note,'fields',coalesce((
      select jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'type',q.answer_type,'uom',q.uom,'note',q.note,'required',q.required,'itemId',q.item_id,'baseId',q.base_id)
        || case when q.product_id is null then '{}'::jsonb else jsonb_build_object('productId',q.product_id) end order by q.position)
        from public.stock_opname_form_fields q where q.form_id=s.form_id and q.section_id=s.id
    ),'[]'::jsonb)) order by s.position) from public.stock_opname_form_sections s where s.form_id=f.id
  ),'[]'::jsonb)) from public.stock_opname_forms f where f.id=p_form;
$$;

create or replace function public.save_stock_opname_form(p_id uuid,p_revision integer,p_input jsonb)
returns uuid language plpgsql set search_path=public as $$
declare v_id uuid:=coalesce(p_id,gen_random_uuid()); v_section jsonb; v_field jsonb; v_sections integer:=0; v_fields integer:=0; v_position integer; v_current public.stock_opname_forms%rowtype; v_active boolean;
  v_previous_products jsonb:='[]'; v_product text; v_unit uuid; v_main_unit uuid; v_available boolean; v_same_product boolean; v_same_unit boolean;
begin
  if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'name') is distinct from 'string'
    or length(btrim(p_input->>'name')) not between 1 and 100 or jsonb_typeof(p_input->'active') is distinct from 'boolean'
    or jsonb_typeof(p_input->'sections') is distinct from 'array' then raise exception 'Invalid form details' using errcode='23514'; end if;
  if jsonb_array_length(p_input->'sections') not between 1 and 20 then raise exception 'Use 1 to 20 sections' using errcode='23514'; end if;
  v_active:=(p_input->>'active')::boolean;
  lock table public.catalog_products in row exclusive mode;
  if p_id is null then
    if v_active then raise exception 'Create an inactive form first' using errcode='23514'; end if;
    insert into public.stock_opname_forms(id,name,active) values(v_id,btrim(p_input->>'name'),false);
  else
    select * into v_current from public.stock_opname_forms where id=p_id and deleted_at is null for update;
    if not found then raise exception 'Form not found' using errcode='P0002'; end if;
    if p_revision is distinct from v_current.revision then raise exception 'Form changed; reload before saving' using errcode='40001'; end if;
    update public.stock_opname_forms set name=btrim(p_input->>'name'),active=v_active,revision=revision+1,updated_at=clock_timestamp() where id=p_id;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'productId',product_id,'uom',uom)),'[]'::jsonb)
      into v_previous_products from public.stock_opname_form_fields where form_id=p_id and product_id is not null;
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
      v_product:=nullif(v_field->>'productId','');
      if v_product is not null then
        if v_field->>'type' is distinct from 'quantity' then
          raise exception 'Choose Quantity for a Product count.' using errcode='23514';
        end if;
        v_same_product:=v_previous_products @> jsonb_build_array(jsonb_build_object('id',v_field->>'id','productId',v_product));
        v_same_unit:=v_previous_products @> jsonb_build_array(jsonb_build_object('id',v_field->>'id','productId',v_product,'uom',btrim(v_field->>'uom')));
        select p.is_active and p.track_stock,p.main_unit_id into v_available,v_main_unit
          from public.catalog_products p where p.id=v_product for no key update;
        if not found or (not v_available and not v_same_product) then
          raise exception 'Choose an active Product with Track Physical Stock enabled.' using errcode='23514';
        end if;
        select u.id into v_unit from public.catalog_product_units u
          where u.product_id=v_product and u.name=btrim(v_field->>'uom') and (u.is_active or v_same_unit) for update;
        if not found then raise exception 'Choose a counting unit defined for the Product.' using errcode='23514'; end if;
        update public.catalog_products set used_at=clock_timestamp() where id=v_product and used_at is null;
        update public.catalog_product_units set used_at=clock_timestamp() where id in (v_unit,v_main_unit) and used_at is null;
      end if;
      insert into public.stock_opname_form_fields(form_id,section_id,id,name,answer_type,uom,note,required,item_id,base_id,product_id,position)
        values(v_id,v_section->>'id',v_field->>'id',btrim(v_field->>'name'),v_field->>'type',case when v_field->>'type'='boolean' then null else btrim(v_field->>'uom') end,
          coalesce(v_field->>'note',''),(v_field->>'required')::boolean,nullif(v_field->>'itemId',''),nullif(v_field->>'baseId',''),v_product,v_position);
      v_position:=v_position+1; v_fields:=v_fields+1;
    end loop;
  end loop;
  if v_fields>200 then raise exception 'At most 200 questions per form' using errcode='23514'; end if;
  return v_id;
end;
$$;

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
        or v_line.product_id is distinct from v_field->>'productId'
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
      insert into public.stock_opname_lines(stock_opname_id,field_key,section,section_name,name,uom,note,answer_type,quantity,needs_restock,item_id,base_id,product_id,position)
        values(p_id,v_field->>'id',v_section->>'id',v_section->>'name',v_field->>'name',v_field->>'uom',v_field->>'note',v_field->>'type',
          case when v_field->>'type'='quantity' then (v_answer#>>'{}')::numeric end,
          case when v_field->>'type'='boolean' then (v_answer#>>'{}')::boolean end,v_field->>'itemId',v_field->>'baseId',v_field->>'productId',v_position);
      v_position:=v_position+1;
    end loop;
  end loop;
  if v_position=0 or v_answered=0 then raise exception 'Isi setidaknya satu jawaban' using errcode='23514'; end if;
  perform public.validate_stock_opname(p_id);
  return jsonb_build_object('id',p_id,'replayed',false);
end;
$$;

revoke all on function public.stock_opname_form_snapshot(uuid), public.save_stock_opname_form(uuid,integer,jsonb),
  public.validate_stock_opname(uuid), public.submit_stock_opname_form(uuid,uuid,integer,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.stock_opname_form_snapshot(uuid), public.save_stock_opname_form(uuid,integer,jsonb),
  public.validate_stock_opname(uuid), public.submit_stock_opname_form(uuid,uuid,integer,uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
