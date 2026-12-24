import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ScheduleCellChange, ScheduleGridData, ScheduleMonthSummary } from "@/lib/staffing/schedule-grid";
import { schedulePeriod } from "@/lib/staffing/schedule-grid";
import { shiftCaption, type ScheduleWeek } from "@/lib/staffing/schedule";

let db: PGlite;
let staff: string;
const branch = "10000000-0000-0000-0000-000000000001";
const other = "10000000-0000-0000-0000-000000000002";
const manager = "20000000-0000-0000-0000-000000000001";
const hp = "30000000-0000-0000-0000-000000000001";
const lp = "30000000-0000-0000-0000-000000000002";
const day = "2026-11-15";
const nextDay = "2026-11-16";

async function value<T>(sql: string, parameters: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, parameters)).rows[0].value;
}

async function manage(action: string, data: object) {
  return value<{ id: string }>("select staffing_manage(null, true, $1, $2::jsonb) as value", [action, JSON.stringify(data)]);
}

function grid(store = branch) {
  return value<ScheduleGridData>("select staffing_schedule_grid($1,false,$2,'2026-11-01','2026-11-30') as value", [manager, store]);
}

function save(settings: ScheduleGridData, changes: ScheduleCellChange[], operation = randomUUID(), store = branch) {
  return value<{ saved: number }>("select staffing_save_schedule_grid($1,false,$2,$3,$4,$5::jsonb) as value", [
    manager, store, operation, settings.settings_version, JSON.stringify(changes),
  ]);
}

function change(date: string, extra: Partial<ScheduleCellChange> = {}): ScheduleCellChange {
  return { staff_id: staff, day: date, version: "empty", mode: "shift", session_code: "S1", role_ids: [], ...extra };
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role; alter default privileges in schema public grant select on tables to service_role;");
  await db.exec(readFileSync("supabase/schema.sql", "utf8"));
  for (const file of readdirSync("supabase/migrations").filter(name => name.includes("_staffing_")).sort()) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }
}, 30_000);

beforeEach(async () => {
  await db.exec("truncate stores, app_users, staffing_regions, staffing_audit, staffing_operation_keys, staffing_outbox cascade");
  await db.query("insert into stores(id, name, time_zone, utc_offset) values($1,'Palu','Asia/Makassar','+08:00'),($2,'Other','Asia/Jakarta','+07:00')", [branch, other]);
  await db.query("insert into app_users(id,username,normalized_username,password_hash,role) values($1,'manager','manager','test','manager')", [manager]);
  const region = await manage("region", { name: "Palu" });
  await manage("store_region", { store_id: branch, region_id: region.id });
  await manage("manager_region", { user_id: manager, region_id: region.id });
  const remote = await manage("region", { name: "Other" });
  await manage("store_region", { store_id: other, region_id: remote.id });
  staff = (await manage("staff", { code: "STF-014", full_name: "Chandra", home_store_id: branch })).id;
  await db.query("insert into staffing_schedule_roles(id,store_id,name) values($1,$2,'HP'),($3,$2,'LP')", [hp, branch, lp]);
});
afterAll(async () => { await db?.close(); });

