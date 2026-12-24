"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Modal } from "./modal";
import { DEFAULT_SCHEDULE_SESSIONS, SESSION_COLORS, sessionColor, type ScheduleSettings, type ScheduleWeek } from "@/lib/staffing/schedule";
import type { StaffingStore } from "@/lib/staffing/model";

type SettingsProps = { store: StaffingStore; settings: ScheduleSettings; week?: string; scheduleVersion?: string; onSaved: (data: ScheduleSettings & Partial<ScheduleWeek>) => void; onClose?: () => void; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void };
export function ScheduleSettingsForm({ store, settings, week, scheduleVersion, onClose, onSaved, onDirtyChange, onBusyChange }: SettingsProps) {
  const [roles, setRoles] = useState(settings.roles.map(role => ({ ...role, abbreviation: role.abbreviation || "", key: role.id })));
  const [sessions, setSessions] = useState(settings.sessions.map(s => ({ ...s, color: sessionColor(s).color, headcount: s.headcount ?? null, male_headcount: Math.min(s.headcount ?? s.default_headcount ?? 100, s.male_headcount ?? 1) })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  useEffect(() => { onBusyChange?.(saving); }, [saving, onBusyChange]);
  useEffect(() => { onDirtyChange?.(changed); }, [changed, onDirtyChange]);
  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      const response = await fetch("/api/staffing/schedule/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        store_id: store.id, version: settings.settings_version,
        roles: roles.map(role => ({ id: role.id || null, name: role.name.trim(), abbreviation: role.abbreviation.trim().toUpperCase() || null })),
        sessions, ...(week ? { week_start: week, schedule_version: scheduleVersion } : {}),
      }) });
      if (response.status === 401) { window.location.assign("/login?next=%2Fstaffing%2Fsettings%3Fsection%3Dschedule"); return; }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Pengaturan gagal disimpan.");
      setChanged(false); onDirtyChange?.(false); onSaved(result);
    } catch (e) { setError(e instanceof Error ? e.message : "Pengaturan gagal disimpan."); }
    finally { setSaving(false); }
  }
  return <form onSubmit={submit} onChange={() => setChanged(true)} className="planner-fields store-schedule-form">
    <fieldset disabled={saving} className="planner-settings-fields"><legend>Sesi & target harian</legend>
      <div className="store-session-actions"><span>Target pria termasuk dalam target staff.</span><div><button className="planner-secondary" type="button" onClick={() => { setSessions(sessions.map(s => ({ ...s, headcount: null, male_headcount: Math.min(s.default_headcount ?? 100, s.male_headcount) }))); setChanged(true); }}>Bagi rata</button><button className="planner-secondary" type="button" onClick={() => { setSessions(sessions.map(s => ({ ...s, ...DEFAULT_SCHEDULE_SESSIONS.find(d => d.code === s.code), color: SESSION_COLORS[s.code].color, headcount: null, male_headcount: Math.min(s.default_headcount ?? 100, 1) }))); setChanged(true); }}>Gunakan default</button></div></div>
      <div className="store-session-scroll"><table className="store-session-table"><thead><tr><th>Sesi</th><th>Warna</th><th>Mulai</th><th>Selesai</th><th>Target staff</th><th>Target pria</th></tr></thead><tbody>{sessions.map((s, i) => <tr key={s.code}>
        <th scope="row"><span className="store-session-code" style={{ background: sessionColor(s).color, color: sessionColor(s).ink }}>{s.code}</span></th>
        <td><input type="color" aria-label={`Warna ${s.code}`} value={s.color} onChange={e => setSessions(sessions.map((row, j) => j === i ? { ...row, color: e.target.value } : row))} /></td>
        <td><input aria-label={`Mulai ${s.code}`} type="time" step={60} required value={s.starts_at} onChange={e => setSessions(sessions.map((row, j) => j === i ? { ...row, starts_at: e.target.value } : row))} /></td>
        <td><input aria-label={`Selesai ${s.code}`} type="time" step={60} required value={s.ends_at} onChange={e => setSessions(sessions.map((row, j) => j === i ? { ...row, ends_at: e.target.value } : row))} /></td>
        <td><input aria-label={`Target staff ${s.code}`} type="number" min={0} max={100} step={1} value={s.headcount ?? ""} placeholder={String(s.default_headcount ?? 0)} onChange={e => { const headcount = e.target.value === "" ? null : Number(e.target.value); setSessions(sessions.map((row, j) => j === i ? { ...row, headcount, male_headcount: Math.min(headcount ?? row.default_headcount ?? 100, row.male_headcount) } : row)); }} /><small>{s.headcount == null ? "Otomatis" : "Khusus"}</small></td>
        <td><input aria-label={`Target pria ${s.code}`} type="number" min={0} max={s.headcount ?? s.default_headcount ?? 100} step={1} required value={s.male_headcount} onChange={e => setSessions(sessions.map((row, j) => j === i ? { ...row, male_headcount: Number(e.target.value) } : row))} /></td>
      </tr>)}</tbody></table></div>
    </fieldset>
    <fieldset disabled={saving} className="planner-settings-fields">
      <legend>Role store</legend>
      <p className="store-role-description">Singkatan ditampilkan di kalender jadwal.</p>
      {roles.length > 0 && <div className="store-role-headings" aria-hidden="true"><span>Nama role</span><span>Singkatan</span></div>}
      {roles.map((role, index) => <div className="planner-role-row" key={role.key}>
        <input aria-label={`Nama role ${index + 1}`} placeholder="Nama role" required maxLength={40} value={role.name}
          onChange={event => setRoles(roles.map(row => row.key === role.key ? { ...row, name: event.target.value } : row))} />
        <input aria-label={`Singkatan role ${index + 1}`} placeholder="cth. LP" maxLength={8} autoCapitalize="characters" spellCheck={false} value={role.abbreviation}
          onChange={event => setRoles(roles.map(row => row.key === role.key ? { ...row, abbreviation: event.target.value.toUpperCase() } : row))} />
        <button className="planner-delete" type="button" aria-label={`Hapus ${role.name || `role ${index + 1}`}`}
          onClick={() => { setRoles(roles.filter(row => row.key !== role.key)); setChanged(true); }}>Hapus</button>
      </div>)}
      <button className="planner-secondary store-add-role" type="button" disabled={roles.length >= 50}
        onClick={() => { setRoles([...roles, { id: "", key: crypto.randomUUID(), name: "", abbreviation: "" }]); setChanged(true); }}>Tambah role</button>
    </fieldset>
    {error && <p className="planner-alert is-error" role="alert">{error}</p>}
    <div className="planner-fill-footer">{onClose && <button type="button" className="planner-secondary" disabled={saving} onClick={onClose}>Batal</button>}<button type="submit" className="planner-primary" disabled={saving}>{saving ? "Menyimpan…" : "Simpan pengaturan"}</button></div>
  </form>;
}
export function ScheduleSettingsEditor(props: SettingsProps & { onClose: () => void }) {
  const [saving, setSaving] = useState(false);
  const close = () => { if (!saving) props.onClose(); };
  return <Modal location={{ section: "Staffing", parent: "Schedule" }} title="Atur sesi dan role" description={`${props.store.name} · ${props.store.time_zone}`} className="planner-settings-modal" onClose={close}>
    <Link className="planner-settings-button store-settings-link" href={`/staffing/settings?section=schedule&store=${props.store.id}`} target="_blank" rel="noopener noreferrer">Buka Pengaturan Role dan Sesi ↗</Link>
    <ScheduleSettingsForm {...props} onClose={close} onBusyChange={setSaving} />
  </Modal>;
}
