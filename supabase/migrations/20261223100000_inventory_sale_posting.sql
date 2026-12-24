begin;

create index if not exists product_recipe_history_at_sale on public.product_recipe_history(product_id,saved_at desc,version desc);

create table if not exists public.inventory_sale_postings (
  store_id uuid not null references public.stores(id) on delete restrict,
  transaction_code text not null,
  receipt_signature jsonb not null,
  issues text[] not null default '{}',
  posted_at timestamptz,
  primary key (store_id, transaction_code)
);
create table if not exists public.inventory_sale_posting_revisions (
  id bigint generated always as identity primary key,
  store_id uuid not null,
  transaction_code text not null,
  replaced_at timestamptz not null default clock_timestamp(),
  previous_movements jsonb not null
);
alter table public.inventory_sale_postings enable row level security;
alter table public.inventory_sale_posting_revisions enable row level security;
revoke all on public.inventory_sale_postings, public.inventory_sale_posting_revisions from public,anon,authenticated,service_role;
grant select on public.inventory_sale_postings, public.inventory_sale_posting_revisions to service_role;

-- Use the same recipe expansion for current adjustments and timestamped sales.
create or replace function public.inventory_recipe_materials(p_product text,p_quantity numeric,p_at timestamptz,p_path text[])
returns table(item_id text,quantity numeric) language plpgsql stable set search_path=public as $$
declare recipe jsonb; ingredient jsonb; output_quantity numeric; required_quantity numeric;
begin
  if p_product=any(p_path) or cardinality(p_path)>=64 then
    raise exception 'Product % has a circular or excessively nested recipe.',p_product using errcode='23514';
  end if;
  if p_at is null then
    recipe:=public.product_recipe_snapshot(p_product);
  else
    select h.recipe into recipe from public.product_recipe_history h
      where h.product_id=p_product and h.saved_at<=p_at order by h.saved_at desc,h.version desc limit 1;
    if recipe is null then
      raise exception 'Product % has no recipe version at the sale time.',p_product using errcode='23514';
    end if;
  end if;
  output_quantity:=(recipe->>'yieldQty')::numeric*(recipe->>'yieldFactor')::numeric;
  if coalesce(output_quantity,0)<=0 or coalesce(jsonb_array_length(recipe->'ingredients'),0)=0 then
    raise exception 'Product % has no usable recipe or yield.',p_product using errcode='23514';
  end if;
  for ingredient in select value from jsonb_array_elements(recipe->'ingredients') loop
    required_quantity:=(ingredient->>'quantity')::numeric*(ingredient->>'factor')::numeric*p_quantity/output_quantity;
    if coalesce(required_quantity,0)<=0 or nullif(ingredient->>'referenceId','') is null then
      raise exception 'Product % has an invalid ingredient or unit.',p_product using errcode='23514';
    end if;
    if ingredient->>'kind'='item' then
      return query select ingredient->>'referenceId',required_quantity;
    else
      return query select m.item_id,m.quantity from public.inventory_recipe_materials(
        ingredient->>'referenceId',required_quantity,p_at,array_append(p_path,p_product)) m;
    end if;
  end loop;
end $$;

create or replace function public.inventory_loss_ingredients(p_product text,p_quantity numeric,p_path text[] default '{}'::text[])
returns table(item_id text,quantity numeric) language sql stable set search_path=public as $$
  select * from public.inventory_recipe_materials(p_product,p_quantity,null,p_path);
$$;

create or replace function public.inventory_sale_plan(p_store uuid,p_code text)
returns jsonb language plpgsql stable set search_path=public as $$
declare ticket_time timestamptz; line record; mapping record; component record; deduction numeric;
  totals jsonb:='{}'; movements jsonb; issues text[]:='{}';
