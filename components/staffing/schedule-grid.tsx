"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { dateLabel, Icon } from "@/components/dashboard-charts";
import { storeInstant, type StaffingStore } from "@/lib/staffing/model";
import { addDays, mondayOf, scheduleRoleLabels, sessionColor, sessionTimes, timeLabel, type ScheduleSession, type ScheduleWeek } from "@/lib/staffing/schedule";
import type { ScheduleGenerationInput } from "@/lib/staffing/schedule-grid-generation";
import {
  monthStart, scheduleCellKey, scheduleDays, schedulePeriod, type GridStaff, type ScheduleCellChange,
  type ScheduleGridCell, type ScheduleGridData, type ScheduleMonthSummary, type ScheduleView,
} from "@/lib/staffing/schedule-grid";
import { Modal } from "./modal";
import { DetailBreadcrumb } from "../detail-heading";
import { StaffingHeader } from "./navigation";
import { StaffAvatar } from "./staff-avatar";
import styles from "./schedule-grid.module.css";

const views = { weekly: "Weekly", biweekly: "Biweekly", monthly: "Monthly" } as const;
const fullDate = { weekday: "short", day: "numeric", month: "short", year: "numeric" } as const;
const rangeDate = { day: "numeric", month: "short" } as const;
const monthDate = { month: "long", year: "numeric" } as const;
const number = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const monthDisplay = (minutes: number) => number.format(minutes / 60) + " h";
const dayCaption = (day: string) => dateLabel(day, fullDate);
const dateRangeLabel = (from: string, to: string, year = true) => {
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const left = sameMonth ? String(Number(from.slice(8))) : dateLabel(from, year && !sameYear ? { ...rangeDate, year: "numeric" } : rangeDate);
  return left + "–" + dateLabel(to, year ? { ...rangeDate, year: "numeric" } : rangeDate);
};

function colored(code: string, sessions: ScheduleSession[]): CSSProperties {
  const preset = sessions.find(session => session.code === code);
  const color = sessionColor(preset ?? { code }).color;
  return { "--shift-color": color } as CSSProperties;
}

function dayDisplay(cell: ScheduleGridCell | undefined, change: ScheduleCellChange | undefined, data: ScheduleGridData | null) {
  const assigned = cell?.shifts[0];
  if (change?.mode === "clear") return { label: "—", roles: "", code: null };
  if (change?.mode === "off" || (!change && cell?.day_off)) return { label: "Libur", roles: "", code: "Libur" };
  if (!change && (cell?.shifts.length ?? 0) > 1) return { label: cell!.shifts.length + " shifts", roles: "", code: null };
  const code = change ? change.session_code : assigned?.session_code;
  const ids = change?.role_ids ?? assigned?.role_ids;
  const names = change ? change.role_ids.map(id => data?.roles.find(role => role.id === id)?.name
    ?? assigned?.role_names?.[(assigned.role_ids ?? []).indexOf(id)] ?? "") : assigned?.role_names;
  const roles = scheduleRoleLabels(ids, names, data?.role_abbreviations);
  return { label: code || assigned?.label || "—", roles: roles.join("/"), code };
}

function previousOrNext(anchor: string, view: ScheduleView, direction: number) {
  return view === "monthly" ? monthStart(anchor, direction) : addDays(mondayOf(anchor), direction * (view === "weekly" ? 7 : 14));
}

