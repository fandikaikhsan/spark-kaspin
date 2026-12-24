import { localTime, type Staff } from "./model";
import { addDays, sessionTimes, type PlanShift, type ScheduleSession, type ScheduleWeek } from "./schedule";
import { allowedOn, colleagueRules, dateRange, inferSession, leaveFor, overlaps, schedulePreferences, transitionAllowed, type ColleagueRule, type ContextShift, type SchedulePreferences } from "./schedule-preferences";
export type PlanningIssue = { code: string; message: string; level: "warning" | "error"; staff_id?: string; date?: string };
export type Coverage = { date: string; session: string; count: number; target: number; men: number; menTarget: number };
export type GenerationResult = { shifts: PlanShift[]; issues: PlanningIssue[]; coverage: Coverage[]; added: number };
type Row = ContextShift & { store_id?: string };
type Pattern = { rows: PlanShift[]; run: number; previous: string | null; work: number; morning: number; score: number; sessions: number[] };
const dateCache = new WeakMap<Row, Map<string, string>>();
const preferenceCache = new WeakMap<Staff, SchedulePreferences>();
function preferencesOf(staff: Staff) { let value = preferenceCache.get(staff); if (!value) { value = schedulePreferences(staff.schedule_preferences); preferenceCache.set(staff, value); } return value; }
function dateOf(s: Row, zone: string): string { let zones = dateCache.get(s); if (!zones) { zones = new Map(); dateCache.set(s, zones); } let date = zones.get(zone); if (!date) { date = localTime(s.starts_at, zone).slice(0, 10); zones.set(zone, date); } return date; }
function immutableRows(data: ScheduleWeek, draft: PlanShift[]): Row[] {
  const end = addDays(data.week_start, 7), ids = new Set(draft.map(s => s.id));
  const context: Row[] = data.context || data.busy;
  return [...draft, ...context.filter(s => !ids.has(s.id) && !(s.in_store === true && dateOf(s, data.store.time_zone) >= data.week_start && dateOf(s, data.store.time_zone) < end))];
}
const colleagueCache = new WeakMap<Staff, ColleagueRule[]>();
const pairRuleCache = new WeakMap<Staff, Map<string, ColleagueRule[]>>();
const windowCache = new WeakMap<ColleagueRule, Map<string, { starts_at: string; ends_at: string }[]>>();
function rulesOf(staff: Staff) { let rules = colleagueCache.get(staff); if (!rules) { rules = colleagueRules(preferencesOf(staff)); colleagueCache.set(staff, rules); } return rules; }
function pairRules(a: Staff, b: Staff | undefined, otherId: string) {
  let peers = pairRuleCache.get(a); if (!peers) { peers = new Map(); pairRuleCache.set(a, peers); }
  let rules = peers.get(otherId);
  if (!rules) { rules = [...rulesOf(a).filter(r => r.kind !== "together" && r.staff_ids.includes(otherId)), ...(b ? rulesOf(b).filter(r => r.kind !== "together" && r.staff_ids.includes(a.id)) : [])]; peers.set(otherId, rules); }
  return rules;
}
function overlapOnRuleDates(rule: ColleagueRule, a: Row, b: Row, zone: string) {
  if (!overlaps(a, b)) return false;
  if (!rule.dates.length) return true;
  let zones = windowCache.get(rule); if (!zones) { zones = new Map(); windowCache.set(rule, zones); }
  let windows = zones.get(zone); if (!windows) { windows = rule.dates.map(date => sessionTimes(date, { code: "day", starts_at: "00:00", ends_at: "00:00" }, zone)); zones.set(zone, windows); }
  const intersection = { starts_at: new Date(Math.max(Date.parse(a.starts_at), Date.parse(b.starts_at))).toISOString(), ends_at: new Date(Math.min(Date.parse(a.ends_at), Date.parse(b.ends_at))).toISOString() };
  return windows.some(window => overlaps(intersection, window));
}
function pairConflict(candidate: Row, staff: Staff, rows: Row[], byId: Map<string, Staff>, sessions: ScheduleSession[], zone: string, store: string): boolean {
  return rows.some(other => other.staff_id !== staff.id && pairRules(staff, byId.get(other.staff_id), other.staff_id).some(rule => {
    if (rule.kind === "avoid_overlap") return overlapOnRuleDates(rule, candidate, other, zone);
    const date = dateOf(candidate, zone);
    return rule.kind === "avoid_same_session" && (!rule.dates.length || rule.dates.includes(date)) && other.in_store !== false && (!other.store_id || other.store_id === store) && date === dateOf(other, zone) && !!inferSession(candidate, sessions, zone) && inferSession(candidate, sessions, zone) === inferSession(other, sessions, zone);
  }));
}
function groupsFor(staff: Staff[], week: string) {
  const output: { ids: string[]; session: string; dates: string[] }[] = [], seen = new Set<string>();
  for (const person of staff) for (const group of rulesOf(person).filter(r => r.kind === "together")) {
    if (!group.session) continue;
    const ids = [...new Set([person.id, ...group.staff_ids])].sort();
    const dates = group.dates.filter(d => d >= week && d < addDays(week, 7));
    if (group.dates.length && !dates.length) continue;
    const key = JSON.stringify([ids, group.session, dates]);
    if (!seen.has(key)) { seen.add(key); output.push({ ids, session: group.session, dates }); }
  }
  return output;
}
function datesForMonth(week: string) { return [...new Set(dateRange(week, 7).map(date => date.slice(0, 7)))]; }
function targets(sessions: ScheduleSession[], total: number): number[] {
  const manual = sessions.reduce((n, s) => n + (s.headcount ?? s.default_headcount ?? 0), 0), automatic = sessions.filter(s => s.headcount == null && s.default_headcount == null).length;
  let remainder = Math.max(0, total - manual);
  return sessions.map(s => { if (s.headcount != null || s.default_headcount != null) return s.headcount ?? s.default_headcount!; const count = Math.floor(Math.max(0, total - manual) / Math.max(1, automatic)) + (remainder % Math.max(1, automatic) > 0 ? 1 : 0); if (remainder % Math.max(1, automatic) > 0) remainder--; return count; });
}
export function inspectSchedule(data: ScheduleWeek, draft: PlanShift[], selectedStaff = data.staff): { issues: PlanningIssue[]; coverage: Coverage[] } {
  const zone = data.store.time_zone, week = data.week_start, end = addDays(week, 7), rows = immutableRows(data, draft), sessions = data.sessions || [], byId = new Map(data.staff.map(s => [s.id, s]));
  const issues: PlanningIssue[] = [], seen = new Set<string>();
  const issue = (x: PlanningIssue) => { const key = [x.code, x.staff_id, x.date, x.message].join("/"); if (!seen.has(key)) { seen.add(key); issues.push(x); } };
  for (const person of selectedStaff) {
    const own = rows.filter(s => s.staff_id === person.id), p = schedulePreferences(person.schedule_preferences);
    const days = new Map<string, Row[]>(); for (const row of own) { const d = dateOf(row, zone); days.set(d, [...(days.get(d) || []), row]); }
    let run = 0, previous: string | null = null;
    for (const date of dateRange(addDays(week, -6), 19)) {
      const shifts = days.get(date) || [], code = shifts.length ? inferSession(shifts[0], sessions, zone) : null;
      if (shifts.length) {
        run++;
        if (date >= week && date < end) {
          if (!transitionAllowed(previous, code)) issue({ code: "transition", staff_id: person.id, date, level: "error", message: `${person.full_name}: transisi ${previous} → ${code} pada ${date}.` });
          if (run > 6) issue({ code: "rest", staff_id: person.id, date, level: "error", message: `${person.full_name}: lebih dari 6 hari kerja berurutan (${date}).` });
        } else if (date >= end && run > 6 && addDays(date, -run + 1) < end) issue({ code: "rest", staff_id: person.id, date, level: "error", message: `${person.full_name}: jadwal menyambung lebih dari 6 hari ke minggu berikutnya.` });
      } else run = 0;
      if (date === end && shifts.length && !transitionAllowed(previous, code)) issue({ code: "transition", staff_id: person.id, date, level: "error", message: `${person.full_name}: transisi ${previous} → ${code} ke minggu berikutnya.` });
      previous = code;
    }
    const work = [...days.keys()].filter(d => d >= week && d < end).length;
    if (work < 6) issue({ code: "unfilled", staff_id: person.id, level: "warning", message: `${person.full_name}: ${work}/6 hari terjadwal.` });
    if (Object.keys(p.session_weights).length) {
      const months = new Map<string, { total: number; counts: Record<string, number> }>();
      for (const [date, entries] of days) {
        if (!datesForMonth(week).includes(date.slice(0, 7))) continue;
        const month = months.get(date.slice(0, 7)) || { total: 0, counts: {} }, code = inferSession(entries[0], sessions, zone);
        month.total++; if (code) month.counts[code] = (month.counts[code] || 0) + 1; months.set(date.slice(0, 7), month);
      }
      for (const [month, counts] of months) {
        const unmet = Object.entries(p.session_weights).filter(([code, percent]) => { const target = counts.total * (percent || 0) / 100, actual = counts.counts[code] || 0; return actual < Math.floor(target + 1e-7) || actual > Math.ceil(target - 1e-7); });
        if (unmet.length) issue({ code: "preference_target", staff_id: person.id, level: "warning", message: `${person.full_name}: bobot sesi ${month} belum tercapai (${unmet.map(([code, percent]) => `${code} ${counts.counts[code] || 0}/${counts.total}, target ${percent}%`).join("; ")}).` });
      }
    } else if (p.morning_percent != null) {
      const months = new Map<string, { total: number; morning: number }>();
      for (const [date, entries] of days) {
        if (!datesForMonth(week).includes(date.slice(0, 7))) continue;
        const month = months.get(date.slice(0, 7)) || { total: 0, morning: 0 };
        month.total++; if (entries.some(row => ["S1", "S2"].includes(inferSession(row, sessions, zone) || ""))) month.morning++; months.set(date.slice(0, 7), month);
      }
      for (const [month, counts] of months) if (Math.abs(counts.morning - counts.total * p.morning_percent / 100) > 0.51) issue({ code: "preference_target", staff_id: person.id, level: "warning", message: `${person.full_name}: pagi ${counts.morning}/${counts.total} hari (${month}), target ${p.morning_percent}%.` });
    }
    for (const override of p.date_overrides.filter(d => d.date >= week && d.date < end && d.session !== "off")) if (!(days.get(override.date) || []).some(s => inferSession(s, sessions, zone) === override.session)) issue({ code: "date_required", staff_id: person.id, date: override.date, level: "warning", message: `${person.full_name}: ${override.session} pada ${override.date} belum terisi.` });
    for (const shift of draft.filter(s => s.staff_id === person.id)) {
      const date = dateOf(shift, zone);
      const code = inferSession(shift, sessions, zone), allowed = allowedOn(p, date);
      if (date >= week && date < end && (!allowed.length || (code && !allowed.includes(code)))) issue({ code: "preference", staff_id: person.id, date, level: "error", message: `${person.full_name}: ${date} di luar preferensi jadwal.` });
      if (pairConflict(shift, person, rows.filter(r => r.id !== shift.id), byId, sessions, zone, data.store.id)) issue({ code: "separation", staff_id: person.id, date, level: "error", message: `${person.full_name}: aturan pemisahan rekan pada ${date} belum terpenuhi.` });
      if (own.some(other => other.id !== shift.id && overlaps(shift, other))) issue({ code: "overlap", staff_id: person.id, date, level: "error", message: `${person.full_name}: penugasan bertabrakan pada ${date}.` });
      for (const leave of leaveFor(shift, data.leave || [])) issue({ code: "leave", staff_id: person.id, date, level: leave.status === "approved" ? "error" : "warning", message: `${person.full_name}: ${leave.kind === "sick" ? "sakit" : "izin"} ${leave.status === "approved" ? "disetujui" : "menunggu"} (${leave.dates.join(", ")}) bertabrakan dengan shift ${date}.` });
    }
  }
  const selectedIds = new Set(selectedStaff.map(person => person.id));
  for (const group of groupsFor(data.staff, week).filter(group => group.ids.some(id => selectedIds.has(id)))) {
    const meetings = dateRange(week, 7).filter(date => group.ids.every(id => rows.some(s => s.staff_id === id && s.in_store !== false && (!s.store_id || s.store_id === data.store.id) && dateOf(s, zone) === date && inferSession(s, sessions, zone) === group.session)));
    if (group.dates.length ? group.dates.some(d => !meetings.includes(d)) : !meetings.length) issue({ code: "together", level: "warning", message: `Sesi bersama ${group.session}: ${group.ids.map(id => byId.get(id)?.full_name || "Staff di luar daftar").join(", ")} belum terpenuhi${group.dates.length ? ` (${group.dates.join(", ")})` : " minggu ini"}.` });
  }
  const coverage: Coverage[] = [];
  for (const date of dateRange(week, 7)) {
    const dayRows = draft.filter(s => dateOf(s, zone) === date), goal = targets(sessions, dayRows.length);
    sessions.forEach((session, index) => {
      const own = dayRows.filter(s => inferSession(s, sessions, zone) === session.code), men = own.filter(s => byId.get(s.staff_id)?.gender === "pria").length;
      coverage.push({ date, session: session.code, count: own.length, target: goal[index], men, menTarget: Math.min(goal[index], session.male_headcount ?? 1) });
    });
  }
  const shortages = coverage.filter(c => c.count < c.target), excess = coverage.filter(c => c.count > c.target), noMen = coverage.filter(c => c.men < c.menTarget);
  if (shortages.length) issue({ code: "coverage", level: "warning", message: `${shortages.length} sesi di bawah target staff (${shortages.slice(0, 4).map(c => `${c.date.slice(5)} ${c.session} ${c.count}/${c.target}`).join(", ")}${shortages.length > 4 ? ", …" : ""}).` });
  if (excess.length) issue({ code: "coverage", level: "warning", message: `${excess.length} sesi di atas target staff.` });
  if (noMen.length) issue({ code: "male_coverage", level: "warning", message: `${noMen.length} sesi belum memenuhi target staff pria.` });
  if (selectedStaff.some(s => !s.gender)) issue({ code: "gender", level: "warning", message: "Lengkapi gender staff untuk pemerataan pria per sesi." });
  return { issues, coverage };
}