begin
  select occurred_at into ticket_time from public.pos_transactions where store_id=p_store and transaction_code=p_code;
  for line in select item_code,item_name,quantity,returned_quantity from public.pos_transaction_items
    where store_id=p_store and transaction_code=p_code order by line_number
  loop
    if line.returned_quantity<>0 or line.quantity<0 then
      issues:=array_append(issues,'Return needs inventory review: '||line.item_name||'.');
      continue;
    end if;
    if line.quantity=0 then continue; end if;
    select m.item_id,m.product_id,m.quantity,coalesce(iu.conversion,pu.conversion) as factor into mapping
      from public.menu_offerings o join public.menu_entries m on m.id=o.menu_id
      left join public.units iu on iu.id=m.item_unit_id and iu.item_id=m.item_id
      left join public.catalog_product_units pu on pu.id=m.product_unit_id and pu.product_id=m.product_id
      where o.store_id=p_store and o.channel='in_store' and o.external_code=line.item_code;
    if not found then
      issues:=array_append(issues,format('Unmapped POS item: %s (%s).',line.item_name,line.item_code));
      continue;
    end if;
    if coalesce(mapping.factor,0)<=0 then
      issues:=array_append(issues,line.item_name||': Menu unit conversion is missing.');
      continue;
    end if;
    deduction:=line.quantity*mapping.quantity*mapping.factor;
    begin
      if mapping.item_id is not null then
        totals:=jsonb_set(totals,array[mapping.item_id],to_jsonb(coalesce((totals->>mapping.item_id)::numeric,0)+deduction));
      else
        for component in select * from public.inventory_recipe_materials(mapping.product_id,deduction,ticket_time,'{}') loop
          totals:=jsonb_set(totals,array[component.item_id],to_jsonb(coalesce((totals->>component.item_id)::numeric,0)+component.quantity));
        end loop;
      end if;
    exception when check_violation then
      issues:=array_append(issues,line.item_name||': '||sqlerrm);
    end;
  end loop;
  if not exists(select 1 from public.pos_transaction_items where store_id=p_store and transaction_code=p_code) then
    issues:=array_append(issues,'Waiting for POS ticket lines.');
  end if;
  if exists(select 1 from jsonb_object_keys(totals) t(id) left join public.items i on i.id=t.id where i.id is null) then
    issues:=array_append(issues,'A raw Item referenced by this receipt is missing.');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('key',i.id,'name',i.name,'quantity',-t.quantity::numeric,'unit',i.base_uom)
    order by i.name,i.id),'[]') into movements from jsonb_each_text(totals) t(id,quantity) join public.items i on i.id=t.id;
  return jsonb_build_object('issues',array(select distinct issue from unnest(issues) issue order by issue),'movements',movements);
end $$;

create or replace function public.post_inventory_sales(p_store uuid,p_codes text[])
returns integer language plpgsql security definer set search_path=public as $$
declare ticket record; previous public.inventory_sale_postings%rowtype; signature jsonb; plan jsonb;
  issues text[]; n integer:=0;
begin
  for ticket in select t.transaction_code,t.occurred_at from public.pos_transactions t
    where t.store_id=p_store and t.transaction_code=any(p_codes) order by t.transaction_code for update
  loop
    select jsonb_build_array(ticket.occurred_at,coalesce(jsonb_agg(jsonb_build_array(i.line_number,i.item_code,i.quantity,i.returned_quantity)
      order by i.line_number),'[]')) into signature from public.pos_transaction_items i
      where i.store_id=p_store and i.transaction_code=ticket.transaction_code;
    select * into previous from public.inventory_sale_postings where store_id=p_store and transaction_code=ticket.transaction_code;
    if previous.posted_at is not null and previous.receipt_signature=signature then
      if cardinality(previous.issues)>0 then
        update public.inventory_sale_postings set issues='{}' where store_id=p_store and transaction_code=ticket.transaction_code;
      end if;
      continue;
    end if;

    plan:=public.inventory_sale_plan(p_store,ticket.transaction_code);
    issues:=array(select jsonb_array_elements_text(plan->'issues'));
    if cardinality(issues)>0 then
      insert into public.inventory_sale_postings(store_id,transaction_code,receipt_signature,issues)
        values(p_store,ticket.transaction_code,signature,issues)
        on conflict(store_id,transaction_code) do update set issues=excluded.issues;
      continue;
    end if;

    if previous.posted_at is not null then
      insert into public.inventory_sale_posting_revisions(store_id,transaction_code,previous_movements)
        select p_store,ticket.transaction_code,coalesce(jsonb_agg(to_jsonb(m) order by m.item_id),'[]')
        from public.inventory_movements m where m.store_id=p_store and m.kind='sale' and m.source_id=ticket.transaction_code;
      delete from public.inventory_movements where store_id=p_store and kind='sale' and source_id=ticket.transaction_code;
    end if;
    insert into public.inventory_movements(store_id,kind,source_id,item_id,item_name,main_unit,quantity_delta,effective_at)
      select p_store,'sale',ticket.transaction_code,line.key,line.name,line.unit,line.quantity,ticket.occurred_at
      from jsonb_to_recordset(plan->'movements') line(key text,name text,quantity numeric,unit text);
    insert into public.inventory_sale_postings(store_id,transaction_code,receipt_signature,issues,posted_at)
      values(p_store,ticket.transaction_code,signature,'{}',clock_timestamp()) on conflict(store_id,transaction_code) do update
      set receipt_signature=excluded.receipt_signature,issues=excluded.issues,posted_at=excluded.posted_at;
    n:=n+1;
  end loop;
  return n;
end $$;

