import { addDays, mondayOf, type ScheduleSettings } from "./schedule";
import type { Shift } from "./model";

export type ScheduleView = "weekly" | "biweekly" | "monthly";
export type GridStaff = { id: string; full_name: string; code: string; editable: boolean; photo_version: string | null };
export type ScheduleGridCell = { staff_id: string; day: string; shifts: Shift[]; locked: boolean; day_off: boolean; version: string };
export type ScheduleGridData = ScheduleSettings & { staff: GridStaff[]; cells: ScheduleGridCell[] };
export type ScheduleCellChange = {
  staff_id: string; day: string; version: string; mode: "shift" | "off" | "clear"; session_code: string | null; role_ids: string[];
};
type Hours = { shifts: number; minutes: number };
export type ScheduleMonthSummary = { scheduled: Hours; worked: Hours };

export function monthStart(date: string, offset = 0) {
  const value = new Date(date.slice(0, 7) + "-01T12:00:00Z");
  value.setUTCMonth(value.getUTCMonth() + offset);
  return value.toISOString().slice(0, 10);
}

export function schedulePeriod(date: string, view: ScheduleView) {
  const from = view === "monthly" ? monthStart(date) : mondayOf(date);
  const to = view === "monthly" ? addDays(monthStart(date, 1), -1) : addDays(from, view === "weekly" ? 6 : 13);
  return { from, to };
}

export function scheduleDays(from: string, to: string) {
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

export const scheduleCellKey = (staffId: string, day: string) => staffId + "/" + day;
