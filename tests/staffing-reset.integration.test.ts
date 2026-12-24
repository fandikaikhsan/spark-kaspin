import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const resetSql = readFileSync("supabase/maintenance/reset-staffing-data.sql", "utf8");
const commitSql = resetSql.replace(/rollback;\s*$/i, "commit;");
const setup = ["staffing_regions", "staffing_store_regions", "staffing_manager_regions", "staffing_groups", "staffing_schedule_roles", "staffing_schedule_sessions"];
let db: PGlite;

async function tableNames() {
  return (await db.query<{ name: string }>("select tablename as name from pg_tables where schemaname='public' order by tablename")).rows.map(row => row.name);
}

async function snapshot(names: string[]) {
  const result: Record<string, unknown[]> = {};
  for (const name of names) result[name] = (await db.query(`select to_jsonb(t) as row from public.${name} t order by to_jsonb(t)::text`)).rows;
  return result;
}

async function sequences() {
  const names = (await db.query<{ name: string }>("select sequencename as name from pg_sequences where schemaname='public' order by sequencename")).rows;
  const result: Record<string, unknown[]> = {};
  for (const { name } of names) result[name] = (await db.query(`select last_value,is_called from public.${name}`)).rows;
  return result;
}

async function schemaState() {
  return (await db.query(`select c.relname,c.relrowsecurity,a.attname,format_type(a.atttypid,a.atttypmod) as type,
    a.attnotnull,pg_get_expr(d.adbin,d.adrelid) as default_value
    from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
    left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where n.nspname='public' and c.relkind='r' and a.attnum>0 and not a.attisdropped
    order by c.relname,a.attname`)).rows;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon;create role authenticated;create role service_role bypassrls;alter default privileges in schema public grant select on tables to service_role;grant usage on schema public to service_role;");
  await db.exec(readFileSync("supabase/schema.sql", "utf8"));
  for (const file of readdirSync("supabase/migrations").filter(name => name.includes("_staffing_")).sort()) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }
  await db.exec(`do $seed$
  declare
    store_id uuid := gen_random_uuid(); region_id uuid := gen_random_uuid(); manager_id uuid := gen_random_uuid();
    staff_a uuid := gen_random_uuid(); staff_b uuid := gen_random_uuid(); shift_id uuid := gen_random_uuid();
    session_id uuid := gen_random_uuid(); attempt_id uuid := gen_random_uuid(); batch_id uuid := gen_random_uuid();
    unplanned_id uuid := gen_random_uuid(); loan_id uuid := gen_random_uuid(); leave_id uuid := gen_random_uuid();
    payroll_id uuid := gen_random_uuid(); warning_id uuid := gen_random_uuid(); overtime_id uuid := gen_random_uuid();
  begin
    insert into stores(id,name,time_zone,utc_offset)values(store_id,'Live POS store','Asia/Jakarta','+07:00');
    insert into integration_credentials(store_id,access_token,refresh_token)values(store_id,'pos-access-local','pos-refresh-local');
    insert into app_users(id,username,normalized_username,password_hash,role)values(manager_id,'manager','manager','local-manager-hash','manager');
    insert into app_users(username,normalized_username,password_hash,role)values('admin','admin','local-admin-hash','admin');
    insert into pos_transactions(store_id,transaction_code,receipt_number,business_date,business_hour,occurred_at,grand_total)
      values(store_id,'LIVE-ORDER',1,'2026-10-01',8,'2026-10-01T01:00:00Z',25000);
    insert into pos_transaction_items(store_id,transaction_code,line_number,item_code,item_name,quantity,gross_sales)
      values(store_id,'LIVE-ORDER',1,'COFFEE','Coffee',1,25000);
    insert into sync_runs(store_id,business_date,trigger,status)values(store_id,'2026-10-01','test','success');
    insert into staffing_regions(id,name)values(region_id,'Live region');
    insert into staffing_store_regions values(store_id,region_id);
    insert into staffing_manager_regions values(manager_id,region_id);
    insert into staffing_groups values(-1001,store_id);
    insert into staffing_schedule_roles(store_id,name) values(store_id,'Kasir');
    insert into staffing_schedule_sessions(store_id,code,starts_at,ends_at) values(store_id,'S1','07:00','15:00');
    insert into staffing_staff(id,code,full_name,home_store_id,telegram_user_id,leave_initialized)
      values(staff_a,'STAFF-A','Employee A',store_id,7001,true),(staff_b,'STAFF-B','Employee B',store_id,7002,true);
    insert into staffing_profile_photos(staff_id,jpeg) values(staff_a,decode('ffd8ffffd9','hex'));
    insert into staffing_schedule_days_off(store_id,staff_id,work_date) values(store_id,staff_b,'2026-10-02');
    perform nextval('staffing_staff_code_sequence');
    insert into staffing_link_tokens values('local-invite',staff_a,now()+interval '1 day',null);
    insert into staffing_shifts(id,staff_id,store_id,label,starts_at,ends_at)
      values(shift_id,staff_a,store_id,'Morning','2026-10-01T01:00:00Z','2026-10-01T09:00:00Z');
    insert into staffing_sessions(id,shift_id,staff_id,check_in_at,check_out_at)
      values(session_id,shift_id,staff_a,'2026-10-01T01:00:00Z','2026-10-01T09:00:00Z');
    insert into staffing_attendance_batches(id,reporter_id,store_id,chat_id,kind,state,requested_at,expires_at,request_message_id)
      values(batch_id,staff_a,store_id,-1001,'check_in','completed',now(),now()+interval '10 minutes',1);
    insert into staffing_attempts(id,staff_id,shift_id,chat_id,kind,state,requested_at,request_message_id,attendance_batch_id)
      values(attempt_id,staff_a,shift_id,-1001,'check_in','completed',now(),1,batch_id);
    insert into staffing_events(session_id,attempt_id,kind,effective_at,timestamp_source,message_id,update_id)
      values(session_id,attempt_id,'check_in',now(),'telegram_message',1,1);
    insert into staffing_reports(session_id,reporter_staff_id)values(session_id,staff_b);
    insert into staffing_unplanned_sessions(id,staff_id,store_id,check_in_at,check_in_reporter_id,in_batch_id,outside_reason)
      values(unplanned_id,staff_b,store_id,now(),staff_a,batch_id,'Local reset fixture');
    insert into staffing_attendance_batch_members(batch_id,staff_id,shift_id,session_id,unplanned_id)
      values(batch_id,staff_a,shift_id,session_id,unplanned_id);
    insert into staffing_requests(id,staff_id,kind,amount,reason,created_by)values(loan_id,staff_a,'cash_advance',100000,'Local cash advance','local');
    insert into staffing_requests(id,staff_id,kind,start_date,end_date,leave_dates,days,reason,created_by)
      values(leave_id,staff_a,'paid_leave','2026-10-02','2026-10-02','[{"date":"2026-10-02","units":1}]',1,'Local paid leave','local');
    insert into staffing_leave_entries(staff_id,days,reason,entry_kind)values(staff_a,5,'Opening leave','adjustment');
    insert into staffing_payroll_rules(staff_id,effective_from,normal_rate,day_hours,night_enabled,night_start,night_end,overtime_percent,late_enabled,frequency_enabled,created_by)
      values(staff_a,'2026-10-01',10000,8,false,'22:00','06:00',125,false,false,'local');
    insert into staffing_payrolls(id,staff_id,period_start,period_end,source_version,result,created_by)
      values(payroll_id,staff_a,'2026-10-01','2026-10-31','local-version','{"net_pay":100000}','local');
    insert into staffing_cash_ledger(staff_id,kind,amount,request_id,reason)values(staff_a,'disbursement',100000,loan_id,'Local disbursement');
    insert into staffing_cash_ledger(staff_id,kind,amount,payroll_id,reason)values(staff_a,'repayment',-10000,payroll_id,'Local repayment');
    insert into staffing_bonuses(staff_id,bonus_date,amount,reason,payroll_id)
      values(staff_a,'2026-10-01',1000,'Local bonus',payroll_id);
    insert into staffing_overtime_requests(id,staff_id,session_id,store_id,reason,intervals,snapshot_version)
      values(overtime_id,staff_a,session_id,store_id,'Local overtime','[]','local');
    insert into staffing_time_approvals(session_id,kind,starts_at,ends_at,reason,created_by,overtime_request_id)
      values(session_id,'overtime','2026-10-01T09:00:00Z','2026-10-01T10:00:00Z','Local overtime','local',overtime_id);
    insert into staffing_absence_fines(staff_id,request_id,fine_date,amount,reason,created_by,client_id,data_hash)
      values(staff_a,leave_id,'2026-10-02',1000,'Local fine fixture','local',gen_random_uuid(),'local');
    insert into staffing_operation_keys values(gen_random_uuid(),'local','fixture','local','{}');
    insert into staffing_discipline(staff_id,points,reason)values(staff_a,1,'Local warning point');
    insert into staffing_shift_requests(requester_id,target_staff_id,requester_telegram_id,target_telegram_id,shift_id,store_id,chat_id,mode,shift_snapshot,expires_at)
      values(staff_a,staff_b,7001,7002,shift_id,store_id,-1001,'replace','{}',now()+interval '1 day');
    insert into staffing_swap_flows(user_id,chat_id,step)values(7001,-1001,'mode');
    insert into staffing_private_flows(user_id,staff_id,chat_id,step)values(7001,staff_a,7001,'type');
    insert into staffing_payroll_deliveries(payroll_id,staff_id,telegram_user_id,recipient_version,state,actor)
      values(payroll_id,staff_a,7001,'local','failed','local');
    insert into staffing_warnings(id,staff_id,store_id,data,created_by)values(warning_id,staff_a,store_id,'{}','local');
    insert into staffing_warning_sequences values(2026,1);
    insert into staffing_warning_events(staff_id,warning_id,event,actor)values(staff_a,warning_id,'draft','local');
    insert into staffing_warning_deliveries(warning_id,document_version,staff_id,telegram_user_id,recipient_version,state,actor)
      values(warning_id,'local',staff_a,7001,'local','failed','local');
    insert into staffing_audit(actor,action,details)values('local','fixture','{}');
    insert into staffing_inbox(update_id)values(1);
    insert into staffing_outbox(payload)values('{"chat_id":-1001,"text":"Local pending message"}');
  end;$seed$;`);
}, 30000);

