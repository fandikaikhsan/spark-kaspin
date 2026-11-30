import { addDays, sessionTimes, type ScheduleSession } from "./schedule";
import { localTime, type Shift } from "./model";
export const SESSION_CODES = ["S1", "S2", "S3", "S4", "S5"] as const;
export const WEEKDAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
export type SessionCode = typeof SESSION_CODES[number];
export type ColleagueRule = { kind: "avoid_overlap" | "avoid_same_session" | "together"; staff_ids: string[]; session: SessionCode | null; dates: string[] };
export type SchedulePreferences = {
  session_weights: import("./schedule-weights").SessionWeights;
  colleague_rules: ColleagueRule[];
  allowed_sessions: SessionCode[];
  preferred_sessions: SessionCode[];
  morning_percent: number | null;
  off_day: number | null;
  day_sessions: Record<string, SessionCode[]>;
  date_overrides: { date: string; session: SessionCode | "off" }[];
  avoid_overlap: string[];
  avoid_same_session: string[];
  weekly_together: { staff_ids: string[]; session: SessionCode; dates: string[] }[];
};
export function schedulePreferences(value?: Partial<SchedulePreferences> | null): SchedulePreferences {
  return { session_weights: {}, colleague_rules: [], allowed_sessions: [...SESSION_CODES], preferred_sessions: [], morning_percent: null, off_day: null, day_sessions: {}, date_overrides: [], avoid_overlap: [], avoid_same_session: [], weekly_together: [], ...value };
}
export function colleagueRules(p: SchedulePreferences): ColleagueRule[] {
  const rules: ColleagueRule[] = [...p.colleague_rules];
  if (p.avoid_overlap.length) rules.push({ kind: "avoid_overlap", staff_ids: p.avoid_overlap, session: null, dates: [] });
  if (p.avoid_same_session.length) rules.push({ kind: "avoid_same_session", staff_ids: p.avoid_same_session, session: null, dates: [] });
  rules.push(...p.weekly_together.map(group => ({ kind: "together" as const, staff_ids: group.staff_ids, session: group.session, dates: group.dates })));
  const seen = new Set<string>();
  return rules.filter(rule => { const key = JSON.stringify([rule.kind, [...rule.staff_ids].sort(), rule.session, [...rule.dates].sort()]); if (seen.has(key)) return false; seen.add(key); return true; });
}
export type ScheduleLeave = { id: string; staff_id: string; kind: string; status: "pending" | "approved"; dates: string[]; time_zone: string };
export type ContextShift = Pick<Shift, "id" | "staff_id" | "starts_at" | "ends_at" | "session_code"> & { in_store?: boolean };
export function isoDay(date: string): number { return (new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7 + 1; }
export function allowedOn(p: SchedulePreferences, date: string): string[] {
  const override = p.date_overrides.find(d => d.date === date);
  if (override?.session === "off" || (!override && p.off_day === isoDay(date))) return [];
  const day = override ? [override.session] : p.day_sessions[String(isoDay(date))] || p.allowed_sessions;
  return day.filter(s => p.allowed_sessions.includes(s as SessionCode));
}
export function overlaps(a: Pick<Shift, "starts_at" | "ends_at">, b: Pick<Shift, "starts_at" | "ends_at">) {
  return Date.parse(a.starts_at) < Date.parse(b.ends_at) && Date.parse(a.ends_at) > Date.parse(b.starts_at);
}
export function leaveFor(shift: Pick<Shift, "staff_id" | "starts_at" | "ends_at">, leaves: ScheduleLeave[]): ScheduleLeave[] {
  return leaves.filter(l => l.staff_id === shift.staff_id && l.dates.some(date => overlaps(shift, sessionTimes(date, { code: "leave", starts_at: "00:00", ends_at: "00:00" }, l.time_zone))));
}
export function transitionAllowed(previous?: string | null, next?: string | null): boolean {
  if (!previous || !next) return true;
  if (previous === "S5") return next === "S4";
  return previous !== "S4" || !["S1", "S2"].includes(next);
}
export function inferSession(shift: ContextShift, sessions: ScheduleSession[], zone: string): string | null {
  if (shift.session_code) return shift.session_code;
  const day = localTime(shift.starts_at, zone).slice(0, 10);
  return sessions.find(s => { const t = sessionTimes(day, s, zone); return Date.parse(t.starts_at) === Date.parse(shift.starts_at) && Date.parse(t.ends_at) === Date.parse(shift.ends_at); })?.code || null;
}
export function dateRange(from: string, count: number): string[] { return Array.from({ length: count }, (_, i) => addDays(from, i)); }