-- Import the full receipt and its deductions in the same database transaction.
create or replace function public.import_palu_kasirpintar_inventory_sales(p_store uuid,p_transactions jsonb,p_items jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare result jsonb; codes text[];
begin
  result:=public.import_palu_kasirpintar_sales(p_store,p_transactions,p_items);
  codes:=array(select value->>'transaction_code' from jsonb_array_elements(p_transactions));
  perform public.post_inventory_sales(p_store,codes);
  return result||jsonb_build_object('pendingDeductions',(
    select count(*) from public.inventory_sale_postings where store_id=p_store and transaction_code=any(codes) and cardinality(issues)>0
  ));
end $$;

create or replace function public.sync_inventory_pos_receipts(p_store uuid,p_transactions jsonb,p_items jsonb)
returns void language plpgsql set search_path=public as $$
declare codes text[];
begin
  codes:=array(select value->>'transaction_code' from jsonb_array_elements(p_transactions));
  insert into public.pos_transactions(store_id,transaction_code,receipt_number,business_date,business_hour,occurred_at,subtotal,grand_total,discount_amount,discount_name,tax_amount,payment_type,synced_at)
    select p_store,t.transaction_code,t.receipt_number,t.business_date,t.business_hour,t.occurred_at,t.subtotal,t.grand_total,t.discount_amount,t.discount_name,t.tax_amount,t.payment_type,statement_timestamp()
    from jsonb_populate_recordset(null::public.pos_transactions,p_transactions) t order by t.transaction_code
    on conflict(store_id,transaction_code) do update set receipt_number=excluded.receipt_number,business_date=excluded.business_date,business_hour=excluded.business_hour,
      occurred_at=excluded.occurred_at,subtotal=excluded.subtotal,grand_total=excluded.grand_total,discount_amount=excluded.discount_amount,
      discount_name=excluded.discount_name,tax_amount=excluded.tax_amount,payment_type=excluded.payment_type,synced_at=excluded.synced_at;
  delete from public.pos_transaction_items where store_id=p_store and transaction_code=any(codes);
  insert into public.pos_transaction_items(store_id,transaction_code,line_number,item_code,item_name,category,quantity,returned_quantity,gross_sales)
    select p_store,i.transaction_code,i.line_number,i.item_code,i.item_name,i.category,i.quantity,i.returned_quantity,i.gross_sales
    from jsonb_populate_recordset(null::public.pos_transaction_items,p_items) i where i.transaction_code=any(codes);
  perform public.post_inventory_sales(p_store,codes);
end $$;

create or replace view public.inventory_operations with (security_invoker=true) as
select e.*,s.name as store_name,s.location_code,s.time_zone,
  e.prefix || '-' || coalesce(s.location_code,s.id::text) || '-' || e.number as reference,
  (e.effective_at at time zone s.time_zone)::date as local_date,
  concat_ws(' ',e.prefix || '-' || coalesce(s.location_code,s.id::text) || '-' || e.number,
    e.source_id,e.source_reference,e.actor,s.name,s.location_code) as search_text
from (
  select r.store_id,'receiving'::text as kind,'R'::text as prefix,r.id::text as source_id,
    lpad(r.reference_number::text,greatest(6,length(r.reference_number::text)),'0') as number,
    'RCV-' || lpad(r.reference_number::text,greatest(6,length(r.reference_number::text)),'0') as source_reference,
    r.received_at as effective_at,r.received_at as recorded_at,r.received_by as actor,'recorded'::text as status
  from public.receivings r
  union all
  select so.store_id,'stock_opname','SO',so.id::text,
    lpad(so.reference_number::text,greatest(6,length(so.reference_number::text)),'0'),
    coalesce(so.form_snapshot->>'name','Stock opname'),coalesce(so.counted_at,so.submitted_at),so.submitted_at,so.counted_by,'count'
  from public.stock_opnames so
  union all
  select t.store_id,'sale','S',t.transaction_code,t.transaction_code,
    coalesce('#' || t.receipt_number::text,t.transaction_code),t.occurred_at,t.synced_at,'Kasirpintar',
    case when cardinality(p.issues)>0 then 'pending' when p.posted_at is not null then 'posted' else 'preview' end
  from public.pos_transactions t left join public.inventory_sale_postings p on p.store_id=t.store_id and p.transaction_code=t.transaction_code
  union all
  select a.store_id,'adjustment','A',a.id::text,
    lpad(a.reference_number::text,greatest(6,length(a.reference_number::text)),'0'),
    case a.reason when 'return_to_stock' then 'Return to Stock'
      when 'documented_addition' then 'Other Documented Addition' when 'expired' then 'Expired Stock'
      else initcap(a.reason) end,a.effective_at,a.recorded_at,a.recorded_by,'posted'
  from public.inventory_adjustments a where a.posted_at is not null
) e join public.stores s on s.id=e.store_id;

revoke all on function public.inventory_recipe_materials(text,numeric,timestamptz,text[]),public.inventory_sale_plan(uuid,text),
  public.post_inventory_sales(uuid,text[]),public.import_palu_kasirpintar_inventory_sales(uuid,jsonb,jsonb),
  public.sync_inventory_pos_receipts(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.inventory_recipe_materials(text,numeric,timestamptz,text[]),public.inventory_sale_plan(uuid,text),
  public.post_inventory_sales(uuid,text[]),public.import_palu_kasirpintar_inventory_sales(uuid,jsonb,jsonb),
  public.sync_inventory_pos_receipts(uuid,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
