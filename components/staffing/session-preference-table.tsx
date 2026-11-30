"use client";
import { useState } from "react";
import { SESSION_CODES, type SchedulePreferences, type SessionCode } from "@/lib/staffing/schedule-preferences";
import { allowedSessionWeights, equalSessionWeights, prioritySessionWeights, rebalanceSessionWeights } from "@/lib/staffing/schedule-weights";
import { SESSION_COLORS } from "@/lib/staffing/schedule";

export function SessionPreferenceTable({ value, onChange }: { value: SchedulePreferences; onChange: (value: SchedulePreferences) => void }) {
  const [editing, setEditing] = useState<{ code: SessionCode; text: string } | null>(null);
  function allow(code: SessionCode, checked: boolean) {
    const allowed = SESSION_CODES.filter(s => s === code ? checked : value.allowed_sessions.includes(s));
    if (!allowed.length) return;
    onChange({ ...value, allowed_sessions: allowed, preferred_sessions: value.preferred_sessions.filter(s => allowed.includes(s)), session_weights: allowedSessionWeights(value.session_weights, value.allowed_sessions, allowed) });
  }
  function priority(code: SessionCode, checked: boolean) {
    const preferred = SESSION_CODES.filter(s => s === code ? checked : value.preferred_sessions.includes(s));
    onChange({ ...value, preferred_sessions: preferred, session_weights: prioritySessionWeights(value.allowed_sessions, preferred) });
  }
  return <div className="ops-session-preferences">
    <div className="ops-preference-table-wrap"><table className="ops-preference-table"><caption className="ops-sr-only">Sesi yang diizinkan, prioritas, dan bobot penjadwalan</caption><thead><tr><th scope="col">Sesi</th><th scope="col">Diizinkan</th><th scope="col">Prioritas</th><th scope="col">Bobot</th></tr></thead><tbody>{SESSION_CODES.map(code => {
      const allowed = value.allowed_sessions.includes(code);
      return <tr key={code} className={allowed ? "" : "is-disabled"}><th scope="row"><span className="ops-session-code"><i style={{ background: SESSION_COLORS[code].color }} />{code}</span></th><td><label className="ops-preference-toggle" title={allowed && value.allowed_sessions.length === 1 ? "Izinkan sesi lain sebelum menonaktifkan sesi ini" : undefined}><input aria-label={`Izinkan ${code}`} type="checkbox" checked={allowed} disabled={allowed && value.allowed_sessions.length === 1} onChange={e => allow(code, e.target.checked)} /></label></td><td><label className="ops-preference-toggle"><input aria-label={`Prioritas ${code}`} type="checkbox" checked={value.preferred_sessions.includes(code)} disabled={!allowed} onChange={e => priority(code, e.target.checked)} /></label></td><td><div className="ops-weight-input"><input aria-label={`Bobot ${code}`} type="number" min={0} max={100} step={0.1} disabled={!allowed} readOnly={allowed && value.allowed_sessions.length === 1} value={!allowed ? 0 : editing?.code === code ? editing.text : value.session_weights[code] ?? 0} onFocus={() => setEditing({ code, text: String(value.session_weights[code] ?? 0) })} onBlur={() => setEditing(null)} onChange={e => {
        const text = e.target.value; setEditing({ code, text });
        if (text !== "" && Number.isFinite(Number(text))) { const percent = Math.max(0, Math.min(100, Number(text))); setEditing({ code, text: String(percent) }); onChange({ ...value, session_weights: rebalanceSessionWeights(value.session_weights, value.allowed_sessions, code, percent) }); }
      }} /><span aria-hidden="true">%</span></div></td></tr>;
    })}</tbody></table></div>
    <div className="ops-weight-footer"><div><strong>Total 100%</strong><small>Bobot lain menyesuaikan otomatis.</small></div><button className="ops-secondary" type="button" onClick={() => { setEditing(null); onChange({ ...value, session_weights: equalSessionWeights(value.allowed_sessions) }); }}>Bagi rata</button></div>
  </div>;
}
