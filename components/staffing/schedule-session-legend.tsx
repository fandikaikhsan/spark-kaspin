import { sessionColor, type ScheduleSession } from "@/lib/staffing/schedule";
export function ScheduleSessionLegend({ sessions }: { sessions: ScheduleSession[] }) {
  return <div className="planner-session-legend" aria-label="Warna sesi">{sessions.map(s => <span key={s.code}><i style={{ background: sessionColor(s).color }} />{s.code} {s.starts_at}–{s.ends_at}{s.ends_at <= s.starts_at ? " (+1)" : ""}</span>)}<small>Jam khusus memakai warna berdasarkan jam.</small></div>;
}