describe("schedule grid", () => {
  it("loads the branch roster and saves two weeks in one retry-safe operation", async () => {
    const initial = await grid();
    expect(initial.staff[0]).toMatchObject({ full_name: "Chandra", code: "STF-014", editable: true, photo_version: null });
    const changes = [change(day, { session_code: "S5", role_ids: [hp, lp] }), change(nextDay, { mode: "off", session_code: null })];
    const operation = randomUUID();
    expect(await save(initial, changes, operation)).toEqual({ saved: 2 });
    expect(await save(initial, changes, operation)).toEqual({ saved: 2 });
    const updated = await grid();
    expect(updated.cells.find(cell => cell.day === day)?.shifts[0]).toMatchObject({ session_code: "S5", role_names: ["HP", "LP"] });
    expect(updated.cells.find(cell => cell.day === nextDay)).toMatchObject({ day_off: true, shifts: [] });
    expect(await value<number>("select count(*)::int as value from staffing_audit where action = 'save_schedule_cell'")).toBe(2);
  });

  it("leaves original hours intact for a role-only edit and removes a day-off marker when a shift is assigned from the older planner", async () => {
    await db.query("insert into staffing_shifts(store_id,staff_id,label,starts_at,ends_at) values($1,$2,'Custom','2026-11-15T07:30:00+08','2026-11-15T13:15:00+08')", [branch, staff]);
    const initial = await grid();
    const custom = initial.cells[0];
    await save(initial, [change(day, { version: custom.version, session_code: null, role_ids: [lp] }), change(nextDay, { mode: "off", session_code: null })]);
    await manage("shift", { store_id: branch, staff_id: staff, label: "Legacy", starts_at: "2026-11-16T06:00:00+08", ends_at: "2026-11-16T14:00:00+08" });
    const updated = await grid();
    expect(updated.cells.find(cell => cell.day === day)?.shifts[0]).toMatchObject({
      starts_at: custom.shifts[0].starts_at, ends_at: custom.shifts[0].ends_at, label: "Custom", role_names: ["LP"],
    });
    expect(updated.cells.find(cell => cell.day === nextDay)?.day_off).toBe(false);
  });

  it("protects stale and attended cells, rolls back a cross-week overlap, and scopes both endpoints", async () => {
    await db.query("insert into staffing_schedule_sessions(store_id,code,starts_at,ends_at) values($1,'S5','22:00','07:00')", [branch]);
    const initial = await grid();
    await expect(save(initial, [change(day, { session_code: "S5" }), change(nextDay)])).rejects.toThrow("SCHEDULE_OVERLAP");
    expect((await grid()).cells).toEqual([]);
    await save(initial, [change(day)]);
    await expect(save(initial, [change(day)])).rejects.toThrow("SCHEDULE_STALE");
    const updated = await grid();
    const shift = updated.cells[0].shifts[0];
    await db.query("insert into staffing_sessions(shift_id,staff_id,check_in_at) values($1,$2,$3)", [shift.id, staff, shift.starts_at]);
    await expect(save(updated, [change(day, { version: updated.cells[0].version, mode: "off", session_code: null })])).rejects.toThrow("SCHEDULE_LOCKED");
    await expect(grid(other)).rejects.toThrow("FORBIDDEN");
    await expect(save(updated, [change(nextDay)], randomUUID(), other)).rejects.toThrow("FORBIDDEN");
  });

  it("uses confirmed actual attendance and returns profile photos only to authorized managers", async () => {
    await save(await grid(), [change(day), change(nextDay)]);
    const current = await grid();
    const [first, second] = [day, nextDay].map(date => current.cells.find(cell => cell.day === date)!.shifts[0].id);
    await db.query(`insert into staffing_sessions(shift_id,staff_id,check_in_at,check_out_at,corrected_out_at,verification_state) values
      ($1,$3,'2026-11-15T06:00:00+08','2026-11-15T14:00:00+08','2026-11-15T13:00:00+08','confirmed'),
      ($2,$3,'2026-11-16T06:00:00+08','2026-11-16T14:00:00+08',null,'pending')`, [first, second, staff]);
    expect(await value<ScheduleMonthSummary>("select staffing_schedule_month_summary($1,false,$2,$3,'2026-11-01') as value", [manager, branch, staff]))
      .toEqual({ scheduled: { shifts: 2, minutes: 960 }, worked: { shifts: 1, minutes: 420 } });
    const jpeg = Buffer.from([255, 216, 255, 255, 217]).toString("base64");
    await db.query("select staffing_set_profile_photo($1,false,$2,$3)", [manager, staff, jpeg]);
    expect(await value("select staffing_read_profile_photo($1,false,$2) as value", [manager, staff])).toBe(jpeg);
    expect((await grid()).staff[0].photo_version).toBeTruthy();
  });

  it("keeps month navigation aligned to the calendar and the biweekly view aligned to Monday", () => {
    expect(schedulePeriod("2026-12-20", "biweekly")).toEqual({ from: "2026-12-14", to: "2026-12-27" });
    expect(schedulePeriod("2028-02-20", "monthly")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("uses saved abbreviations on existing assignments and preserves their role names and archived roles", async () => {
    const initial = await grid();
    await save(initial, [change(day, { role_ids: [hp, lp] })]);
    const original = await grid();
    const catalog = (roles: object[], version = original.settings_version) =>
      value<ScheduleGridData>(`select staffing_save_schedule_settings($1,false,$2,$3,$4::jsonb,$5::jsonb) as value`,
        [manager, branch, version, JSON.stringify(roles), JSON.stringify(original.sessions)]);
    // The grid version also includes the branch timezone, while settings use
    // the catalog-specific version exposed by the Configuration endpoint.
    const settingsVersion = () => value<string>("select staffing_store_schedule_settings($1,false,$2)->>'settings_version' as value", [manager, branch]);
    const version = await settingsVersion();
    await catalog([{ id: hp, name: "High Pressure", abbreviation: " hp " }, { id: lp, name: "Low Pressure", abbreviation: "lp" }], version);
    const updated = await grid();
    expect(updated.settings_version).not.toBe(original.settings_version);
    expect(updated.cells[0].shifts[0]).toEqual(original.cells[0].shifts[0]);
    expect(updated.role_abbreviations).toEqual({ [hp]: "HP", [lp]: "LP" });
    expect(shiftCaption(updated.cells[0].shifts[0], updated.role_abbreviations)).toBe("S1 · HP · LP");
    const weekly = await value<ScheduleWeek>("select staffing_schedule_week($1,false,$2,'2026-11-09') as value", [manager, branch]);
    expect(weekly.role_abbreviations).toEqual(updated.role_abbreviations);

    const nextVersion = await settingsVersion();
    await expect(catalog([{ id: hp, name: "High Pressure", abbreviation: "HP" }, { id: lp, name: "Low Pressure", abbreviation: "hp" }], nextVersion)).rejects.toThrow("staffing_schedule_roles_active_abbreviation");
    expect(await settingsVersion()).toBe(nextVersion);
    await catalog([{ id: hp, name: "High Pressure" }], nextVersion);
    const archived = await grid();
    expect(archived.roles).toEqual([{ id: hp, name: "High Pressure", abbreviation: "HP" }]);
    expect(archived.role_abbreviations).toEqual(updated.role_abbreviations);
  });
});
