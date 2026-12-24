"use client";

import { DetailHeading } from "../detail-heading";
import table from "../items.module.css";
import { storeZoneLabel } from "@/lib/store-timezone";
import { ArrowIcon, Modal } from "./modal";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type FormEvent, type MouseEventHandler } from "react";
import { localTime, storeInstant, type StaffingStore, type Staff } from "@/lib/staffing/model";
import { ScheduleLeaveBadges as LeaveBadges } from "./schedule-leave-badges";
import { PlannerIcon } from "./planner-icons";
import { generateSchedule, inspectSchedule, type GenerationResult } from "@/lib/staffing/schedule-generator";
import type { ScheduleLeave } from "@/lib/staffing/schedule-preferences";
import { StaffMultiSelect } from "./staff-multi-select";
import { ScheduleSessionLegend } from "./schedule-session-legend";
import { ScheduleSettingsEditor } from "./schedule-settings-editor";
import { schedulingRoster, shiftSessionColor, sessionTimes, shiftCaption, addDays, allocation, clippedMinutes, conflictFor, DAY_MINUTES, fragments, hoursLabel, mondayOf, moveShift, plannerDirty, shiftRange, SNAP_MINUTES, timeLabel, validPlacement, WEEK_MINUTES, type PlanShift, type ScheduleWeek, type ScheduleRole, type ScheduleSession, type ScheduleSettings } from "@/lib/staffing/schedule";

const DAY_NAMES = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const FULL_DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const PIXELS_PER_MINUTE = 0.8;
const CARD_TYPE = "application/x-spark-staff";
function initialDraft(data: ScheduleWeek): PlanShift[] { return data.shifts.map((shift) => ({ ...shift, persisted: true })); }
const dates = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
function dateLabel(date: string) { return dates.format(new Date(`${date}T00:00:00Z`)); }

type Gesture = { id: string; pointerId: number; mode: "move" | "start" | "end"; original: PlanShift; startX: number; startY: number; fragmentDay: number; scrollTop: number; moved: boolean };

function ShiftEditor({ shift, zone, roles, sessions, leaves, onSave, onRemove }: { roles: ScheduleRole[]; sessions: ScheduleSession[]; leaves: ScheduleLeave[]; shift: PlanShift; zone: string; onSave: (shift: PlanShift) => void; onRemove: () => void }) {
  const [session, setSession] = useState(shift.session_code || "");
  const [roleIds, setRoleIds] = useState(shift.role_ids || []);
  const [from, setFrom] = useState(localTime(shift.starts_at, zone));
  const [to, setTo] = useState(localTime(shift.ends_at, zone));
  useEffect(() => { setSession(shift.session_code || ""); setRoleIds(shift.role_ids || []); setFrom(localTime(shift.starts_at, zone)); setTo(localTime(shift.ends_at, zone)); }, [shift.id, shift.starts_at, shift.ends_at, shift.session_code, shift.role_ids, zone]);
  const locked = shift.locked || !shift.editable;
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave({ ...shift, session_code: session || null, session_start: session ? from.slice(11, 16) : null, session_end: session ? to.slice(11, 16) : null, role_ids: roleIds, role_names: roleIds.map(id => shift.role_names?.[shift.role_ids?.indexOf(id) ?? -1] || roles.find(role => role.id === id)?.name || ""), starts_at: storeInstant(from, zone), ends_at: storeInstant(to, zone) });
  }
  const options = [...roles, ...(shift.role_ids || []).filter(id => !roles.some(r => r.id === id)).map(id => ({ id, name: `${shift.role_names?.[shift.role_ids!.indexOf(id)]} (arsip)` }))];
  return <section className="planner-selection" aria-labelledby="selected-shift-title">
    <p className="planner-kicker">Staff terpilih</p><h3 id="selected-shift-title">{shift.full_name}</h3>
    <div className="planner-leave-notices"><LeaveBadges leaves={leaves} staffId={shift.staff_id} /></div>
    {locked ? <p className="planner-muted">{shift.locked ? "Terkunci · sudah memiliki catatan absensi." : "Di luar cakupan edit minggu ini."}</p> : <form onSubmit={submit} className="planner-fields">
      <fieldset className="planner-datetime"><legend>Waktu</legend><label>Mulai<input type="datetime-local" step={60} required value={from} onChange={e => { setFrom(e.target.value); setSession(""); }} /></label><label>Selesai<input type="datetime-local" step={60} required value={to} onChange={e => { setTo(e.target.value); setSession(""); }} /></label></fieldset>
      <label>Sesi<select value={session} onChange={e => { const preset = sessions.find(p => p.code === e.target.value); setSession(preset?.code || ""); if (preset) { const time = sessionTimes(from.slice(0, 10), preset, zone); setFrom(localTime(time.starts_at, zone)); setTo(localTime(time.ends_at, zone)); } }}><option value="">Jam khusus</option>{sessions.map(p => <option value={p.code} key={p.code}>{p.code} · {p.starts_at}–{p.ends_at}</option>)}</select></label>
      <fieldset className="planner-role-options"><legend>Role</legend>{options.map(role => <label className="planner-checkbox" key={role.id}><input type="checkbox" checked={roleIds.includes(role.id)} onChange={e => setRoleIds(e.target.checked ? [...roleIds, role.id] : roleIds.filter(id => id !== role.id))} disabled={!roleIds.includes(role.id) && roleIds.length >= 10} />{role.name}</label>)}{!options.length && <span className="planner-muted">Belum ada role.</span>}</fieldset>
      <div className="planner-editor-actions"><button className="planner-primary" type="submit">Terapkan</button><button className="planner-delete" type="button" onClick={onRemove}>Hapus</button></div>
    </form>}
  </section>;
}