afterAll(async () => { await db?.close(); });

describe.sequential("Staffing-only employee reset", () => {
  it("inventories the database read-only without changing records", async () => {
    const before = await snapshot(await tableNames());
    const result = await db.exec(readFileSync("supabase/checks/staffing-reset-preflight.sql", "utf8"));
    const row = result.flatMap(part => part.rows).find(row => "staffing_reset_preflight" in row)!;
    expect(row.staffing_reset_preflight).toMatchObject({ read_only: "on", external_references_need_review: 0 });
    expect(await snapshot(await tableNames())).toEqual(before);
  });

  it("rehearses all 34 populated employee tables, then rolls every row back", async () => {
    const before = await snapshot(await tableNames());
    const sequenceBefore = await sequences();
    const result = await db.exec(resetSql);
    const report = result.flatMap(part => part.rows).filter(row => row.action === "clear");
    expect(report).toHaveLength(34);
    expect(report.every(row => Number(row.rows_before) > 0 && Number(row.rows_after) === 0)).toBe(true);
    expect(await snapshot(await tableNames())).toEqual(before);
    expect(await sequences()).toEqual(sequenceBefore);
  });

  it("refuses an unreviewed Staffing table without clearing anything", async () => {
    await db.exec("create table staffing_future_feature(id integer)");
    const before = await snapshot(await tableNames());
    await expect(db.exec(commitSql)).rejects.toThrow("STAFFING_RESET_UNKNOWN_TABLE");
    await db.exec("rollback");
    expect(await snapshot(await tableNames())).toEqual(before);
    await db.exec("drop table staffing_future_feature");
  });

  it("refuses to expand into a non-Staffing foreign-key dependent", async () => {
    await db.exec("create table pos_staff_reference(staff_id uuid references staffing_staff(id));insert into pos_staff_reference select id from staffing_staff limit 1");
    const before = await snapshot(await tableNames());
    await expect(db.exec(commitSql)).rejects.toThrow("STAFFING_RESET_EXTERNAL_DEPENDENCY");
    await db.exec("rollback");
    expect(await snapshot(await tableNames())).toEqual(before);
    await db.exec("drop table pos_staff_reference");
  });

  it("refuses a custom TRUNCATE trigger before it can change POS", async () => {
    await db.exec("create function reset_test_trigger()returns trigger language plpgsql as $$begin update pos_transactions set grand_total=0;return null;end$$;create trigger reset_test_truncate before truncate on staffing_staff for each statement execute function reset_test_trigger()");
    const before = await snapshot(await tableNames());
    await expect(db.exec(commitSql)).rejects.toThrow("STAFFING_RESET_CUSTOM_TRUNCATE_TRIGGER");
    await db.exec("rollback");
    expect(await snapshot(await tableNames())).toEqual(before);
    await db.exec("drop trigger reset_test_truncate on staffing_staff;drop function reset_test_trigger()");
  });

  it("commits only the employee reset, preserving POS, all accounts, mappings, schema and sequences", async () => {
    const names = await tableNames();
    const preserved = names.filter(name => !name.startsWith("staffing_") || setup.includes(name));
    const before = await snapshot(preserved);
    const schemaBefore = await schemaState();
    const sequenceBefore = await sequences();
    await db.exec(commitSql);
    const cleared = await snapshot(names.filter(name => !preserved.includes(name)));
    expect(Object.values(cleared).every(rows => rows.length === 0)).toBe(true);
    expect(await snapshot(preserved)).toEqual(before);
    expect(await schemaState()).toEqual(schemaBefore);
    expect(await sequences()).toEqual(sequenceBefore);
    expect((await db.query<{ n: number }>("select count(*)::int as n from pos_hourly_item_sales")).rows[0].n).toBe(1);
    expect((await db.query<{ allowed: boolean }>("select has_function_privilege('anon','staffing_create_staff(uuid,boolean,jsonb)','execute')as allowed")).rows[0].allowed).toBe(false);
    expect((await db.query<{ stores: string[] }>("select staffing_actor_stores(id,false) as stores from app_users where role='manager'")).rows[0].stores).toHaveLength(1);
  });

  it("can rehearse again on the empty employee tables", async () => {
    await expect(db.exec(resetSql)).resolves.toBeDefined();
  });
});
