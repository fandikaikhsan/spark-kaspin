"use client";
import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ScheduleSettingsEditor } from "./schedule-settings-editor";
import { ScheduleSessionLegend } from "./schedule-session-legend";
import { PlannerIcon } from "./planner-icons";
import { ScheduleLeaveBadges } from "./schedule-leave-badges";
import { ArrowIcon } from "./modal";
import { StaffingHeader } from "./navigation";
import { fragments, shiftCaption, shiftSessionColor, addDays, mondayOf, hoursLabel, clippedMinutes, type ScheduleWeek } from "@/lib/staffing/schedule";
import { localTime, type StaffingStore } from "@/lib/staffing/model";
function rowsFor(data: ScheduleWeek) {
  const rows = new Map<string, { name: string; days: { id: string; text: string; color: string; ink: string }[][]; minutes: number }>();
  for (const s of data.shifts) {
    const row = rows.get(s.staff_id) || { name: s.full_name, days: Array.from({ length: 7 }, () => []), minutes: 0 };
    row.minutes += clippedMinutes(s, data.week_start, data.store.time_zone); rows.set(s.staff_id, row);
  }
  const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.floor(m % 60)).padStart(2, "0")}`;
  for (const p of fragments(data.shifts.map(s => ({ ...s, persisted: true })), data.week_start, data.store.time_zone)) {
    const paint = shiftSessionColor(p.shift, data.store.time_zone, data.sessions);
    rows.get(p.shift.staff_id)!.days[p.day].push({ id: p.shift.id, text: `${clock(p.start)}–${clock(p.end)} · ${shiftCaption(p.shift)}`, ...paint });
  }
  return [...rows.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
}
export function ScheduleIndex({ stores, canConfigure }: { stores: StaffingStore[]; canConfigure: boolean }) {
  const [store, setStore] = useState(stores[0]?.id || ""), [week, setWeek] = useState(() => mondayOf(localTime(new Date().toISOString(), stores[0]?.time_zone || "Asia/Jakarta").slice(0, 10)));
  const [data, setData] = useState<ScheduleWeek | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    if (!store) return;
    const controller = new AbortController(); setBusy(true); setError("");
    fetch(`/api/staffing/schedule?store=${store}&week=${week}`, { signal: controller.signal, cache: "no-store" }).then(async r => {
      const d = await r.json(); if (!r.ok) throw new Error(d.error); if (!controller.signal.aborted) setData(d);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [store, week]);
  const ready = data?.store.id === store && data.week_start === week, rows = ready ? rowsFor(data) : [];
  return <main className="ops-shell"><StaffingHeader title="Scheduling" subtitle="Jadwal tersimpan, siap dibagikan atau diperbarui." current="schedule" canConfigure={canConfigure} />
    <div className="ops-filterbar"><label>Store<select value={store} onChange={e => setStore(e.target.value)}>{stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><button className="ops-secondary ops-icon-button" type="button" aria-label="Minggu sebelumnya" onClick={() => setWeek(addDays(week, -7))}><ArrowIcon direction="left" /></button><label>Minggu mulai<input type="date" value={week} onChange={e => { if (e.target.value) setWeek(mondayOf(e.target.value)); }} /></label><button className="ops-secondary ops-icon-button" type="button" aria-label="Minggu berikutnya" onClick={() => setWeek(addDays(week, 7))}><ArrowIcon /></button><div className="ops-filter-actions">{ready && <button className="planner-settings-button" type="button" onClick={() => setSettingsOpen(true)}><PlannerIcon name="settings" />Atur sesi dan role</button>}{ready && <a className="ops-secondary" href={`/api/staffing/schedule/pdf?store=${store}&week=${week}`}>Export PDF</a>}{store && <Link className="ops-button" href={`/staffing/schedule/edit?store=${store}&week=${week}`}>Buka Jadwal</Link>}</div></div>
    {error && <p className="ops-error" role="alert">{error}</p>}{busy && <p className="ops-muted" role="status">Memuat jadwal…</p>}
    <section className="ops-panel"><div className="ops-row-heading"><div><span className="ops-eyebrow">JADWAL TERSIMPAN</span><h2>{week} — {addDays(week, 6)}</h2><p className="ops-muted">{ready ? data.store.name : ""}</p></div><span className="ops-badge is-confirmed">{ready ? data.shifts.length : 0} shift</span></div>
      <div className="ops-table-wrap"><table className="ops-table ops-schedule-table"><thead><tr><th>Staff</th>{["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((d, i) => <th key={d}>{d}<small>{addDays(week, i).slice(5)}</small></th>)}<th>Total</th></tr></thead><tbody>{rows.map(([id, row]) => <tr key={id}><td><strong>{row.name}</strong><div className="planner-leave-notices"><ScheduleLeaveBadges leaves={data?.leave || []} staffId={id} /></div></td>{row.days.map((items, day) => <td key={day}>{items.length ? items.map(item => <span className="ops-schedule-cell" key={item.id} style={{ "--shift-fill": item.color, "--shift-edge": item.color, color: item.ink } as CSSProperties}><span>{item.text}</span></span>) : <span className="ops-muted">—</span>}</td>)}<td><strong>{hoursLabel(row.minutes)}j</strong></td></tr>)}</tbody></table></div>
      {ready && <ScheduleSessionLegend sessions={data.sessions || []} />}{ready && !rows.length && <div className="ops-empty">Belum ada jadwal tersimpan pada minggu ini. Buka editor untuk menyusun draft baru.</div>}
    </section>
    {settingsOpen && ready && <ScheduleSettingsEditor store={data.store} week={week} scheduleVersion={data.version} settings={{ roles: data.roles || [], sessions: data.sessions || [], settings_version: data.settings_version || "" }} onClose={() => setSettingsOpen(false)} onSaved={result => { setData({ ...data, ...result }); setSettingsOpen(false); }} />}
  </main>;
}
