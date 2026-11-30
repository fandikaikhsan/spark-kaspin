"use client";
import { useState } from "react";
import { SessionPreferenceTable } from "./session-preference-table";
import { ScheduleColleagueRules, type EditableColleagueRule } from "./schedule-colleague-rules";
import { initialSessionWeights, sessionWeightsValid } from "@/lib/staffing/schedule-weights";
import { OperationForm } from "./operation-form";
import { SESSION_CODES, WEEKDAYS, colleagueRules, schedulePreferences, type SchedulePreferences, type SessionCode } from "@/lib/staffing/schedule-preferences";
import type { Staff } from "@/lib/staffing/model";

export function SchedulePreferencesEditor({ staff, peers, version }: { staff: Staff; peers: Staff[]; version: string }) {
  const [value, setValue] = useState(() => { const p = schedulePreferences(staff.schedule_preferences); return { ...p, session_weights: initialSessionWeights(p), morning_percent: null, avoid_overlap: [], avoid_same_session: [], weekly_together: [], colleague_rules: [] } as SchedulePreferences; });
  const [rules, setRules] = useState<EditableColleagueRule[]>(() => colleagueRules(schedulePreferences(staff.schedule_preferences)).map((rule, i) => ({ ...rule, key: `existing-${i}` })));
  const invalidRules = rules.some(rule => !rule.staff_ids.length || rule.dates.some(date => !date) || new Set(rule.dates).size !== rule.dates.length || (rule.kind === "together" && (!rule.session || !value.allowed_sessions.includes(rule.session))));
  const preferences = { ...value, colleague_rules: rules.map(({ kind, staff_ids, session, dates }) => ({ kind, staff_ids, session, dates })) };
  const other = peers.filter(s => s.id !== staff.id);
  function change<K extends keyof SchedulePreferences>(key: K, next: SchedulePreferences[K]) { setValue(v => ({ ...v, [key]: next })); }
  function codes(selected: SessionCode[], onChange: (v: SessionCode[]) => void, permitted: readonly SessionCode[] = SESSION_CODES) {
    return <div className="ops-preference-codes">{SESSION_CODES.map(code => <label key={code}><input type="checkbox" checked={selected.includes(code)} disabled={!permitted.includes(code) && !selected.includes(code)} onChange={e => onChange(e.target.checked ? [...selected, code] : selected.filter(s => s !== code))} />{code}</label>)}</div>;
  }
  return <section className="ops-panel ops-preferences"><div className="ops-section-heading"><div><h2>Preferensi Jadwal</h2><p className="ops-muted">6 hari kerja, 1 hari off. Berlaku saat membuat sisa jadwal.</p></div></div>
    <OperationForm action="schedule_preferences" label="Simpan preferensi" submitDisabled={invalidRules || !sessionWeightsValid(value.session_weights, value.allowed_sessions)} data={{ staff_id: staff.id, version, preferences }}>
      <SessionPreferenceTable value={value} onChange={setValue} />
      <label className="ops-regular-off">Hari off rutin<select value={value.off_day ?? ""} onChange={e => change("off_day", e.target.value ? Number(e.target.value) : null)}><option value="">Otomatis</option>{WEEKDAYS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}</select></label>
      <details className="ops-preference-details"><summary>Sesi khusus per hari</summary>{WEEKDAYS.map((name, i) => <div className="ops-preference-day" key={name}><span>{name}</span>{codes(value.day_sessions[String(i + 1)] || [], next => { const days = { ...value.day_sessions }; if (next.length) days[String(i + 1)] = next; else delete days[String(i + 1)]; change("day_sessions", days); }, value.allowed_sessions)}</div>)}<p className="ops-muted">Kosong mengikuti sesi yang diizinkan.</p></details>
      <details className="ops-preference-details"><summary>Pengecualian tanggal</summary>{value.date_overrides.map((row, i) => <div className="ops-preference-override" key={i}><input aria-label={`Tanggal pengecualian ${i + 1}`} type="date" required value={row.date} onChange={e => change("date_overrides", value.date_overrides.map((r, j) => i === j ? { ...r, date: e.target.value } : r))} /><select aria-label={`Sesi pengecualian ${i + 1}`} value={row.session} onChange={e => change("date_overrides", value.date_overrides.map((r, j) => i === j ? { ...r, session: e.target.value as SessionCode | "off" } : r))}><option value="off">Off</option>{[...new Set([...value.allowed_sessions, ...(row.session !== "off" ? [row.session] : [])])].map(s => <option key={s} value={s} disabled={!value.allowed_sessions.includes(s)}>{s}{!value.allowed_sessions.includes(s) ? " (tidak diizinkan)" : ""}</option>)}</select><button type="button" className="ops-link" onClick={() => change("date_overrides", value.date_overrides.filter((_, j) => i !== j))}>Hapus</button></div>)}<button type="button" className="ops-secondary" disabled={value.date_overrides.length >= 62} onClick={() => change("date_overrides", [...value.date_overrides, { date: "", session: "off" }])}>Tambah tanggal</button></details>
      <ScheduleColleagueRules rules={rules} onChange={setRules} peers={other} allowed={value.allowed_sessions} />
      {invalidRules && <p className="ops-muted" role="status">Lengkapi rekan, sesi, dan tanggal pada aturan sebelum menyimpan.</p>}
    </OperationForm>
  </section>;
}
