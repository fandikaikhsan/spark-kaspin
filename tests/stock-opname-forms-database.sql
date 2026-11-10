-- Local integration checks. All forms, edits and submissions are rolled back.
begin;
do $$
declare v_store uuid; v_form uuid; v_second uuid; v_count uuid:=gen_random_uuid(); v_input jsonb; v_result jsonb; v_revision integer; v_old_snapshot jsonb;
begin
  select id into v_store from public.stores where active order by is_default desc,id limit 1;
  if v_store is null then raise exception 'An active local store is required'; end if;
  v_input:=jsonb_build_object('name','QA stock form '||gen_random_uuid()::text,'active',false,'sections',jsonb_build_array(jsonb_build_object(
    'id','beef','name','Beef stock','note','Check beef','fields',jsonb_build_array(
      jsonb_build_object('id','quantity','name','Raw beef','type','quantity','uom','g','note','','required',true,'itemId',null,'baseId',null),
      jsonb_build_object('id','restock','name','Need more?','type','boolean','uom',null,'note','','required',false,'itemId',null,'baseId',null),
      jsonb_build_object('id','optional','name','Optional quantity','type','quantity','uom','g','note','','required',false,'itemId',null,'baseId',null)
    ))));
  v_form:=public.save_stock_opname_form(null,null,v_input);
  v_second:=public.save_stock_opname_form(null,null,jsonb_set(v_input,'{name}',to_jsonb('QA second form '||gen_random_uuid()::text)));
  if (select active from public.stock_opname_forms where id=v_form) then raise exception 'New forms must start inactive'; end if;
  v_input:=jsonb_set(v_input,'{active}','true');
  perform public.save_stock_opname_form(v_form,1,v_input);
  perform public.save_stock_opname_form(v_second,1,jsonb_set(v_input,'{name}',to_jsonb('QA second active '||gen_random_uuid()::text)));
  if (select count(*) from public.stock_opname_forms where id in(v_form,v_second) and active)<>2 then raise exception 'Multiple active forms are required'; end if;
  v_revision:=2;

  begin
    perform public.save_stock_opname_form(v_form,1,v_input);
    raise exception 'Stale editor was accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,1,v_store,'Andi Salsa','qa','{"quantity":0}'::jsonb);
    raise exception 'Stale employee form was accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,2,v_store,'Andi Salsa','qa','{"restock":false}'::jsonb);
    raise exception 'Required answer was skipped';
  exception when check_violation then null; end;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,2,v_store,'Andi Salsa','qa','{"quantity":"5"}'::jsonb);
    raise exception 'Numeric string was accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,2,v_store,'Andi Salsa','qa','{"quantity":0,"restock":0}'::jsonb);
    raise exception 'Numeric boolean was accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,2,v_store,'Andi Salsa','qa','{"quantity":1000000000001}'::jsonb);
    raise exception 'Oversized quantity was accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,2,v_store,'Andi Salsa','qa','{"quantity":0,"unknown":1}'::jsonb);
    raise exception 'Extra question was accepted';
  exception when check_violation then null; end;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,2,v_store,'Unknown','qa','{"quantity":0}'::jsonb);
    raise exception 'Unknown employee was accepted';
  exception when check_violation then null; end;

  v_result:=public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','qa','{"quantity":0,"restock":false}'::jsonb);
  set constraints all immediate; set constraints all deferred;
  if (v_result->>'replayed')::boolean then raise exception 'First submission was a replay'; end if;
  if (select quantity from public.stock_opname_lines where stock_opname_id=v_count and field_key='quantity') is distinct from 0 then raise exception 'Zero lost'; end if;
  if (select needs_restock from public.stock_opname_lines where stock_opname_id=v_count and field_key='restock') is distinct from false then raise exception 'Tidak lost'; end if;
  if (select quantity from public.stock_opname_lines where stock_opname_id=v_count and field_key='optional') is not null then raise exception 'Missing optional answer became zero'; end if;
  if (select counted_at is distinct from submitted_at from public.stock_opnames where id=v_count) then raise exception 'Automatic timestamps differ'; end if;
  if (select cogs_eligible from public.stock_opnames where id=v_count) then raise exception 'Custom check leaked into legacy COGS'; end if;
  select form_snapshot into v_old_snapshot from public.stock_opnames where id=v_count;
  v_result:=public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','qa','{"restock":false,"quantity":0}'::jsonb);
  if not (v_result->>'replayed')::boolean then raise exception 'Retry was not idempotent'; end if;
  begin
    perform public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','qa','{"quantity":1,"restock":false}'::jsonb);
    raise exception 'Retry replaced old answers';
  exception when unique_violation then null; end;

  v_input:=jsonb_set(jsonb_set(v_input,'{sections,0,fields,0,uom}','"Pack"'),'{name}',to_jsonb('QA renamed '||gen_random_uuid()::text));
  perform public.save_stock_opname_form(v_form,2,v_input);
  if (select form_snapshot from public.stock_opnames where id=v_count) is distinct from v_old_snapshot
    or (select uom from public.stock_opname_lines where stock_opname_id=v_count and field_key='quantity')<>'g' then raise exception 'Editing the form rewrote history'; end if;
  perform public.save_stock_opname_form(v_form,3,jsonb_set(v_input,'{active}','false'));
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,4,v_store,'Andi Salsa','qa','{"quantity":1}'::jsonb);
    raise exception 'Inactive form accepted a new submission';
  exception when serialization_failure then null; end;
  -- Even after the form changes, a retry of the exact original request is safe.
  v_result:=public.submit_stock_opname_form(v_count,v_form,2,v_store,'Andi Salsa','qa','{"quantity":0,"restock":false}'::jsonb);
  if not (v_result->>'replayed')::boolean then raise exception 'Retry after deactivation failed'; end if;
  perform public.delete_stock_opname_form(v_form,4);
  if not exists(select 1 from public.stock_opnames where id=v_count and form_snapshot=v_old_snapshot) then raise exception 'Deleting the form deleted its history'; end if;
  if exists(select 1 from public.stock_opname_form_sections where form_id=v_form) then raise exception 'Deleted form retained live definitions'; end if;
  begin
    perform public.submit_stock_opname_form(gen_random_uuid(),v_form,5,v_store,'Andi Salsa','qa','{"quantity":1}'::jsonb);
    raise exception 'Deleted form accepted a submission';
  exception when no_data_found then null; end;
  if has_table_privilege('anon','public.stock_opname_forms','SELECT') or has_function_privilege('anon','public.submit_stock_opname_form(uuid,uuid,integer,uuid,text,text,jsonb)','EXECUTE') then raise exception 'Anonymous DB access was granted'; end if;
  raise notice 'Stock form CRUD, active forms, revisions, validation, retries, history and permissions passed';
end $$;
rollback;
