import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
const storeA = "10000000-0000-0000-0000-000000000001", storeB = "10000000-0000-0000-0000-000000000002", manager = "20000000-0000-0000-0000-000000000001";
let db: PGlite;
async function value<T = Record<string, unknown>>(sql: string, args: unknown[] = []) { return (await db.query<{ v: T }>(sql, args)).rows[0]?.v; }
const settings = (store = storeA, actor: string | null = null) => value<{ settings_version: string; roles: {id:string;name:string}[]; sessions: { code: string; starts_at: string; ends_at: string; color: string; headcount: number | null; male_headcount: number }[] }>("select staffing_store_schedule_settings($1,$2,$3) as v", [actor, !actor, store]);
async function save(data: Awaited<ReturnType<typeof settings>>, store = storeA, actor: string | null = null) {
  return value("select staffing_save_schedule_settings($1,$2,$3,$4,$5::jsonb,$6::jsonb) as v", [actor, !actor, store, data.settings_version, JSON.stringify(data.roles), JSON.stringify(data.sessions)]);
}
async function legacy() {
  return (await db.query(`select c.relname, a.attname, format_type(a.atttypid,a.atttypmod) as type, a.attnotnull from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid where n.nspname='public' and left(c.relname,9)<>'staffing_' and c.relkind='r' and a.attnum>0 and not a.attisdropped order by c.relname,a.attnum`)).rows;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon;create role authenticated;create role service_role bypassrls;alter default privileges in schema public grant select on tables to service_role;grant usage on schema public to service_role;");
  await db.exec(readFileSync("supabase/schema.sql", "utf8"));
  for (const f of readdirSync("supabase/migrations").filter(f => f.includes("_staffing_") && f < "20261130180000").sort()) await db.exec(readFileSync("supabase/migrations/" + f, "utf8"));
  await db.query("insert into stores(id,name,time_zone,utc_offset) values($1,'A','Asia/Jakarta','+07:00'),($2,'B','Asia/Makassar','+08:00')", [storeA, storeB]);
  await db.query("insert into app_users(id,username,normalized_username,password_hash,role)values($1,'manager','manager','test','manager')", [manager]);
  const region = await value<{id:string}>("select staffing_manage(null,true,'region','{\"name\":\"A\"}') as v");
  await value("select staffing_manage(null,true,'store_region',$1::jsonb) as v", [JSON.stringify({store_id:storeA,region_id:region.id})]);
  await value("select staffing_manage(null,true,'manager_region',$1::jsonb) as v", [JSON.stringify({user_id:manager,region_id:region.id})]);
  await db.query("insert into staffing_staff(code,full_name,home_store_id,telegram_user_id,active)values('INACTIVE','Inactive staff',$1,7001,false)",[storeA]);
  await db.query("insert into pos_transactions(store_id,transaction_code,receipt_number,business_date,business_hour,occurred_at,grand_total)values($1,'POS-PRESERVED',1,'2026-11-01',8,'2026-11-01T01:00:00Z',25000)",[storeA]);
}, 30000);
afterAll(async () => db.close());
describe("store scheduling migration and inactive Telegram accounts", () => {
  it("adds overrides while preserving staff links and POS data/schema", async () => {
    const columns=await legacy(),staff=(await db.query("select * from staffing_staff")).rows,pos=(await db.query("select * from pos_transactions")).rows;
    await db.exec(readFileSync("supabase/migrations/20261130180000_staffing_store_schedule_controls.sql","utf8"));
    expect(await legacy()).toEqual(columns);expect((await db.query("select * from staffing_staff")).rows).toEqual(staff);expect((await db.query("select * from pos_transactions")).rows).toEqual(pos);
  });
  it("keeps the default palette and reads only authorized stores",async()=>{
    const a=await settings(storeA,manager);
    expect(a.sessions.map(s=>s.color)).toEqual(['#ffe45c','#65cfe3','#ffad59','#8d5cf4','#183f70']);expect(a.sessions.every(s=>s.male_headcount===1)).toBe(true);
    await expect(settings(storeB,manager)).rejects.toThrow('FORBIDDEN');
    expect(await value("select has_function_privilege('authenticated','staffing_store_schedule_settings(uuid,boolean,uuid)','execute') as v")).toBe(false);
    expect(await value("select has_function_privilege('service_role','staffing_store_schedule_settings(uuid,boolean,uuid)','execute') as v")).toBe(true);
  });
  it("persists per-store colors, hours, roles and targets and rejects stale or invalid edits atomically",async()=>{
    const a=await settings(),b=await settings(storeB);
    a.sessions[0]={...a.sessions[0],starts_at:'07:00',color:'#123456',headcount:4,male_headcount:2};a.roles=[{id:'',name:'Kasir'}];
    await save(a,storeA,manager);expect((await settings()).sessions[0]).toMatchObject({starts_at:'07:00',color:'#123456',headcount:4,male_headcount:2});expect(await settings(storeB)).toEqual(b);
    await expect(save(a)).rejects.toThrow('SCHEDULE_STALE');
    for(const patch of [{color:'red'},{male_headcount:5},{male_headcount:-1}]){const current=await settings();current.sessions[0]={...current.sessions[0],...patch};await expect(save(current)).rejects.toThrow();}
    expect((await settings()).sessions[0]).toMatchObject({color:'#123456',male_headcount:2});
    const current=await settings(storeB);await expect(save(current,storeB,manager)).rejects.toThrow('FORBIDDEN');
  });
  it("passes the read-only postflight checks",async()=>{
    const results=await db.exec(readFileSync("supabase/checks/staffing-store-schedule-postflight.sql","utf8"));
    const row=results.flatMap(r=>r.rows).find(r=>'inactive_message_available'in r)!;
    expect(Object.values(row).every(v=>v===true)).toBe(true);
  });
  it("distinguishes linked inactive from unlinked accounts, deduplicates delivery, and retains /cek",async()=>{
    const update={updateId:8001,kind:'menu',userId:7001,chatId:7001,chatType:'private'};
    await value('select staffing_apply_update($1::jsonb) as v',[JSON.stringify(update)]);await value('select staffing_apply_update($1::jsonb) as v',[JSON.stringify(update)]);
    expect((await db.query("select payload->>'text' as text from staffing_outbox")).rows).toEqual([{text:'Akun tidak aktif. Hubungi manager.'}]);
    await value('select staffing_apply_update($1::jsonb) as v',[JSON.stringify({...update,updateId:8002,userId:7999,chatId:7999})]);
    expect(await value("select payload->>'text' as v from staffing_outbox order by id desc limit 1")).toBe('Akun belum tertaut. Hubungi manager.');
    await value('select staffing_apply_update($1::jsonb) as v',[JSON.stringify({...update,updateId:8003,kind:'identity'})]);
    expect(await value("select payload->>'text' as v from staffing_outbox order by id desc limit 1")).toBe('Terhubung ke Inactive staff status tidak aktif');
    await db.exec("update staffing_staff set active=true where telegram_user_id=7001");
    await value('select staffing_apply_update($1::jsonb) as v',[JSON.stringify({...update,updateId:8004})]);
    expect(await value("select payload->>'text' as v from staffing_outbox order by id desc limit 1")).toContain('Menu Pribadi');
  });
});
