import { localTime } from "./model";
import { addDays, sessionTimes, type PlanShift, type ScheduleWeek } from "./schedule";
import { generateSchedule } from "./schedule-generator";
import { scheduleCellKey, type ScheduleCellChange, type ScheduleGridData } from "./schedule-grid";

export type ScheduleGenerationInput = {
  from: string;
  to: string;
  weeks: ScheduleWeek[];
  grid: ScheduleGridData;
  draft: Map<string, ScheduleCellChange>;
};

export function generateGridSchedule({ from, to, weeks, grid, draft }: ScheduleGenerationInput, random = Math.random) {
  const cells = new Map(grid.cells.map(cell => [scheduleCellKey(cell.staff_id, cell.day), cell]));
  const editable = new Map(grid.staff.filter(staff => staff.editable).map(staff => [staff.id, staff.full_name]));
  const next = new Map(draft);

  for (const week of weeks) {
    const zone = week.store.time_zone;
    const weekEnd = addDays(week.week_start, 7);
    const inWeek = (day: string) => day >= week.week_start && day < weekEnd;
    const replaced = new Set<string>();
    const current: PlanShift[] = [];
    const surrounding: PlanShift[] = [];
    for (const [key, change] of next) {
      const original = cells.get(key)?.shifts[0];
      if (original) replaced.add(original.id);
      if (change.mode !== "shift") continue;
      const session = grid.sessions.find(value => value.code === change.session_code);
      const keepTimes = original && (original.session_code ?? null) === change.session_code;
      const times = keepTimes ? original : session && sessionTimes(change.day, session, zone);
      if (!times) continue;
      const projected: PlanShift = {
        id: original?.id ?? `grid-${key}`, staff_id: change.staff_id, store_id: week.store.id,
        full_name: editable.get(change.staff_id) ?? "", label: change.session_code ?? original?.label ?? "Shift",
        starts_at: times.starts_at, ends_at: times.ends_at, session_code: change.session_code,
        role_ids: change.role_ids, locked: false, persisted: !!original, editable: true,
      };
      (inWeek(change.day) ? current : surrounding).push(projected);
    }
    const baseline = [...week.shifts.filter(shift => !replaced.has(shift.id)).map(shift => ({ ...shift, persisted: true })), ...current];
    const context = [...(week.context ?? week.busy).filter(shift => !replaced.has(shift.id)), ...surrounding];
    const staff = week.staff.filter(person => person.home_store_id === week.store.id && editable.has(person.id));
    const canAssign = (staffId: string, day: string) => {
      if (day < from || day > to) return false;
      const key = scheduleCellKey(staffId, day);
      const cell = cells.get(key);
      return !next.has(key) && !cell?.day_off && !cell?.locked && !cell?.shifts.length;
    };
    const result = generateSchedule({ ...week, sessions: grid.sessions, context }, baseline, staff, random, canAssign);
    for (const shift of result.shifts.slice(baseline.length)) {
      const day = localTime(shift.starts_at, zone).slice(0, 10);
      if (!shift.session_code || !inWeek(day) || !canAssign(shift.staff_id, day)) continue;
      const key = scheduleCellKey(shift.staff_id, day);
      next.set(key, { staff_id: shift.staff_id, day, session_code: shift.session_code, mode: "shift",
        version: cells.get(key)?.version ?? "empty", role_ids: [] });
    }
  }

  return next;
}