function monthDelta(
  staffId: string, month: string, zone: string, draft: Map<string, ScheduleCellChange>,
  cells: Map<string, ScheduleGridCell>, sessions: ScheduleSession[],
) {
  const start = Date.parse(storeInstant(month + "T00:00", zone));
  const end = Date.parse(storeInstant(monthStart(month, 1) + "T00:00", zone));
  const delta = { shifts: 0, minutes: 0 };
  function accumulate(shift: { starts_at: string; ends_at: string }, direction: number) {
    const from = Date.parse(shift.starts_at);
    const to = Date.parse(shift.ends_at);
    if (from >= start && from < end) delta.shifts += direction;
    delta.minutes += direction * Math.max(0, Math.min(end, to) - Math.max(start, from)) / 60_000;
  }
  for (const [key, edit] of draft) {
    if (edit.staff_id !== staffId) continue;
    const before = cells.get(key)?.shifts[0];
    const preset = sessions.find(session => session.code === edit.session_code);
    if (before) accumulate(before, -1);
    if (edit.mode === "shift") {
      if (before && (before.session_code ?? null) === edit.session_code) accumulate(before, 1);
      else if (preset) accumulate(sessionTimes(edit.day, preset, zone), 1);
    }
  }
  return delta;
}

export function ScheduleGrid({ branch, initialDate }: { branch?: StaffingStore; initialDate: string }) {
  const initialStore = branch?.id ?? "";
  const [view, setView] = useState<ScheduleView>("biweekly");
  const [anchor, setAnchor] = useState(initialDate);
  const [data, setData] = useState<ScheduleGridData | null>(null);
  const [loaded, setLoaded] = useState("");
  const [draft, setDraft] = useState(new Map<string, ScheduleCellChange>());
  const [selection, setSelection] = useState<{ staffId: string; day: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(!!initialStore);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [summary, setSummary] = useState<{ key: string; value?: ScheduleMonthSummary; error?: boolean }>();
  const savingRef = useRef(false);
  const generationRequest = useRef<AbortController | null>(null);
  const requestKey = useRef<{ signature: string; id: string } | undefined>(undefined);
  const dateInput = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLElement>(null);

  const zone = branch?.time_zone || "Asia/Jakarta";
  const { from, to } = schedulePeriod(anchor, view);
  const query = new URLSearchParams({ store: initialStore, from, to }).toString();
  const ready = data !== null && loaded === query;
  const cells = useMemo(() => new Map(data?.cells.map(cell => [scheduleCellKey(cell.staff_id, cell.day), cell])), [data]);
  const selectedStaff = ready && selection ? data.staff.find(staff => staff.id === selection.staffId) : undefined;
  const selectedDay = selectedStaff && selection ? selection.day : "";
  const key = selectedStaff && selectedDay ? scheduleCellKey(selectedStaff.id, selectedDay) : "";
  const cell = cells.get(key);
  const edit = draft.get(key);
  const dirty = draft.size > 0;
  const busy = saving || generating;
  const blocked = busy || loading || !ready;
  const editable = !!selectedStaff?.editable && !cell?.locked && (cell?.shifts.length ?? 0) < 2 && !blocked;
  const month = selectedDay ? monthStart(selectedDay) : "";
  const summaryKey = selectedStaff ? new URLSearchParams({ store: initialStore, staff: selectedStaff.id, month }).toString() : "";
  const stats = summary?.key === summaryKey ? summary : undefined;

  useEffect(() => {
    if (!initialStore) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    fetch("/api/staffing/schedule/grid?" + query, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Schedule could not be loaded.");
        if (controller.signal.aborted) return;
        const next = payload as ScheduleGridData;
        setData(next);
        setLoaded(query);
        setSelection(current => current && current.day >= from && current.day <= to
          && next.staff.some(staff => staff.id === current.staffId) ? current : null);
      })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [initialStore, query, reload, from, to]);

  useEffect(() => () => generationRequest.current?.abort(), []);

  useEffect(() => {
    if (!summaryKey) return;
    const controller = new AbortController();
    fetch("/api/staffing/schedule/grid?" + summaryKey, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Summary unavailable");
        const value = await response.json() as ScheduleMonthSummary;
        if (!controller.signal.aborted) setSummary({ key: summaryKey, value });
      })
      .catch(() => { if (!controller.signal.aborted) setSummary({ key: summaryKey, error: true }); });
    return () => controller.abort();
  }, [summaryKey, reload]);

  useEffect(() => {
    if (!dirty && !busy) return;
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    const onNavigate = (event: Event) => { if (busy || !window.confirm("Discard unsaved schedule changes?")) event.preventDefault(); };
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("spark:navigate", onNavigate);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("spark:navigate", onNavigate);
    };
  }, [dirty, busy]);

  function canLeave() { return !busy && (!dirty || window.confirm("Discard unsaved schedule changes?")); }

  function closeAssignment() {
    grid.current?.querySelector<HTMLButtonElement>('tbody button[aria-pressed="true"]')?.focus({ preventScroll: true });
    setSelection(null);
  }

  function handleAssignmentEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || !selection) return;
    event.stopPropagation();
    closeAssignment();
  }

  function navigate(change: () => void) {
    if (!canLeave()) return;
    setDraft(new Map());
    setSaveError("");
    setNotice("");
    change();
  }

  function changeCell(mode: ScheduleCellChange["mode"], code: string | null, roles: string[]) {
    if (!editable || !selectedStaff || !selectedDay) return;
    const original = cell?.shifts[0];
    const unchanged = (mode === "off" && !!cell?.day_off && !original)
      || (mode === "clear" && !cell?.day_off && !original)
      || (mode === "shift" && original && code === (original.session_code ?? null)
        && roles.length === (original.role_ids?.length ?? 0) && roles.every(role => original.role_ids?.includes(role)));
    setDraft(current => {
      const next = new Map(current);
      if (unchanged) next.delete(key);
      else next.set(key, { day: selectedDay, staff_id: selectedStaff.id, version: cell?.version || "empty", mode, session_code: code, role_ids: roles });
      return next;
    });
    setSaveError("");
    setNotice("");
  }

  async function generate() {
    if (blocked || !data || generationRequest.current || savingRef.current) return;
    const controller = new AbortController();
    generationRequest.current = controller;
    const { signal } = controller;
    setConfirmGenerate(false);
    setGenerating(true);
    setSaveError("");
    setNotice("");
    try {
      const requests = [];
      for (let week = mondayOf(from); week <= to; week = addDays(week, 7)) {
        const params = new URLSearchParams({ store: initialStore, week });
        requests.push(fetch("/api/staffing/schedule?" + params, { signal, cache: "no-store" }).then(async response => {
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Schedule generation data could not be loaded.");
          return result as ScheduleWeek;
        }));
      }
      const weeks = await Promise.all(requests);
      const next = await runGeneration({ from, to, grid: data, weeks, draft }, signal);
      if (signal.aborted) return;
      if (next.size > 1000) throw new Error("This draft exceeds 1,000 changes. Generate a shorter date range.");
      const added = next.size - draft.size;
      setDraft(next);
      setNotice(added ? `${added} draft ${added === 1 ? "shift added" : "shifts added"}. Save schedule to apply the changes.` : "No new shifts could be added in this period.");
    } catch (error) {
      if (!signal.aborted) setSaveError(error instanceof Error ? error.message : "Draft schedule could not be generated.");
    } finally {
      if (!signal.aborted) setGenerating(false);
      controller.abort();
      generationRequest.current = null;
    }
  }

  async function save() {
    if (blocked || !dirty || savingRef.current || generationRequest.current || !data) return;
    const changes = [...draft.values()];
    const signature = JSON.stringify([data.settings_version, changes]);
    if (requestKey.current?.signature !== signature) requestKey.current = { signature, id: crypto.randomUUID() };
    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    setNotice("");
    try {
      const response = await fetch("/api/staffing/schedule/grid", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ store: initialStore, operation_id: requestKey.current.id, settings_version: data.settings_version, changes }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Schedule could not be saved.");
      requestKey.current = undefined;
      setDraft(new Map());
      setLoading(true);
      setLoaded("");
      setReload(value => value + 1);
      setNotice("Schedule saved.");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Schedule could not be saved.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const days = useMemo(() => scheduleDays(from, to), [from, to]);
  const groups: string[][] = [];
  for (const day of days) {
    if (!groups.length || day === mondayOf(day)) groups.push([]);
    groups.at(-1)!.push(day);
  }
  const sessions = data?.sessions ?? [];
  const roleIds = edit?.role_ids ?? cell?.shifts[0]?.role_ids ?? [];
  const activeShift = dayDisplay(cell, edit, data);
  const hasShift = edit ? edit.mode === "shift" : cell?.shifts.length === 1;
  const assignedRoles = cell?.shifts[0]?.role_ids ?? [];
  const retiredRoles = assignedRoles.flatMap((id, index) => data?.roles.some(role => role.id === id) ? [] : [{ id, name: cell?.shifts[0]?.role_names?.[index] ?? "" }]);
  const roles = [...(data?.roles ?? []), ...retiredRoles.filter(role => roleIds.includes(role.id))];
  const metricDelta = stats?.value && selectedStaff ? monthDelta(selectedStaff.id, month, zone, draft, cells, sessions) : { shifts: 0, minutes: 0 };
  const week = mondayOf(selectedDay || from);
  const links = new URLSearchParams({ store: initialStore, week });
  const guardLink = (event: MouseEvent<HTMLAnchorElement>) => { if (!canLeave()) event.preventDefault(); };

  return <main className={styles.page}>
    <StaffingHeader title="Schedule" className={styles.toolbar}>
      <div className={styles.period}>
        <button type="button" aria-label="Previous period" disabled={busy || !branch} onClick={() => navigate(() => setAnchor(previousOrNext(anchor, view, -1)))}><Icon name="chevronLeft" /></button>
        <button type="button" className={styles.rangeButton} disabled={busy || !branch} onClick={() => dateInput.current?.showPicker()}><Icon name="calendar" />{view === "monthly" ? dateLabel(from, monthDate) : dateRangeLabel(from, to)}</button>
        <input ref={dateInput} className={styles.dateInput} type="date" aria-label="Jump to date" value={anchor} disabled={busy || !branch} onChange={event => {
          const date = event.target.value;
          if (date) navigate(() => setAnchor(date));
        }} />
        <button type="button" aria-label="Next period" disabled={busy || !branch} onClick={() => navigate(() => setAnchor(previousOrNext(anchor, view, 1)))}><Icon name="chevronRight" /></button>
      </div>
      <div className={styles.views} role="group" aria-label="Schedule range">
        {(Object.entries(views) as [ScheduleView, string][]).map(([value, label]) => <button key={value} type="button" disabled={busy} aria-pressed={view === value}
          onClick={() => { if (view !== value) navigate(() => setView(value)); }}>{label}</button>)}
      </div>
      <div className={styles.toolbarActions}>
        {dirty && <span className={styles.unsaved}>Unsaved changes</span>}
        {branch && <details className={styles.options}>
          <summary aria-label="Schedule options">···</summary>
          <div>
            <Link onClick={guardLink} href={"/staffing/schedule/edit?" + links}>Detailed planner</Link>
            <Link onClick={guardLink} href={"/staffing/settings?" + new URLSearchParams({ section: "schedule", store: initialStore })}>Shift &amp; role settings</Link>
            <a href={"/api/staffing/schedule/pdf?" + links}>Export week as PDF</a>
            <button type="button" onClick={() => navigate(() => { setLoaded(""); setReload(value => value + 1); })}>Reload schedule</button>
          </div>
        </details>}
        <button type="button" className={styles.generate} disabled={blocked || !data.staff.some(staff => staff.editable)} onClick={() => setConfirmGenerate(true)}>{generating ? "Generating…" : "Generate schedule"}</button>
        <button type="button" className={styles.save} disabled={blocked || !dirty} onClick={() => void save()}>{saving ? "Saving…" : "Save schedule"}</button>
      </div>
    </StaffingHeader>
    {confirmGenerate && <Modal title="Generate schedule"
      description={`A draft schedule from ${dateLabel(from, { ...rangeDate, year: "numeric" })} to ${dateLabel(to, { ...rangeDate, year: "numeric" })} will be generated.`}
      onClose={() => setConfirmGenerate(false)}>
      <div className={styles.confirmActions}>
        <button type="button" className="ops-secondary" onClick={() => setConfirmGenerate(false)}>Cancel</button>
        <button type="button" className="ops-button" onClick={() => void generate()}>Confirm</button>
      </div>
    </Modal>}
    {loadError && <p className="ops-error" role="alert">{loadError} <button type="button" className="ops-link" onClick={() => setReload(value => value + 1)}>Try again</button></p>}
    {saveError && <p className="ops-error" role="alert">{saveError}</p>}
    {notice && <p className="ops-success" role="status">{notice}</p>}

    <div className={`${styles.layout}${selectedStaff ? ` ${styles.layoutWithAssignment}` : ""}`} onKeyDown={handleAssignmentEscape}>
      <section ref={grid} className={styles.grid} aria-label="Schedule roster" aria-busy={loading || busy} tabIndex={0}>
        <table className={styles.table} style={{ "--days": days.length } as CSSProperties}>
          <thead>
            <tr>
              <th rowSpan={2} scope="col" className={styles.name}>Staff Name</th>
              {groups.map(group => <th key={group[0]} colSpan={group.length} scope="colgroup" className={styles.weekGroup}>{group.length > 1 ? dateRangeLabel(group[0], group.at(-1)!, false) : dateLabel(group[0])}</th>)}
            </tr>
            <tr>{days.map(day => <th key={day} scope="col" className={day === selectedDay ? styles.daySelected : undefined} title={dayCaption(day)}>
              <span>{Number(day.slice(-2))}</span><small>{dateLabel(day, { weekday: "short" })}</small>
            </th>)}</tr>
          </thead>
          <tbody>{ready && data.staff.map(staff => <tr key={staff.id}>
            <th scope="row" className={staff.id === selectedStaff?.id ? styles.staffSelected : undefined}>{staff.full_name}</th>
            {days.map(day => {
              const cellKey = scheduleCellKey(staff.id, day);
              const item = dayDisplay(cells.get(cellKey), draft.get(cellKey), data);
              return <td key={day} className={day === mondayOf(day) ? styles.weekStart : undefined}>
                <button type="button" className={item.code ? styles.coloredCell : styles.cell}
                  style={item.code ? colored(item.code, sessions) : undefined}
                  aria-pressed={cellKey === key} title={item.roles ? item.label + " · " + item.roles : item.label}
                  aria-label={staff.full_name + ", " + dayCaption(day) + ", " + (item.label === "—" ? "Unassigned" : item.label) + (item.roles ? ", " + item.roles : "")}
                  onClick={() => setSelection(current => current?.staffId === staff.id && current.day === day ? null : { staffId: staff.id, day })}>
                  <strong>{item.label}</strong>{item.roles && <span className={styles.cellRoles}> · {item.roles}</span>}
                </button>
              </td>;
            })}
          </tr>)}</tbody>
        </table>
        {(!ready || !data.staff.length) && <p className={styles.empty}>
          {!branch ? "No branches are configured for scheduling." : loadError ? "Schedule unavailable." : loading || !ready ? "Loading schedule…" : "No staff are assigned to this branch yet."}
        </p>}
      </section>
      {selectedStaff && <aside className={styles.assignment} aria-label="Selected assignment">
          <ProfileHeading key={selectedStaff.id} staff={selectedStaff} day={selectedDay} onClose={closeAssignment} />
          <div className={styles.metrics} title={"Branch totals for " + dateLabel(month, monthDate)}>
            <div><span>Scheduled this month</span><strong>{stats?.value ? monthDisplay(stats.value.scheduled.minutes + metricDelta.minutes) : "—"}</strong>
              {stats?.value && <small>{stats.value.scheduled.shifts + metricDelta.shifts} shifts</small>}</div>
            <div title="Confirmed attendance with clock-in and clock-out at this branch"><span>Worked this month</span>
              <strong>{stats?.value ? monthDisplay(stats.value.worked.minutes) : "—"}</strong>
              {stats?.value && <small>{stats.value.worked.shifts} shifts</small>}</div>
            {stats?.error && <small role="status">Monthly hours unavailable.</small>}
          </div>
          {cell?.locked && <p className={styles.readOnly}>Attendance has already been started or recorded.</p>}
          {(cell?.shifts.length ?? 0) > 1 && <p className={styles.readOnly}><Link onClick={guardLink} href={"/staffing/schedule/edit?" + links}>Edit split shifts in the detailed planner</Link></p>}
          {!selectedStaff.editable && <p className={styles.readOnly}>This staff schedule is read-only.</p>}
          <section className={styles.field}><h2>Shift</h2>
            <div role="group" aria-label="Shift" className={styles.picks}>
              {sessions.map(preset => <button key={preset.code} type="button" className={styles.shiftOption} style={colored(preset.code, sessions)} aria-pressed={activeShift.code === preset.code}
                title={preset.starts_at + "–" + preset.ends_at} disabled={!editable} onClick={() => changeCell("shift", preset.code, roleIds)}>
                {preset.code}{activeShift.code === preset.code && <Icon name="check" />}
              </button>)}
              <button type="button" className={styles.shiftOption} style={colored("Libur", sessions)} aria-pressed={activeShift.code === "Libur"} disabled={!editable}
                onClick={() => changeCell("off", null, [])}>Libur{activeShift.code === "Libur" && <Icon name="check" />}</button>
            </div>
            {hasShift && cell?.shifts[0] && !activeShift.code && <p className={styles.readOnly}>{timeLabel(cell.shifts[0].starts_at, zone)}–{timeLabel(cell.shifts[0].ends_at, zone)}</p>}
          </section>
          <section className={styles.field}><h2>Roles</h2>
            {roles.length ? <div role="group" aria-label="Roles" className={styles.picks}>{roles.map(role => {
              const selected = roleIds.includes(role.id);
              return <button type="button" className={styles.roleOption} aria-pressed={selected} key={role.id} title={role.name}
                disabled={!editable || !hasShift || (!selected && roleIds.length >= 10)}
                onClick={() => changeCell("shift", activeShift.code || null, selected ? roleIds.filter(id => id !== role.id) : [...roleIds, role.id])}>
                {data?.role_abbreviations?.[role.id] || role.name}{selected && <Icon name="check" />}
              </button>;
            })}</div> : <p className={styles.readOnly}>No roles configured for this branch.</p>}
          </section>
          {editable && activeShift.label !== "—" && <button className={styles.clear} type="button" onClick={() => changeCell("clear", null, [])}>Clear assignment</button>}
      </aside>}
    </div>
  </main>;
}

function ProfileHeading({ staff, day, onClose }: { staff: GridStaff; day: string; onClose: () => void }) {
  const parent = { label: "Schedule", destination: { onBack: onClose } };
  return <>
    <DetailBreadcrumb section="Staffing" parents={[parent]} back={parent} />
    <header className={styles.profile}><StaffAvatar staffId={staff.id} name={staff.full_name} version={staff.photo_version} />
      <div><h2>{staff.full_name}</h2><span>{staff.code}</span></div></header>
    <p className={styles.selectedDate}><Icon name="calendar" /><time dateTime={day}>{dayCaption(day)}</time></p>
  </>;
}

async function runGeneration(input: ScheduleGenerationInput, signal: AbortSignal): Promise<ScheduleGenerationInput["draft"]> {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./schedule-generation.worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      worker.onmessage = (event: MessageEvent<{ draft: ScheduleGenerationInput["draft"] } | { error: string }>) => {
        if ("error" in event.data) reject(new Error(event.data.error));
        else resolve(event.data.draft);
      };
      worker.onerror = () => reject(new Error("Draft schedule could not be generated."));
      worker.postMessage(input);
    });
  } finally {
    worker.terminate();
  }
}
