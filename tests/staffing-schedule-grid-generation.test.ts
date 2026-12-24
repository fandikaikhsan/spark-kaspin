import { describe, expect, it } from "vitest";
import { sessionTimes, type ScheduleWeek } from "@/lib/staffing/schedule";
import { schedulePreferences } from "@/lib/staffing/schedule-preferences";
import { scheduleCellKey, type ScheduleCellChange, type ScheduleGridData } from "@/lib/staffing/schedule-grid";
import { generateGridSchedule } from "@/lib/staffing/schedule-grid-generation";

const store = { id: "branch", name: "Branch", time_zone: "Asia/Jakarta", active: true, region_id: null };
const staff = { id: "staff", full_name: "Staff Member", code: "ST001", active: true, home_store_id: store.id, telegram_linked: false };
const morning = { code: "S1", starts_at: "06:00", ends_at: "14:00" };
const night = { code: "S5", starts_at: "22:00", ends_at: "06:00" };
const grid: ScheduleGridData = {
  staff: [{ ...staff, editable: true, photo_version: null }], cells: [], sessions: [morning, night], roles: [], settings_version: "settings",
};
const key = (day: string) => scheduleCellKey(staff.id, day);
const random = () => 0.5;

function week(week_start: string): ScheduleWeek {
  return { store, week_start, version: "week", staff: [{ ...staff, gender: "pria" }], shifts: [], busy: [], context: [] };
}

describe("schedule grid draft generation", () => {
  it("fills only dates in the visible range and preserves Libur and pending edits", () => {
    const first = week("2026-11-30");
    first.staff[0].schedule_preferences = schedulePreferences({ date_overrides: [{ date: "2026-12-02", session: "S1" }] });
    const shift = { id: "existing", staff_id: staff.id, store_id: store.id, label: morning.code,
      ...sessionTimes("2026-12-05", morning, store.time_zone), session_code: morning.code, role_ids: ["role"] };
    first.shifts = [{ ...shift, full_name: staff.full_name, editable: true, locked: true }];
    const gridWithCells = { ...grid, cells: [
      { staff_id: staff.id, day: "2026-12-02", shifts: [], day_off: true, locked: false, version: "off" },
      { staff_id: staff.id, day: "2026-12-05", shifts: [shift], day_off: false, locked: true, version: "locked" },
    ] };
    const manual: ScheduleCellChange = { staff_id: staff.id, day: "2026-12-03", mode: "off", session_code: null, role_ids: [], version: "empty" };
    const draft = new Map([[key(manual.day), manual]]);

    const result = generateGridSchedule({ from: "2026-12-01", to: "2026-12-05", weeks: [first], grid: gridWithCells, draft }, random);

    expect([...result.values()].map(edit => edit.day).sort()).toEqual(["2026-12-01", "2026-12-03", "2026-12-04"]);
    expect(result.get(key(manual.day))).toEqual(manual);
    expect(result.get(key("2026-12-01"))).toMatchObject({ mode: "shift", version: "empty", role_ids: [] });
    expect(draft.size).toBe(1);
  });

  it("uses the first week's generated night shift when planning a transition into the next week", () => {
    const first = week("2026-11-30"), second = week("2026-12-07");
    const preferences = schedulePreferences({ day_sessions: { "7": ["S5"], "1": ["S1"] } });
    first.staff[0].schedule_preferences = preferences;
    second.staff[0].schedule_preferences = preferences;

    const result = generateGridSchedule({ from: "2026-12-06", to: "2026-12-07", weeks: [first, second], grid, draft: new Map() }, random);

    expect(result.get(key("2026-12-06"))?.session_code).toBe("S5");
    expect(result.has(key("2026-12-07"))).toBe(false);
  });
});
