"use client";
import { useState, type FormEvent } from "react";
import { Modal } from "./modal";
import { SESSION_COLORS, type ScheduleSettings } from "@/lib/staffing/schedule";
import type { StaffingStore } from "@/lib/staffing/model";

export function ScheduleSettingsEditor({ store, settings, onClose, onSaved }: { store: StaffingStore; settings: ScheduleSettings; onClose: () => void; onSaved: () => void }) {
  const [roles, setRoles] = useState(settings.roles.map(r => ({ ...r, key: r.id })));
  const [sessions, setSessions] = useState(settings.sessions);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      const response = await fetch("/api/staffing/schedule/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ store_id: store.id, version: settings.settings_version, roles: roles.map(r => ({ id: r.id || null, name: r.name.trim() })), sessions }) });
      if (response.status === 401) { window.location.assign("/login?next=/staffing/schedule"); return; }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Pengaturan gagal disimpan.");
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Pengaturan gagal disimpan."); }
    finally { setSaving(false); }
  }
  return <Modal title="Sesi & peran store" description={`${store.name} · ${store.time_zone}`} className="planner-settings-modal" onClose={() => { if (!saving) onClose(); }}>
    <form onSubmit={submit} className="planner-fields">
      <p className="planner-muted">Pengaturan ini berlaku untuk penugasan berikutnya di store ini. Jadwal tersimpan mempertahankan jam dan nama perannya.</p>
      <fieldset disabled={saving} className="planner-settings-fields"><legend>Sesi</legend>{sessions.map((s, i) => <div className="planner-session-row" key={s.code}><strong><i style={{ background: SESSION_COLORS[s.code]?.color }} />{s.code}</strong><label>Mulai<input type="time" step={60} required value={s.starts_at} onChange={e => setSessions(sessions.map((row, j) => j === i ? { ...row, starts_at: e.target.value } : row))} /></label><label>Selesai<input type="time" step={60} required value={s.ends_at} onChange={e => setSessions(sessions.map((row, j) => j === i ? { ...row, ends_at: e.target.value } : row))} /></label><small>{s.ends_at <= s.starts_at ? "+1 hari" : "Hari yang sama"}</small></div>)}</fieldset>
      <fieldset disabled={saving} className="planner-settings-fields"><legend>Peran store (opsional)</legend><p className="planner-muted">Gunakan nama atau kode sendiri, misalnya Kasir atau Cs. Satu shift boleh memiliki hingga 10 peran. Menghapus peran mengarsipkannya untuk penugasan baru.</p>{roles.map((r, i) => <div className="planner-role-row" key={r.key}><label>Peran {i + 1}<input required maxLength={40} value={r.name} onChange={e => setRoles(roles.map((row, j) => j === i ? { ...row, name: e.target.value } : row))} /></label><button className="planner-delete" type="button" onClick={() => setRoles(roles.filter((_, j) => j !== i))}>Hapus</button></div>)}<button className="planner-secondary" type="button" disabled={roles.length >= 50} onClick={() => setRoles([...roles, { id: "", key: crypto.randomUUID(), name: "" }])}>Tambah peran</button></fieldset>
      {error && <p className="planner-alert is-error" role="alert">{error}</p>}
      <div className="planner-fill-footer"><button type="button" className="planner-secondary" disabled={saving} onClick={onClose}>Batal</button><button type="submit" className="planner-primary" disabled={saving}>{saving ? "Menyimpan…" : "Simpan pengaturan"}</button></div>
    </form>
  </Modal>;
}
