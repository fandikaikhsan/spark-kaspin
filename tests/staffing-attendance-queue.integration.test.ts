import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AttendanceQueuePage, AttendanceQueueRow } from "@/lib/staffing/attendance-queue";

let db: PGlite;
let staff: string;
const store = "10000000-0000-0000-0000-000000000001";
const otherStore = "10000000-0000-0000-0000-000000000002";
const manager = "20000000-0000-0000-0000-000000000001";

async function value<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, args)).rows[0].value;
}

async function manage(action: string, data: object) {
  return value<{ id: string }>("select staffing_manage(null, true, $1, $2::jsonb) as value", [action, JSON.stringify(data)]);
}

function list(view = false, from: string | null = null, to: string | null = null, search = "", page = 1, branch = store) {
  return value<AttendanceQueuePage>("select staffing_attendance_queue($1, false, $2, $3, $4, $5, $6, false, $7) as value", [manager, branch, view, from, to, search, page]);
}

function approve(rows: AttendanceQueueRow[], key = randomUUID(), branch = store) {
  return value<{ approved: number }>("select staffing_approve_attendance($1, false, $2, $3, $4::jsonb) as value", [manager, branch, key,
    JSON.stringify(rows.map(row => ({ id: row.id, version: row.review_version }))),
  ]);
}

async function attendedShift(start: string, end: string, opts: { checkout?: string | null; state?: string; branch?: string } = {}) {
  const shift = await manage("shift", { staff_id: staff, store_id: opts.branch ?? store, label: "Test", starts_at: start, ends_at: end });
  return value<string>(`insert into staffing_sessions(shift_id, staff_id, check_in_at, check_out_at, verification_state)
    values($1, $2, $3, $4, $5) returning id as value`, [shift.id, staff, start, opts.checkout === undefined ? end : opts.checkout, opts.state ?? "pending"]);
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role; alter default privileges in schema public grant select on tables to service_role;");
  await db.exec(readFileSync("supabase/schema.sql", "utf8"));
  for (const file of readdirSync("supabase/migrations").filter(name => name.includes("_staffing_")).sort()) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8"));
  }
}, 30_000);

beforeEach(async () => {
  await db.exec("truncate stores, app_users, staffing_regions, staffing_audit, staffing_operation_keys, staffing_outbox cascade");
  await db.query(`insert into stores(id, name, time_zone, utc_offset) values
    ($1, 'Palu', 'Asia/Makassar', '+08:00'), ($2, 'Other', 'Asia/Jakarta', '+07:00')`, [store, otherStore]);
  await db.query("insert into app_users(id, username, normalized_username, password_hash, role) values($1, 'manager', 'manager', 'test', 'manager')", [manager]);
  const region = await manage("region", { name: "Palu" });
  await manage("store_region", { store_id: store, region_id: region.id });
  const otherRegion = await manage("region", { name: "Other" });
  await manage("store_region", { store_id: otherStore, region_id: otherRegion.id });
  await manage("manager_region", { user_id: manager, region_id: region.id });
  staff = (await manage("staff", { code: "STF-014", full_name: "Rani Putri", home_store_id: store })).id;
});

afterAll(async () => { await db?.close(); });

describe("attendance review queue", () => {
  it("searches the whole branch backlog newest first and groups overnight shifts by their local start day", async () => {
    const old = await attendedShift("2026-09-01T12:00:00+08:00", "2026-09-01T16:00:00+08:00");
    const overnight = await attendedShift("2026-11-22T00:15:00+08:00", "2026-11-22T08:00:00+08:00");
    await attendedShift("2026-11-23T08:00:00+08:00", "2026-11-23T16:00:00+08:00", { branch: otherStore });
    expect((await list()).rows.map(row => row.id)).toEqual([overnight, old]);
    expect((await list(false, "2026-11-22", "2026-11-22", "rani")).rows[0]).toMatchObject({
      id: overnight, staff_code: "STF-014", work_date: "2026-11-22", can_quick_approve: true,
    });
    expect(await list(false, null, null, "unknown")).toMatchObject({ rows: [], total: 0, pendingCount: 2 });
    expect(await list(false, null, null, "", 0)).toEqual({ pendingCount: 2 });
    await expect(list(false, null, null, "", 1, otherStore)).rejects.toThrow("FORBIDDEN");
    await expect(list(false, null, null, "", 0, otherStore)).rejects.toThrow("FORBIDDEN");
  });

  it("returns older unscheduled cases through detail review and includes rejected entries in Reviewed", async () => {
    const entry = await value<string>(`with batch as (
      insert into staffing_attendance_batches(reporter_id, store_id, chat_id, kind, state, requested_at, expires_at, request_message_id)
      values($1, $2, -1, 'check_in', 'completed', '2026-09-10T08:00:00+08:00', '2026-09-10T08:10:00+08:00', 1)
      returning id, requested_at
    ) insert into staffing_unplanned_sessions(staff_id, store_id, check_in_at, check_in_reporter_id, outside_reason, in_batch_id)
      select $1, $2, requested_at, $1, 'Outside schedule', id from batch returning id as value`, [staff, store]);
    expect((await list()).rows[0]).toMatchObject({ id: entry, is_unscheduled: true, staff_code: "STF-014" });
    expect((await list()).rows[0].can_quick_approve).toBeFalsy();
    await attendedShift("2026-11-23T08:00:00+08:00", "2026-11-23T16:00:00+08:00", { state: "rejected" });
    expect((await list(true)).rows[0].verification_state).toBe("rejected");
    expect(await list(false, null, null, "", 0)).toEqual({ pendingCount: 1 });
  });

  it("approves a selection once and moves those records to Reviewed", async () => {
    await attendedShift("2026-11-09T08:00:00+08:00", "2026-11-09T16:00:00+08:00");
    await attendedShift("2026-11-10T08:00:00+08:00", "2026-11-10T16:00:00+08:00");
    const { rows } = await list();
    const key = randomUUID();
    expect(await approve(rows, key)).toEqual({ approved: 2 });
    expect(await approve(rows, key)).toEqual({ approved: 2 });
    expect((await list()).pendingCount).toBe(0);
    expect((await list(true)).rows.map(row => row.verification_state)).toEqual(["confirmed", "confirmed"]);
    expect(await value<number>("select count(*)::integer as value from staffing_audit where action = 'review_attendance'")).toBe(2);
  });

  it("rolls back the entire selection if a record is still open or changed after selection", async () => {
    await attendedShift("2026-11-09T08:00:00+08:00", "2026-11-09T16:00:00+08:00", { checkout: null });
    const closed = await attendedShift("2026-11-10T08:00:00+08:00", "2026-11-10T16:00:00+08:00");
    const { rows } = await list();
    expect(rows.map(row => row.can_quick_approve)).toEqual([true, false]);
    await expect(approve(rows)).rejects.toThrow("Open attendance");
    await db.query("update staffing_sessions set review_note = 'Changed elsewhere' where id = $1", [closed]);
    await expect(approve([rows[0]])).rejects.toThrow("ATTENDANCE_STALE");
    expect((await list()).pendingCount).toBe(2);
    expect((await list(true)).rows).toHaveLength(0);
  });
});