/** Bounded beam search + randomized restarts. Never modifies existing cards.
 * Hard constraints prune patterns; coverage and gender are optimization goals.
 * An infeasible roster returns a partial draft with explicit unmet-rule reports.
 */
export function generateSchedule(data: ScheduleWeek, draft: PlanShift[], selectedStaff = data.staff, random: () => number = Math.random,
  canAssign: (staffId: string, date: string) => boolean = () => true): GenerationResult {
  const sessions = data.sessions || [], week = data.week_start, zone = data.store.time_zone, dates = dateRange(week, 7), end = addDays(week, 7);
  const staff = selectedStaff.filter(s => s.active), selectedIds = new Set(staff.map(person => person.id)), immutable = immutableRows(data, draft), byId = new Map(data.staff.map(s => [s.id, s]));
  if (!sessions.length || !staff.length) return { shifts: [...draft], ...inspectSchedule(data, draft, staff), added: 0 };
  const cache = new Map<string, PlanShift | null>();
  function candidate(person: Staff, date: string, session: ScheduleSession): PlanShift | null {
    if (!canAssign(person.id, date)) return null;
    const key = `${person.id}/${date}/${session.code}`; if (cache.has(key)) return cache.get(key)!;
    const row: PlanShift = { id: `draft-${crypto.randomUUID()}`, staff_id: person.id, store_id: data.store.id, full_name: person.full_name, label: "Shift", ...sessionTimes(date, session, zone), session_code: session.code, session_start: session.starts_at, session_end: session.ends_at, role_ids: [], role_names: [], persisted: false, editable: true, locked: false };
    const valid = allowedOn(preferencesOf(person), date).includes(session.code) && !immutable.some(s => s.staff_id === person.id && overlaps(row, s)) && !leaveFor(row, data.leave || []).some(l => l.status === "approved") && !pairConflict(row, person, immutable, byId, sessions, zone, data.store.id);
    cache.set(key, valid ? row : null); return valid ? row : null;
  }
  function patterns(person: Staff, forced: Map<string, string>): PlanShift[][] {
    const p = schedulePreferences(person.schedule_preferences), own = immutable.filter(s => s.staff_id === person.id), days = new Map(own.map(s => [dateOf(s, zone), s]));
    let initialRun = 0; for (let d = addDays(week, -1); days.has(d) && initialRun < 7; d = addDays(d, -1)) initialRun++;
    const before = days.get(addDays(week, -1));
    let beam: Pattern[] = [{ rows: [], run: initialRun, previous: before ? inferSession(before, sessions, zone) : null, work: 0, morning: 0, score: 0, sessions: [0, 0, 0, 0, 0] }];
    const monthRows = own.filter(s => dateOf(s, zone).slice(0, 7) === week.slice(0, 7) && (dateOf(s, zone) < week || dateOf(s, zone) >= end));
    const monthMorning = monthRows.filter(s => ["S1", "S2"].includes(inferSession(s, sessions, zone) || "")).length;
    for (const date of dates) {
      const override = p.date_overrides.find(d => d.date === date && d.session !== "off");
      const fixed = days.get(date), force = forced.get(date) || (canAssign(person.id, date) ? override?.session : undefined), available = sessions.map(s => candidate(person, date, s)).filter((s): s is PlanShift => !!s && (!force || s.session_code === force));
      const choices: (PlanShift | Row | null)[] = fixed ? [fixed] : force ? available : [...available, null];
      const next: Pattern[] = [];
      for (const state of beam) for (const choice of choices) {
        const code = choice ? inferSession(choice, sessions, zone) : null;
        if (force && code !== force) continue;
        if (choice && (state.work >= 6 || state.run >= 6 || !transitionAllowed(state.previous, code))) continue;
        if (choice && state.rows.some(s => overlaps(s, choice))) continue;
        const morning = state.morning + (code && ["S1", "S2"].includes(code) ? 1 : 0), work = state.work + (choice ? 1 : 0);
        const preference = choice && p.preferred_sessions.length && !p.preferred_sessions.includes(code as never) ? 2 : 0;
        const counts = [...state.sessions]; if (code && /^S[1-5]$/.test(code)) counts[Number(code.slice(1)) - 1]++;
        const weighted = Object.entries(p.session_weights).reduce((n, [key, weight]) => n + Math.abs(counts[Number(key.slice(1)) - 1] - work * (weight || 0) / 100), 0) * 0.3;
        const ratio = Object.keys(p.session_weights).length || p.morning_percent == null ? 0 : Math.abs(monthMorning + morning - (monthRows.length + work) * p.morning_percent / 100) * 0.4;
        next.push({ rows: choice && !fixed ? [...state.rows, choice as PlanShift] : state.rows, run: choice ? state.run + 1 : 0, previous: code, work, morning, sessions: counts, score: state.score + preference + ratio + weighted + random() * 0.6 - (choice ? 12 : 0) });
      }
      // Preserve diverse endings and morning proportions instead of converging
      // on one sequence before evaluating branch coverage and colleague rules.
      next.sort((a, b) => a.score - b.score);
      const buckets = new Map<string, number>();
      beam = next.filter(s => { const key = `${s.previous}/${s.work}/${Object.keys(p.session_weights).length ? s.sessions.join(",") : s.morning}/${s.run}`; const n = buckets.get(key) || 0; buckets.set(key, n + 1); return n < 5; }).slice(0, 220);
      if (!beam.length) return [[]];
    }
    const valid = beam.filter(state => {
      let run = state.run, previous = state.previous;
      for (const date of dateRange(end, 6)) {
        const next = days.get(date), code = next ? inferSession(next, sessions, zone) : null;
        if (next && (++run > 6 || !transitionAllowed(previous, code))) return false;
        if (!next) run = 0; previous = code;
      }
      return true;
    });
    const max = Math.max(0, ...valid.map(s => s.work));
    return valid.filter(s => s.work === max).slice(0, 150).map(s => s.rows);
  }
  function personalCost(person: Staff, rows: Row[]): number {
    const p = preferencesOf(person), months = new Map<string, { total: number; morning: number; counts: Record<string, number> }>();
    let cost = 0; const seen = new Set<string>();
    for (const row of rows) {
      const date = dateOf(row, zone), code = inferSession(row, sessions, zone);
      if (row.staff_id !== person.id || seen.has(date)) continue;
      seen.add(date);
      if (p.preferred_sessions.length && !p.preferred_sessions.includes(code as never)) cost += 15;
      const key = date.slice(0, 7), month = months.get(key) || { total: 0, morning: 0, counts: {} };
      month.total++; if (code) month.counts[code] = (month.counts[code] || 0) + 1; if (code && ["S1", "S2"].includes(code)) month.morning++; months.set(key, month);
    }
    if (Object.keys(p.session_weights).length) for (const month of months.values()) cost += Object.entries(p.session_weights).reduce((n, [code, weight]) => n + Math.abs((month.counts[code] || 0) - month.total * (weight || 0) / 100), 0) * 40;
    else if (p.morning_percent != null) for (const month of months.values()) cost += Math.abs(month.morning - month.total * p.morning_percent / 100) * 80;
    return cost;
  }
  function objective(shifts: PlanShift[]): number {
    const report = inspectSchedule(data, shifts, staff);
    const missing = staff.reduce((n, person) => n + Math.max(0, 6 - new Set(immutableRows(data, shifts).filter(s => s.staff_id === person.id && dateOf(s, zone) >= week && dateOf(s, zone) < end).map(s => dateOf(s, zone))).size), 0);
    const personal = staff.reduce((n, person) => n + personalCost(person, immutableRows(data, shifts)), 0);
    return personal + missing * 10000 + report.issues.filter(i => i.level === "error").length * 100000 + report.issues.filter(i => i.code === "together").length * 50000 + report.coverage.reduce((n, c) => n + (c.count - c.target) ** 2 * 12 + Math.max(0, c.menTarget - c.men) * 10, 0);
  }
  let best = [...draft], bestScore = Infinity;
  for (let attempt = 0; attempt < 4; attempt++) {
    const forced = new Map(staff.map(s => [s.id, new Map<string, string>()]));
    for (const group of groupsFor(data.staff, week).filter(group => group.ids.some(id => selectedIds.has(id))).sort((a, b) => b.ids.length - a.ids.length)) {
      const possible = (group.dates.length ? group.dates : [...dates].sort(() => random() - 0.5)).filter(date => group.ids.every(id => {
        const person = byId.get(id), fixed = immutable.find(s => s.staff_id === id && dateOf(s, zone) === date);
        const previous = forced.get(id)?.get(date);
        return person && (selectedIds.has(id) || !!fixed) && (!previous || previous === group.session) && (fixed ? fixed.in_store !== false && inferSession(fixed, sessions, zone) === group.session : !!sessions.find(s => s.code === group.session && candidate(person, date, s)));
      }));
      for (const date of group.dates.length ? possible : possible.slice(0, 1)) for (const id of group.ids) forced.get(id)?.set(date, group.session);
    }
    const pools = staff.map(person => ({ person, patterns: patterns(person, forced.get(person.id)!) }));
    for (let restart = 0; restart < 5; restart++) {
      let output = [...draft];
      const counts = Array.from({ length: 7 }, () => sessions.map(() => 0)), men = counts.map(r => r.map(() => 0));
      const addCounts = (s: PlanShift, delta: number) => { const day = dates.indexOf(dateOf(s, zone)), index = sessions.findIndex(x => x.code === inferSession(s, sessions, zone)); if (day >= 0 && index >= 0) { counts[day][index] += delta; if (byId.get(s.staff_id)?.gender === "pria") men[day][index] += delta; } };
      output.forEach(s => addCounts(s, 1));
      const ordered = [...pools].map(pool => ({ ...pool, order: pool.patterns.length + random() * (restart ? 180 : 1) - (forced.get(pool.person.id)!.size ? 1000 : 0) } )).sort((a, b) => a.order - b.order);
      for (const pool of ordered) {
        const existing = immutableRows(data, output);
        const own = existing.filter(row => row.staff_id === pool.person.id), initialPersonal = personalCost(pool.person, own);
        const peerAssignments = existing.filter(row => row.staff_id !== pool.person.id && pairRules(pool.person, byId.get(row.staff_id), row.staff_id).length);
        let chosen: PlanShift[] = [], value = Infinity;
        for (const pattern of pool.patterns) {
          const compatible = peerAssignments.length ? pattern.filter(s => !pairConflict(s, pool.person, peerAssignments, byId, sessions, zone, data.store.id)) : pattern;
          let score = (pattern.length - compatible.length) * 10000;
          for (const row of compatible) {
            const day = dates.indexOf(dateOf(row, zone)), index = sessions.findIndex(s => s.code === row.session_code), target = sessions[index].headcount ?? sessions[index].default_headcount ?? staff.length * 6 / 35;
            score += ((counts[day][index] + 1 - target) ** 2 - (counts[day][index] - target) ** 2) * 12;
            if (pool.person.gender === "pria" && men[day][index] < Math.min(target, sessions[index].male_headcount ?? 1)) score -= 22;
          }
          score += personalCost(pool.person, [...own, ...compatible]) - initialPersonal;
          score += random();
          if (score < value) { value = score; chosen = compatible; }
        }
        output = [...output, ...chosen]; chosen.forEach(s => addCounts(s, 1));
      }
      const score = objective(output); if (score < bestScore) { bestScore = score; best = output; }
    }
  }
  const report = inspectSchedule(data, best, staff);
  return { shifts: best, ...report, added: best.length - draft.length };
}
