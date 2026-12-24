"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, useTransition, type CSSProperties, type FormEvent } from "react";
import { dateLabel, Icon } from "@/components/dashboard-charts";
import { attendancePageSize, type AttendanceQueuePage, type AttendanceQueueRow } from "@/lib/staffing/attendance-queue";
import { localTime, type StaffingStore } from "@/lib/staffing/model";
import { addDays, mondayOf, sessionColor, shiftSessionColor, timeLabel, type ScheduleSession } from "@/lib/staffing/schedule";
import { AttendanceDetails } from "./record-lists";
import { Modal } from "./modal";
import { StaffingHeader } from "./navigation";
import styles from "./attendance-queue.module.css";

type View = "pending" | "reviewed";
type Dates = "all" | "today" | "week" | "lastWeek" | { from: string; to: string };
const dateOptions = { all: "All pending", today: "Today", week: "This week", lastWeek: "Last week" } as const;
const workDate = (date: string) => dateLabel(date, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function resolveDates(dates: Dates, today: string) {
  if (typeof dates !== "string") return dates;
  if (dates === "all") return { from: "", to: "" };
  if (dates === "today") return { from: today, to: today };
  const week = mondayOf(today);
  return dates === "lastWeek" ? { from: addDays(week, -7), to: addDays(week, -1) } : { from: week, to: addDays(week, 6) };
}

function AttendanceDates({ dates, today, view, disabled, onChange }: { dates: Dates; today: string; view: View; disabled: boolean; onChange: (dates: Dates) => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState({ from: today, to: today });
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  function select(value: Dates) {
    onChange(value);
    setOpen(false);
    trigger.current?.focus();
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from <= draft.to) select(draft);
  }

  const range = resolveDates(dates, today);
  const singleDay = view === "reviewed" && range.from && range.from === range.to ? range.from : "";
  const label = singleDay ? workDate(singleDay) : typeof dates === "string"
    ? dates === "all" && view === "reviewed" ? "All dates" : dateOptions[dates]
    : dates.from === dates.to ? workDate(dates.from) : `${workDate(dates.from)} – ${workDate(dates.to)}`;
  const options = ["all", "today", "week", "lastWeek"] as const;

  function stepDay(offset: number) {
    const day = addDays(singleDay, offset);
    onChange({ from: day, to: day });
    setOpen(false);
  }

  return <div ref={container} className={singleDay ? `${styles.dateControl} ${styles.daily}` : styles.dateControl}>
    {singleDay && <button type="button" className={styles.dateStep} aria-label="Previous day" disabled={disabled} onClick={() => stepDay(-1)}><Icon name="chevronLeft" /></button>}
    <button ref={trigger} className={styles.dateButton} type="button" disabled={disabled} aria-expanded={open} aria-label={`Attendance dates, ${label}`}
      onClick={() => {
        if (!open) {
          setCustom(typeof dates !== "string");
          const { from, to } = resolveDates(dates, today);
          setDraft({ from: from || today, to: to || today });
        }
        setOpen(!open);
      }}>
      <Icon name="calendar" /><span>{label}</span><Icon name="chevronDown" />
    </button>
    {singleDay && <button type="button" className={styles.dateStep} aria-label="Next day" disabled={disabled} onClick={() => stepDay(1)}><Icon name="chevronRight" /></button>}
    {open && <div className={styles.datePopover}>
      {options.map(option => <button key={option} type="button" aria-pressed={dates === option} onClick={() => select(option)}>
        {option === "all" && view === "reviewed" ? "All dates" : dateOptions[option]}
      </button>)}
      <button type="button" aria-expanded={custom} onClick={() => setCustom(!custom)}>Custom range</button>
      {custom && <form className={styles.customRange} onSubmit={apply}>
        <label>From<input type="date" required value={draft.from} max={draft.to || undefined} onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
        <label>To<input type="date" required value={draft.to} min={draft.from || undefined} onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
        <button type="submit">Apply</button>
      </form>}
    </div>}
  </div>;
}

function attendanceStatus(row: AttendanceQueueRow, now: number) {
  const entered = Date.parse(row.corrected_in_at || row.check_in_at);
  const checkout = row.corrected_out_at || row.check_out_at;
  const scheduledEnd = Date.parse(row.ends_at);
  const statuses: { label: string; tone: "neutral" | "green" | "amber" | "red" }[] = [];
  if (!checkout) {
    const shiftEnd = row.is_unscheduled ? entered + 48 * 60 * 60 * 1000 : scheduledEnd;
    statuses.push(now > shiftEnd ? { label: "Missing clock-out", tone: "red" } : { label: "On duty", tone: "green" });
  }
  if (row.is_unscheduled) {
    statuses.push({ label: "Unscheduled", tone: "amber" });
  } else {
    if (entered > Date.parse(row.starts_at)) statuses.push({ label: "Late clock-in", tone: "amber" });
    if (checkout && Date.parse(checkout) > scheduledEnd) statuses.push({ label: "Late clock-out", tone: "amber" });
  }
  return statuses.length ? statuses : [{ label: "Completed", tone: "neutral" } as const];
}

function ShiftCell({ row, sessions }: { row: AttendanceQueueRow; sessions: ScheduleSession[] }) {
  if (row.is_unscheduled) return <span className={styles.muted}>—</span>;
  const preset = sessions.find(session => session.code === row.session_code);
  const shift = { ...row, session_code: row.session_code };
  const color = row.session_code ? sessionColor(preset || { code: row.session_code, color: null }).color
    : shiftSessionColor(shift, row.time_zone, sessions).color;
  const overnight = localTime(row.ends_at, row.time_zone).slice(0, 10) !== row.work_date;
  return <div className={styles.shift}>
    <span className={styles.shiftBadge} style={{ "--shift-color": color } as CSSProperties}>{row.session_code || row.label}</span>
    <span>{timeLabel(row.starts_at, row.time_zone)}–{timeLabel(row.ends_at, row.time_zone)}{overnight && <small> +1 day</small>}</span>
  </div>;
}

const clockTime = (value: string | null, zone: string) => value ? timeLabel(value, zone) : "—";

export function AttendanceQueue({ stores, initialStore }: { stores: StaffingStore[]; initialStore: string }) {
  const router = useRouter();
  const [changingStore, startStoreChange] = useTransition();
  const [view, setView] = useState<View>("pending");
  const [dates, setDates] = useState<Dates>("all");
  const [order, setOrder] = useState("newest");
  const [query, setQuery] = useState("");
  const [requestedPage, setRequestedPage] = useState(1);
  const [data, setData] = useState<AttendanceQueuePage | null>(null);
  const [loadedQuery, setLoadedQuery] = useState("");
  const [loading, setLoading] = useState(!!initialStore);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [selection, setSelection] = useState<string[]>([]);
  const [opened, setOpened] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [approvalError, setApprovalError] = useState("");
  const [notice, setNotice] = useState("");
  const lastApproval = useRef<{ signature: string; operationId: string } | null>(null);
  const allCheckbox = useRef<HTMLInputElement>(null);
  const approvalInFlight = useRef(false);

  const branch = stores.find(store => store.id === initialStore);
  const today = localTime(new Date(now).toISOString(), branch?.time_zone || "Asia/Jakarta").slice(0, 10);
  const { from, to } = resolveDates(dates, today);
  const params = new URLSearchParams({ store: initialStore, view, order, query: query.trim(), page: String(requestedPage) });
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const request = params.toString();

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!initialStore) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/staffing/attendance?${request}`, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Attendance could not be loaded.");
        if (controller.signal.aborted) return;
        const next = result as AttendanceQueuePage;
        setData(next);
        setLoadedQuery(request);
        setSelection(selected => selected.filter(id => next.rows.some(row => row.id === id && row.can_quick_approve)));
        setOpened(id => id && next.rows.some(row => row.id === id) ? id : null);
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "Attendance could not be loaded.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [initialStore, request, revision]);

  const rows = loadedQuery === request ? data?.rows ?? [] : [];
  const eligible = rows.filter(row => row.can_quick_approve);
  const selectedRows = eligible.filter(row => selection.includes(row.id));
  const allSelected = eligible.length > 0 && selectedRows.length === eligible.length;
  const locked = approving || loading || changingStore;
  const selectedRow = rows.find(row => row.id === opened);
  const page = data?.page ?? 1;
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / attendancePageSize));
  const groups = new Map<string, AttendanceQueueRow[]>();
  for (const row of rows) {
    const group = groups.get(row.work_date);
    if (group) group.push(row);
    else groups.set(row.work_date, [row]);
  }

  useEffect(() => {
    if (allCheckbox.current) allCheckbox.current.indeterminate = !allSelected && selectedRows.length > 0;
  }, [allSelected, selectedRows.length, view]);

  function resetList() {
    setRequestedPage(1);
    setSelection([]);
    setApprovalError("");
    setNotice("");
  }

  function switchView(next: View) {
    if (next === view) return;
    resetList();
    setDates(next === "pending" ? "all" : "today");
    setView(next);
  }

  function changePage(next: number) {
    setSelection([]);
    setRequestedPage(next);
  }

  async function approve(records: AttendanceQueueRow[]) {
    if (locked || approvalInFlight.current || !records.length) return;
    const rows = records.map(row => ({ id: row.id, version: row.review_version }));
    const signature = JSON.stringify(rows);
    if (lastApproval.current?.signature !== signature) lastApproval.current = { signature, operationId: crypto.randomUUID() };
    approvalInFlight.current = true;
    setApproving(true);
    setApprovalError("");
    setNotice("");
    try {
      const response = await fetch("/api/staffing/attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ store: initialStore, operationId: lastApproval.current.operationId, rows }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409 || response.status === 400) {
          setSelection([]);
          setRevision(value => value + 1);
        }
        throw new Error(result.error || "Attendance could not be approved.");
      }
      lastApproval.current = null;
      setSelection(current => current.filter(id => !records.some(row => row.id === id)));
      setLoading(true);
      setRevision(value => value + 1);
      setNotice(result.approved === 1 ? "1 attendance record approved." : `${result.approved} attendance records approved.`);
    } catch (error) {
      setApprovalError(error instanceof Error ? error.message : "Attendance could not be approved.");
    } finally {
      approvalInFlight.current = false;
      setApproving(false);
    }
  }

  return <main className={styles.page}>
    <StaffingHeader title="Attendance" className={styles.heading} headingClassName={styles.headingTitle}>
      <label className={styles.search}><Icon name="search" /><input type="search" aria-label="Search staff names" placeholder="Search staff names…" maxLength={160} disabled={approving} value={query}
        onChange={event => { resetList(); setQuery(event.target.value); }} /></label>
      <div className={styles.filters}>
        <select className={styles.branch} aria-label="Branch" value={initialStore} disabled={approving || changingStore || !stores.length} onChange={event => {
          const next = event.target.value;
          startStoreChange(() => router.replace(`/staffing/attendance?store=${encodeURIComponent(next)}`, { scroll: false }));
        }}>
          {!stores.length && <option value="">No branches available</option>}
          {stores.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}
        </select>
        <AttendanceDates key={view} dates={dates} today={today} view={view} disabled={approving} onChange={next => { if (!approving) { resetList(); setDates(next); } }} />
        <select aria-label="Sort attendance" disabled={approving} value={order} onChange={event => { resetList(); setOrder(event.target.value); }}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
        </select>
      </div>
    </StaffingHeader>
    <div className={styles.tabs} role="group" aria-label="Attendance views">
      <button type="button" disabled={approving} aria-pressed={view === "pending"} onClick={() => switchView("pending")}>To Review{data && <span>{data.pendingCount}</span>}</button>
      <button type="button" disabled={approving} aria-pressed={view === "reviewed"} onClick={() => switchView("reviewed")}>Reviewed</button>
    </div>

    {loadError && <p className={styles.error} role="alert">{loadError} <button type="button" onClick={() => setRevision(value => value + 1)}>Try again</button></p>}
    {approvalError && <p className={styles.error} role="alert">{approvalError}</p>}
    <section className={styles.card} aria-label={view === "pending" ? "Attendance to review" : "Reviewed attendance"} aria-busy={loading || approving}>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr>
            {view === "pending" && <th className={styles.checkboxCell} scope="col"><input ref={allCheckbox} type="checkbox" aria-label="Select all eligible records on this page"
              checked={allSelected} disabled={locked || !eligible.length} onChange={() => setSelection(allSelected ? [] : eligible.map(row => row.id))} /></th>}
            <th scope="col">Staff Name</th><th scope="col">Shift &amp; Schedule</th><th scope="col">Clock In</th><th scope="col">Clock Out</th>
            <th scope="col">Attendance Status</th><th scope="col" className={styles.actionsHeading}>Actions</th>
          </tr></thead>
          {[...groups].map(([date, entries]) => <tbody key={date}>
            <tr className={styles.dateRow}><th scope="rowgroup" colSpan={view === "pending" ? 7 : 6}><time dateTime={date}>{workDate(date)}</time></th></tr>
            {entries.map(row => {
              const selected = selection.includes(row.id);
              return <tr key={row.id} className={selected ? styles.selectedRow : undefined}>
                {view === "pending" && <td className={styles.checkboxCell}><input type="checkbox" aria-label={`Select ${row.full_name}`} checked={selected} disabled={locked || !row.can_quick_approve}
                  onChange={() => setSelection(current => selected ? current.filter(id => id !== row.id) : [...current, row.id])} /></td>}
                <th scope="row" className={styles.staff}><strong>{row.full_name}</strong><small>{[row.staff_code, ...(row.role_names || [])].filter(Boolean).join(" · ")}</small></th>
                <td><ShiftCell row={row} sessions={data?.sessions ?? []} /></td>
                <td>{clockTime(row.corrected_in_at || row.check_in_at, row.time_zone)}</td>
                <td>{clockTime(row.corrected_out_at || row.check_out_at, row.time_zone)}</td>
                <td><div className={styles.statuses}>{attendanceStatus(row, now).map(status => <span key={status.label}><i aria-hidden="true" className={styles[status.tone]} />{status.label}</span>)}</div></td>
                <td><div className={styles.actions}>
                  {view === "reviewed" && <span className={row.verification_state === "confirmed" ? styles.approved : styles.rejected}>{row.verification_state === "confirmed" ? "Approved" : "Rejected"}</span>}
                  <button type="button" className={styles.reviewButton} aria-label={`${view === "pending" ? "Review" : "View"} attendance for ${row.full_name}`} disabled={locked} onClick={() => setOpened(row.id)}>{view === "pending" ? "Review" : "Details"}</button>
                  {view === "pending" && <button type="button" className={styles.approveButton} aria-label={`Approve attendance for ${row.full_name}`} title={row.can_quick_approve ? "Approve attendance" : "Open Review to resolve this attendance"}
                    disabled={locked || !row.can_quick_approve} onClick={() => void approve([row])}><Icon name="check" /></button>}
                </div></td>
              </tr>;
            })}
          </tbody>)}
          {!rows.length && <tbody><tr><td colSpan={view === "pending" ? 7 : 6} className={styles.empty}>
            {!initialStore ? "You have no branches assigned." : loadError ? "Attendance is unavailable." : loading || loadedQuery !== request ? "Loading attendance…"
              : query.trim() ? "No staff match your search." : view === "pending" ? "No attendance to review for these dates." : "No reviewed attendance for these dates."}
          </td></tr></tbody>}
        </table>
      </div>
      <footer className={styles.footer}>
        <div className={styles.selection}>
          {view === "pending" && selectedRows.length > 0 && <Fragment><span>{selectedRows.length} selected</span><button type="button" className={styles.approveButton} disabled={locked} onClick={() => void approve(selectedRows)}><Icon name="check" />{approving ? "Approving…" : "Approve selected"}</button></Fragment>}
          {notice && <span role="status" className={styles.approved}>{notice}</span>}
        </div>
        <div className={styles.pagination}>
          <span>{rows.length ? `${(page - 1) * attendancePageSize + 1}–${(page - 1) * attendancePageSize + rows.length} / ${total}` : "0 / 0"}</span>
          <div><button type="button" aria-label="Previous page" disabled={locked || page <= 1} onClick={() => changePage(page - 1)}><Icon name="chevronLeft" /></button>
            <button type="button" aria-label="Next page" disabled={locked || page >= totalPages} onClick={() => changePage(page + 1)}><Icon name="chevronRight" /></button></div>
        </div>
      </footer>
    </section>

    {selectedRow && <Modal title={selectedRow.full_name} location={{ section: "Staffing", parent: "Attendance" }} description={selectedRow.store_name} wide onClose={() => setOpened(null)}>
      <AttendanceDetails session={selectedRow} onChanged={() => setRevision(value => value + 1)} />
    </Modal>}
  </main>;
}