export function WeeklyPlanner({ stores, initialStore, initialWeek }: { stores: StaffingStore[]; canConfigure: boolean; initialStore?: string; initialWeek?: string }) {
  const [storeId, setStoreId] = useState(initialStore || stores[0]?.id || "");
  const zone = stores.find((s) => s.id === storeId)?.time_zone || "Asia/Jakarta";
  const [week, setWeek] = useState(() => initialWeek || mondayOf(localTime(new Date().toISOString(), stores.find(s=>s.id===initialStore)?.time_zone || stores[0]?.time_zone || "Asia/Jakarta").slice(0, 10)));
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<ScheduleWeek | null>(null);
  const [draft, setDraft] = useState<PlanShift[]>([]);
  const draftRef = useRef<PlanShift[]>([]);
  const baseline = useRef<PlanShift[]>([]);
  const [history, setHistory] = useState<PlanShift[][]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [allRegion, setAllRegion] = useState(false);
  const [wideCards, setWideCards] = useState(true);
  const durationHours = 8;
  const defaultStart = "08:00";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newSession, setNewSession] = useState("");
  const [randomOpen, setRandomOpen] = useState(false);
  const [generationRegion, setGenerationRegion] = useState(false);
  const [generationSelection, setGenerationSelection] = useState<string[]>([]);
  const [generationStaffIds, setGenerationStaffIds] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [generation, setGeneration] = useState<GenerationResult | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<PlanShift | null>(null);
  const [draggingStaff, setDraggingStaff] = useState<string | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const previewRef = useRef<PlanShift | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const columns = useRef<(HTMLDivElement | null)[]>([]);
  const dirty = plannerDirty(draft, baseline.current);
  const ready = data?.store.id === storeId && data.week_start === week;
  const busy = ready ? data.busy : [];
  const shown = useMemo(() => preview ? draft.map((shift) => shift.id === preview.id ? preview : shift) : draft, [draft, preview]);
  const pieces = useMemo(() => fragments(shown, week, zone), [shown, week, zone]);
  const roster = ready ? data.staff.filter((s) => (allRegion || s.home_store_id === storeId) && `${s.full_name} ${s.code}`.toLowerCase().includes(query.toLowerCase())) : [];
  const schedulingStaff = ready ? schedulingRoster(data.staff, storeId, allRegion) : [];
  const generationRoster = ready ? schedulingRoster(data.staff, storeId, generationRegion) : [];
  const report = useMemo(() => ready ? inspectSchedule(data, draft, data.staff.filter(s => allRegion || s.home_store_id === storeId)) : { issues: [], coverage: [] }, [ready, data, draft, allRegion, storeId]);
  const generationReport = useMemo(() => ready && generation ? inspectSchedule(data, draft, data.staff.filter(s => generationStaffIds.includes(s.id))) : null, [ready, generation, generationStaffIds, data, draft]);
  const candidates = generationReport ? [...report.issues.filter(i => i.level === "error" || i.code === "leave"), ...generationReport.issues] : report.issues.filter(i => !["unfilled", "male_coverage", "gender", "coverage", "together"].includes(i.code));
  const visibleIssues = candidates.filter((issue, i) => candidates.findIndex(other => other.message === issue.message && other.code === issue.code) === i);
  const chosenStaff = generationRoster.filter(person => generationSelection.includes(person.id));
  const planned = [...shown, ...busy];
  const totalMinutes = shown.reduce((sum, shift) => sum + clippedMinutes(shift, week, zone), 0);
  const conflicts = shown.filter((shift) => conflictFor(shift, shown, busy));
  const selectedShift = shown.find((s) => s.id === selected);
  const dayWidths = DAY_NAMES.map((_, day) => wideCards ? Math.max(132, ...pieces.filter((p) => p.day === day).map((p) => p.lanes * 86)) : 132);
  const calendarStyle = { "--planner-columns": `48px ${dayWidths.map((width) => `minmax(${width}px, 1fr)`).join(" ")}`, "--planner-min-width": `${48 + dayWidths.reduce((sum, width) => sum + width, 0)}px` } as CSSProperties;
  const today = localTime(new Date().toISOString(), zone).slice(0, 10);

  useEffect(() => {
    if (!storeId) return;
    const controller = new AbortController();
    setLoading(true); setError(""); setNotice("");
    fetch(`/api/staffing/schedule?store=${storeId}&week=${week}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) { window.location.assign("/login?next=/staffing/schedule"); throw new Error("Silakan login kembali."); }
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Jadwal tidak dapat dimuat.");
        if (controller.signal.aborted) return;
        const next = initialDraft(payload);
        setData(payload); setDraft(next); draftRef.current = next; baseline.current = next;
        setHistory([]); setSelected(null); setPreview(null); setGeneration(null);
        requestAnimationFrame(() => { if (scroller.current) scroller.current.scrollTop = 6 * 60 * PIXELS_PER_MINUTE; });
      }).catch((err) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [storeId, week, reload]);
  useEffect(() => {
    if (!dirty) return;
    const listener = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    const onNavigate = (event: Event) => {
      if (!window.confirm("Ada perubahan draft yang belum disimpan. Buang perubahan dan lanjutkan?")) event.preventDefault();
    };
    window.addEventListener("beforeunload", listener);
    window.addEventListener("spark:navigate", onNavigate);
    return () => { window.removeEventListener("beforeunload", listener); window.removeEventListener("spark:navigate", onNavigate); };
  }, [dirty]);

  function changeDraft(next: PlanShift[]) {
    setHistory((items) => [...items.slice(-24), draftRef.current]);
    draftRef.current = next; setDraft(next); setError(""); setNotice("");
  }
  function saveCandidate(candidate: PlanShift) {
    const original = baseline.current.find(shift => shift.id === candidate.id);
    if (original && original.staff_id !== candidate.staff_id) candidate = { ...candidate, replaces_staff_id: original.staff_id, replaced_staff_name: original.full_name };
    else if (original) candidate = { ...candidate, replaces_staff_id: original.replaces_staff_id, replaced_staff_name: original.replaced_staff_name };
    if (!candidate.label.trim()) { setError("Nama shift wajib diisi."); return; }
    const problem = validPlacement(candidate, draftRef.current, busy, week, zone);
    if (problem) { setError(problem); return; }
    const exists = draftRef.current.some((s) => s.id === candidate.id);
    changeDraft(exists ? draftRef.current.map((s) => s.id === candidate.id ? candidate : s) : [...draftRef.current, candidate]);
    setSelected(candidate.id);
  }
  function discardAllowed() { return !dirty || window.confirm("Ada perubahan draft yang belum disimpan. Buang perubahan dan lanjutkan?"); }
  function changeWeek(next: string) { if (next === week) return; if (discardAllowed()) { setData(null); setWeek(next); } }
  function addStaff(person: Staff, day: number, startMinute: number) {
    const from = day * DAY_MINUTES + startMinute;
    const candidate = moveShift({ id: `draft-${crypto.randomUUID()}`, staff_id: person.id, full_name: person.full_name, store_id: storeId, label: "Shift", starts_at: "", ends_at: "", editable: true, locked: false, persisted: false }, from, from + durationHours * 60, week, zone);
    const preset = data?.sessions?.find(s => s.code === newSession) || data?.sessions?.find(s => { const t = sessionTimes(addDays(week, day), s, zone); return Date.parse(t.starts_at) === Date.parse(candidate.starts_at) && Date.parse(t.ends_at) === Date.parse(candidate.ends_at); });
    saveCandidate(preset ? { ...candidate, ...sessionTimes(addDays(week, day), preset, zone), session_code: preset.code, session_start: preset.starts_at, session_end: preset.ends_at } : candidate);
  }
  function pointerStart(event: ReactPointerEvent<HTMLElement>, shift: PlanShift, fragmentDay: number, mode: Gesture["mode"]) {
    if (saving || shift.locked || !shift.editable || event.button !== 0) { setSelected(shift.id); return; }
    event.preventDefault(); event.stopPropagation();
    scroller.current?.setPointerCapture(event.pointerId);
    previewRef.current = null;
    gesture.current = { id: shift.id, pointerId: event.pointerId, mode, original: shift, startX: event.clientX, startY: event.clientY, fragmentDay, scrollTop: scroller.current?.scrollTop || 0, moved: false };
    setSelected(shift.id);
  }
  function pointerMove(event: ReactPointerEvent<HTMLElement>) {
    const action = gesture.current;
    if (!action || action.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - action.startX) + Math.abs(event.clientY - action.startY) < 4 && !action.moved) return;
    action.moved = true;
    const scrollDelta = (scroller.current?.scrollTop || 0) - action.scrollTop;
    const delta = Math.round((event.clientY - action.startY + scrollDelta) / PIXELS_PER_MINUTE / SNAP_MINUTES) * SNAP_MINUTES;
    const [originalStart, originalEnd] = shiftRange(action.original, week, zone);
    let from = originalStart; let to = originalEnd;
    if (action.mode === "move") {
      const day = columns.current.findIndex((column) => { const rect = column?.getBoundingClientRect(); return rect && event.clientX >= rect.left && event.clientX < rect.right; });
      from = originalStart + delta + (day < 0 ? 0 : day - action.fragmentDay) * DAY_MINUTES;
      to = from + originalEnd - originalStart;
    } else if (action.mode === "start") from = Math.min(originalEnd - SNAP_MINUTES, originalStart + delta);
    else to = Math.max(originalStart + SNAP_MINUTES, originalEnd + delta);
    const candidate = moveShift(action.original, from, to, week, zone);
    previewRef.current = candidate; setPreview(candidate);
  }
  function pointerEnd(event: ReactPointerEvent<HTMLElement>) {
    const action = gesture.current;
    if (!action || action.pointerId !== event.pointerId) return;
    gesture.current = null;
    if (action.moved && previewRef.current) saveCandidate(previewRef.current);
    previewRef.current = null; setPreview(null);
  }
  async function randomFill() {
    if (!ready || !chosenStaff.length) return;
    setGenerating(true); setError("");
    await new Promise(resolve => setTimeout(resolve, 0));
    try {
      const result = generateSchedule(data, draftRef.current, chosenStaff);
      changeDraft(result.shifts); setGeneration(result); setGenerationStaffIds(chosenStaff.map(s => s.id)); setRandomOpen(false);
      setNotice(`${result.added} shift ditambahkan. ${result.issues.length ? `${result.issues.length} hal perlu ditinjau.` : "Siap disimpan."}`);
    } catch { setError("Jadwal belum dapat dibuat. Periksa sesi dan preferensi staff."); }
    finally { setGenerating(false); }
  }
  function settingsSaved(result: ScheduleSettings & Partial<ScheduleWeek>) {
    setSettingsOpen(false);
    if (!data || !result.shifts) return;
    const refreshed = { ...data, ...result } as ScheduleWeek;
    setData(refreshed); baseline.current = initialDraft(refreshed);
    setNotice("Sesi dan role disimpan. Draft tetap tersedia.");
  }

  async function commit() {
    if (!ready || !dirty || conflicts.length) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/staffing/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ store_id: storeId, week_start: week, version: data.version, shifts: draft.filter((shift) => { const [start] = shiftRange(shift, week, zone); return start >= 0 && start < WEEK_MINUTES; }).map((s) => ({ id: s.persisted ? s.id : null, staff_id: s.staff_id, label: s.label, starts_at: s.starts_at, ends_at: s.ends_at, session_code: s.session_code || null, role_ids: s.role_ids || [] })) }) });
      if (response.status === 401) { window.location.assign("/login?next=/staffing/schedule"); return; }
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Commit gagal. Draft belum disimpan.");
      const next = initialDraft(payload); setData(payload); baseline.current = next; draftRef.current = next; setDraft(next); setHistory([]); setSelected(null);
      setNotice("Jadwal tersimpan.");
    } catch (err) { setError(err instanceof Error ? err.message : "Commit gagal. Draft tetap tersedia."); }
    finally { setSaving(false); }
  }

  const confirmLeave: MouseEventHandler<HTMLAnchorElement> = event => {
    if (!discardAllowed()) event.preventDefault();
  };
  const parent = { label: "Schedule", destination: {
    href: "/staffing/schedule?" + new URLSearchParams({ ...(storeId ? { store: storeId } : {}), week }),
    onClick: confirmLeave,
  } };
  return <main className="planner-shell staffing-page">
    <DetailHeading section="Staffing" parents={[parent]} back={parent} disabled={saving} className={table.detailTitleCard}>
      <h1>Detailed Planner</h1>
    </DetailHeading>
    <section className="planner-toolbar" aria-label="Pengaturan minggu">
      <label>Store<select value={storeId} disabled={saving || loading} onChange={(event) => { if (discardAllowed()) { setData(null); setStoreId(event.target.value); } }}>{!stores.length && <option value="">Belum ada store ber-region</option>}{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <div className="planner-week-nav"><button type="button" aria-label="Minggu sebelumnya" disabled={saving || loading} onClick={() => changeWeek(addDays(week, -7))}><ArrowIcon direction="left" /></button><label>Minggu mulai<input type="date" value={week} disabled={saving || loading} onChange={(event) => { if (event.target.value) changeWeek(mondayOf(event.target.value)); }} /></label><button type="button" aria-label="Minggu berikutnya" disabled={saving || loading} onClick={() => changeWeek(addDays(week, 7))}><ArrowIcon /></button><button type="button" disabled={saving || loading} onClick={() => changeWeek(mondayOf(today))}>Minggu ini</button></div>
      <span className="planner-timezone">{storeZoneLabel(zone)}</span>
      <div className="planner-save-actions"><span className={`planner-draft-status ${dirty ? "is-dirty" : ""}`}>{!ready ? "Memuat" : dirty ? "Draft" : "Tersimpan"}</span><button type="button" className="planner-secondary planner-icon-button" aria-label="Urungkan" title="Urungkan" disabled={!history.length || saving || loading} onClick={() => { const previous = history[history.length - 1]; setHistory(history.slice(0, -1)); setDraft(previous); draftRef.current = previous; setPreview(null); }}><PlannerIcon name="undo" /></button><button type="button" className="planner-settings-button" disabled={!ready || loading || saving} onClick={() => setSettingsOpen(true)}><PlannerIcon name="settings" />Atur sesi dan role</button><button type="button" className="planner-secondary planner-icon-button" aria-label="Muat ulang" title="Muat ulang" disabled={saving || loading || !storeId} onClick={() => { if (discardAllowed()) setReload(n => n + 1); }}><PlannerIcon name="refresh" /></button><button className="planner-primary" type="button" onClick={commit} disabled={!dirty || !ready || saving || loading || !!conflicts.length || !!preview}>{saving ? "Menyimpan…" : "Simpan"}</button></div>
    </section>
    {error && <p className="planner-alert is-error" role="alert">{error}</p>}{notice && <p className="planner-alert" role="status">{notice}</p>}
    {loading && <p className="planner-alert" role="status">Memuat jadwal minggu ini…</p>}
    {!stores.length && <p className="planner-alert">Hubungkan store ke region melalui halaman Staffing terlebih dahulu.</p>}
    {ready && !loading && <div className={`planner-layout ${saving ? "is-saving" : ""}`}>
      <aside className="planner-roster" aria-label="Daftar staff">
        <div className="planner-section-heading"><h2>Staff</h2><span>{roster.length} orang</span></div>
        <label className="planner-search"><span className="ops-sr-only">Pilih sesi</span><select aria-label="Pilih sesi" value={newSession} onChange={e => setNewSession(e.target.value)}><option value="">Pilih sesi</option>{(data.sessions || []).map(p => <option key={p.code} value={p.code}>{p.code} · {p.starts_at}–{p.ends_at}</option>)}</select></label>
        <label className="planner-search"><span className="ops-sr-only">Cari staff</span><input placeholder="Cari staff" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <label className="planner-checkbox"><input type="checkbox" checked={allRegion} onChange={(e) => setAllRegion(e.target.checked)} />Staff dari seluruh region</label>
        <div className="planner-roster-list">
          {roster.map((person) => {
            const stats = allocation(person.id, planned, week, zone);
            return <article className={`planner-person ${person.gender ? `is-${person.gender}` : ""} ${draggingStaff === person.id ? "is-dragging" : ""}`} key={person.id} draggable={!saving} onDragStart={(e) => { e.dataTransfer.setData(CARD_TYPE, person.id); e.dataTransfer.effectAllowed = "copy"; setDraggingStaff(person.id); }} onDragEnd={() => setDraggingStaff(null)}>
              <div className="planner-person-heading"><strong>{person.full_name}</strong><span className="ops-sr-only">{person.gender === "pria" ? "Pria" : person.gender === "wanita" ? "Wanita" : "Gender belum diatur"}</span><span aria-hidden="true">⠿</span></div>
              <div className="planner-person-hours"><span>{hoursLabel(stats.minutes)} jam</span><span>{stats.days.length} hari</span></div>
              <div className="planner-progress"><span style={{ width: `${Math.min(100, stats.days.length / 6 * 100)}%` }} /></div>
              <div className="planner-leave-notices"><LeaveBadges leaves={data.leave || []} staffId={person.id} /></div>
              <button className="planner-add-shift" type="button" disabled={saving} onClick={() => { const day = DAY_NAMES.findIndex((_, i) => !planned.some(s => s.staff_id === person.id && localTime(s.starts_at, zone).slice(0, 10) === addDays(week, i))); if (day < 0) { setError("Staff ini sudah terjadwal setiap hari."); return; } addStaff(person, day, Number(defaultStart.slice(0, 2)) * 60 + Number(defaultStart.slice(3))); }}><PlannerIcon name="plus" />Tambah shift</button>
            </article>;
          })}
          {!roster.length && <p className="planner-muted">Tidak ada staff pada daftar ini. Tambahkan staff atau ubah filter.</p>}
        </div>
        <Link className="planner-manage-link" href="/staffing/staff" onClick={(e) => { if (!discardAllowed()) e.preventDefault(); }}>Kelola data staff ↗</Link>
      </aside>
      <section className="planner-timetable" aria-label="Timetable mingguan">
        <div className="planner-calendar-heading"><div><h2>{dateLabel(week)} – {dateLabel(addDays(week, 6))}</h2><p>Geser kartu staff untuk memasukan ke dalam schedule. Rincian staff ada di section sebelah kanan.</p></div><div className="planner-view-controls"><span>{shown.length} shift</span><div role="group" aria-label="Tampilan kartu"><button type="button" aria-pressed={wideCards} onClick={() => setWideCards(true)}>Lebar</button><button type="button" aria-pressed={!wideCards} onClick={() => setWideCards(false)}>Ringkas</button></div></div></div>
        <div className="planner-calendar-scroll" ref={scroller} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={() => { gesture.current = null; previewRef.current = null; setPreview(null); }} onLostPointerCapture={() => { gesture.current = null; previewRef.current = null; setPreview(null); }}>
          <div className="planner-calendar" style={calendarStyle}>
            <div className="planner-day-headers"><span className="planner-axis-title">Jam</span>{DAY_NAMES.map((day, index) => <div className={addDays(week, index) === today ? "is-today" : ""} key={day}><strong>{day}</strong><span>{dateLabel(addDays(week, index))}</span></div>)}</div>
            <div className="planner-timebody" style={{ height: DAY_MINUTES * PIXELS_PER_MINUTE }}>
              <div className="planner-time-axis">{Array.from({ length: 24 }, (_, hour) => <span style={{ top: hour * 60 * PIXELS_PER_MINUTE }} key={hour}>{String(hour).padStart(2, "0")}:00</span>)}</div>
              {DAY_NAMES.map((dayName, day) => <div className={`planner-day-column ${draggingStaff ? "accepts-drop" : ""}`} key={dayName} data-day={day} aria-label={`${FULL_DAYS[day]}, ${addDays(week, day)}`} ref={(el) => { columns.current[day] = el; }} onDragOver={(e) => { if (e.dataTransfer.types.includes(CARD_TYPE) && !saving) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }} onDrop={(e) => {
                e.preventDefault(); setDraggingStaff(null); if (saving) return;
                const person = data.staff.find((s) => s.id === e.dataTransfer.getData(CARD_TYPE));
                if (!person) return;
                const minute = Math.max(0, Math.min(DAY_MINUTES - SNAP_MINUTES, Math.round((e.clientY - e.currentTarget.getBoundingClientRect().top) / PIXELS_PER_MINUTE / SNAP_MINUTES) * SNAP_MINUTES));
                addStaff(person, day, minute);
              }}>
                {pieces.filter((piece) => piece.day === day).map((piece) => {
                  const shift = piece.shift;
                  const paint = shiftSessionColor(shift, zone, data.sessions);
                  const locked = shift.locked || !shift.editable;
                  const invalid = !!preview && preview.id === shift.id && !!validPlacement(preview, draft, busy, week, zone);
                  const caption = shiftCaption(shift, data.role_abbreviations);
                  return <div role="button" tabIndex={0} aria-label={`${shift.full_name}, ${FULL_DAYS[day]}, ${caption}, ${timeLabel(shift.starts_at, zone)} sampai ${timeLabel(shift.ends_at, zone)}${locked ? ", terkunci" : ""}`} aria-pressed={selected === shift.id} key={`${shift.id}-${day}`} className={`planner-shift ${selected === shift.id ? "is-selected" : ""} ${locked ? "is-locked" : ""} ${invalid ? "is-invalid" : ""} ${!shift.persisted ? "is-new" : ""}`} style={{ top: piece.start * PIXELS_PER_MINUTE + 1, height: Math.max(19, (piece.end - piece.start) * PIXELS_PER_MINUTE - 2), left: `calc(${piece.lane / piece.lanes * 100}% + 3px)`, width: `calc(${100 / piece.lanes}% - 6px)`, "--person-color": paint.color, "--shift-fill": paint.color, "--shift-ink": paint.ink } as CSSProperties} title={`${shift.full_name}\n${caption}\n${localTime(shift.starts_at, zone)} – ${localTime(shift.ends_at, zone)}\n${locked ? "Terkunci" : "Drag untuk pindah, atau pilih untuk mengedit"}`} onPointerDown={(e) => pointerStart(e, shift, day, "move")} onClick={() => setSelected(shift.id)} onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(shift.id); }
                    if (locked || saving) return;
                    const delta = ({ ArrowUp: -30, ArrowDown: 30, ArrowLeft: -1440, ArrowRight: 1440 } as Record<string, number>)[e.key];
                    if (delta) { e.preventDefault(); const [a, b] = shiftRange(shift, week, zone); saveCandidate(moveShift(shift, a + delta, b + delta, week, zone)); }
                    if (e.key === "Delete") { e.preventDefault(); changeDraft(draft.filter((s) => s.id !== shift.id)); setSelected(null); }
                  }}>
                    {!locked && !piece.continued && <button type="button" className="planner-resize is-top" aria-label={`Ubah jam mulai ${shift.full_name}`} onPointerDown={(e) => pointerStart(e, shift, day, "start")} onClick={(e) => e.stopPropagation()} />}
                    <div className="planner-shift-caption"><strong>{piece.continued ? "↳ " : ""}{shift.full_name}</strong><span>{timeLabel(shift.starts_at, zone)}–{timeLabel(shift.ends_at, zone)}{piece.continues ? " ↪" : ""}</span><small>{caption}{locked ? " · Terkunci" : ""}</small>{shift.replaced_staff_name && <small>Menggantikan {shift.replaced_staff_name}</small>}</div>
                    {!locked && !piece.continues && <button type="button" className="planner-resize is-bottom" aria-label={`Ubah jam selesai ${shift.full_name}`} onPointerDown={(e) => pointerStart(e, shift, day, "end")} onClick={(e) => e.stopPropagation()} />}
                  </div>;
                })}
              </div>)}
            </div>
          </div>
        </div>
        <ScheduleSessionLegend sessions={data.sessions || []} />
      </section>
      <aside className="planner-summary planner-sidebar" aria-label="Ringkasan dan staff terpilih">
        <section className="planner-store-summary" aria-labelledby="store-summary-title">
          <div className="planner-section-heading"><h2 id="store-summary-title">Ringkasan store</h2></div>
          <div className="planner-compact-stats"><div><strong>{hoursLabel(totalMinutes)}</strong><span>Jam</span></div><div><strong>{shown.length}</strong><span>Shift</span></div><div><strong>{new Set(shown.map(p => p.staff_id)).size}</strong><span>Staff</span></div></div>
          <details className="planner-day-details"><summary>Per hari</summary><div className="planner-daily-summary">{DAY_NAMES.map((name, day) => { const minutes = pieces.filter(p => p.day === day).reduce((n, p) => n + p.end - p.start, 0); const max = Math.max(1, ...DAY_NAMES.map((_, d) => pieces.filter(p => p.day === d).reduce((n, p) => n + p.end - p.start, 0))); return <div key={name}><div className="planner-day-hours"><span>{name}</span><div className="planner-daily-bar"><span style={{ width: `${minutes / max * 100}%` }} /></div><strong>{hoursLabel(minutes)}j</strong></div><div className="planner-day-coverage">{report.coverage.filter(c => c.date === addDays(week, day)).map(c => <span key={c.session} className={c.count < c.target || (c.men < c.menTarget) ? "needs-review" : ""} title={`${c.session}: ${c.count}/${c.target} staff · ${c.men}/${c.menTarget} pria`}>{c.session} {c.count}/{c.target} · ♂{c.men}/{c.menTarget}</span>)}</div></div>; })}</div></details>
          {!!visibleIssues.length && <details className="planner-issues"><summary>{visibleIssues.length} perlu ditinjau</summary><ul>{visibleIssues.map((issue, i) => <li className={issue.level === "error" ? "is-error" : ""} key={i}>{issue.message}</li>)}</ul></details>}
          <button type="button" className="planner-random-button" disabled={saving || !data.staff.some(s => s.active)} onClick={() => { setGenerationRegion(allRegion); setGenerationSelection(schedulingStaff.map(s => s.id)); setRandomOpen(true); }}><PlannerIcon name="shuffle" />Buat sisa jadwal</button>
        </section>
        <div className="planner-staff-summary">{selectedShift ? <ShiftEditor roles={data.roles || []} sessions={data.sessions || []} leaves={data.leave || []} shift={selectedShift} zone={zone} onSave={saveCandidate} onRemove={() => { changeDraft(draft.filter(p => p.id !== selectedShift.id)); setSelected(null); }} /> : <section className="planner-selection"><p className="planner-kicker">Staff terpilih</p><p className="planner-muted">Pilih kartu pada jadwal.</p></section>}</div>
      </aside>
    </div>}

    {settingsOpen && ready && <ScheduleSettingsEditor store={data.store} week={week} scheduleVersion={data.version} settings={{ roles: data.roles || [], sessions: data.sessions || [], settings_version: data.settings_version || "" }} onClose={() => setSettingsOpen(false)} onSaved={settingsSaved} />}
    {randomOpen && ready && !loading && <Modal title="Buat sisa jadwal" description={`${data.store.name} · ${dateLabel(week)}–${dateLabel(addDays(week, 6))}`} className="planner-fill-modal" onClose={() => { if (!generating) setRandomOpen(false); }}>
      <div className="planner-generation-options">
        <label className="planner-checkbox planner-region-toggle"><input type="checkbox" checked={generationRegion} disabled={generating} onChange={e => { setGenerationRegion(e.target.checked); setGenerationSelection(schedulingRoster(data.staff, storeId, e.target.checked).map(s => s.id)); }} />Staff dari seluruh region</label>
        <div className="planner-generation-selection-heading"><span>{chosenStaff.length} dari {generationRoster.length} staff dipilih</span><div><button className="ops-secondary" type="button" disabled={generating || chosenStaff.length === generationRoster.length} onClick={() => setGenerationSelection(generationRoster.map(s => s.id))}>Pilih semua</button><button className="ops-secondary" type="button" disabled={generating || !generationSelection.length} onClick={() => setGenerationSelection([])}>Kosongkan</button></div></div>
        <StaffMultiSelect label="Staff yang dijadwalkan" staff={generationRoster} value={generationSelection} onChange={setGenerationSelection} disabled={generating} maxChips={3} required />
        <p className="planner-muted">Hanya mengisi jadwal staff terpilih. Semua shift yang sudah ada tetap dipertahankan.</p>
        <p className="planner-muted">Izin/sakit disetujui dilewati. Pengajuan menunggu ditandai untuk ditinjau.</p>
      </div>
      <div className="planner-fill-footer"><button type="button" className="planner-secondary" disabled={generating} onClick={() => setRandomOpen(false)}>Batal</button><button type="button" className="planner-random-button" disabled={generating || !chosenStaff.length} onClick={randomFill}><PlannerIcon name="shuffle" />{generating ? "Membuat…" : "Buat jadwal"}</button></div>
    </Modal>}
  </main>;
}
