begin;
set local role service_role;
do $$
declare
  v_store uuid;
  v_other_store uuid;
  v_beef uuid;
  v_drinks uuid;
  v_first uuid := gen_random_uuid();
  v_next uuid := gen_random_uuid();
  v_counter constant text := 'Andi Salsa';
  v_input jsonb := '{"active":false,"sections":[{"id":"stock","name":"Stock","fields":[{"id":"qty","name":"Quantity","uom":"g","type":"quantity","required":true}]}]}';
  v_result jsonb;
begin
  select id into v_store from public.stores where active order by id limit 1;
  select id into v_other_store from public.stores where active and id<>v_store order by id limit 1;
  if v_other_store is null then raise exception 'This test needs two active local stores'; end if;
  v_beef := public.save_stock_opname_form(null,null,v_input||jsonb_build_object('name','QA Beef '||v_first));
  perform public.save_stock_opname_form(v_beef,1,v_input||jsonb_build_object('name','QA Beef '||v_first,'active',true));
  v_drinks := public.save_stock_opname_form(null,null,v_input||jsonb_build_object('name','QA Drinks '||v_first));
  perform public.save_stock_opname_form(v_drinks,1,v_input||jsonb_build_object('name','QA Drinks '||v_first,'active',true));

  if public.start_stock_opname_session(v_first,v_store,v_beef,2,v_counter,'employee-form') <> '{"active":true}'
    or public.start_stock_opname_session(v_first,v_store,v_beef,2,v_counter,'employee-form') <> '{"active":true}' then
    raise exception 'Start and retry must give the same employee one session';
  end if;
  v_result := public.start_stock_opname_session(v_next,v_store,v_beef,2,'Second employee','employee-form');
  if v_result <> jsonb_build_object('active',false,'owner',v_counter,'sessionId',v_first) then
    raise exception 'The second employee did not encounter the active count';
  end if;
  if public.start_stock_opname_session(gen_random_uuid(),v_other_store,v_beef,2,'Third employee','employee-form') <> '{"active":true}'
     or public.start_stock_opname_session(gen_random_uuid(),v_store,v_drinks,2,'Fourth employee','employee-form') <> '{"active":true}' then
    raise exception 'An unrelated branch or family was blocked';
  end if;

  begin
    perform public.submit_stock_opname_session(v_next,v_beef,2,v_store,'Second employee','employee-form','{"qty":5}');
    raise exception 'An unclaimed submission was accepted';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    perform public.submit_stock_opname_session(v_first,v_beef,2,v_store,v_counter,'employee-form','{"qty":null}');
    raise exception 'An invalid submission was accepted';
  exception when check_violation then null; end;
  if (public.start_stock_opname_session(v_next,v_store,v_beef,2,'Second employee','employee-form')->>'active')::boolean then
    raise exception 'An invalid submission released the count';
  end if;

  v_result := public.submit_stock_opname_session(v_first,v_beef,2,v_store,v_counter,'employee-form','{"qty":0}');
  if v_result <> jsonb_build_object('id',v_first,'replayed',false) then raise exception 'The count was not saved'; end if;
  if public.start_stock_opname_session(v_next,v_store,v_beef,2,'Second employee','employee-form') <> '{"active":true}' then
    raise exception 'The saved count did not release the family';
  end if;
  v_result := public.submit_stock_opname_session(v_first,v_beef,2,v_store,v_counter,'employee-form','{"qty":0}');
  if v_result <> jsonb_build_object('id',v_first,'replayed',true) then raise exception 'A save retry was not idempotent'; end if;

  perform public.close_stock_opname_session(v_next,'manager',true);
  begin
    perform public.submit_stock_opname_session(v_next,v_beef,2,v_store,'Second employee','employee-form','{"qty":1}');
    raise exception 'An abandoned count was accepted';
  exception when object_not_in_prerequisite_state then null; end;
  v_next := gen_random_uuid();
  if public.start_stock_opname_session(v_next,v_store,v_beef,2,'Third employee','employee-form') <> '{"active":true}' then
    raise exception 'The abandoned count did not release the family';
  end if;
  perform public.close_stock_opname_session(v_next,'employee-form',false);
  if public.start_stock_opname_session(gen_random_uuid(),v_store,v_beef,2,'Third employee','employee-form') <> '{"active":true}' then
    raise exception 'The cancelled count did not release the family';
  end if;
end $$;
rollback;
