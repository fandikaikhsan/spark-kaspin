import type { ScheduleLeave } from "@/lib/staffing/schedule-preferences";
const dateFormat = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
export function ScheduleLeaveBadges({ leaves, staffId }: { leaves: ScheduleLeave[]; staffId: string }) {
  return <>{leaves.filter(l => l.staff_id === staffId).map(l => <a key={l.id} className={`planner-leave-badge ${l.status === "approved" ? "is-approved" : "is-pending"}`} href={`/staffing/staff/${staffId}?tab=izin`} onPointerDown={e => e.stopPropagation()} title={l.dates.join(", ")}>{l.kind === "sick" ? "Sakit" : "Izin"} · {l.status === "approved" ? "Disetujui" : "Menunggu"}<small>{l.dates.slice(0, 2).map(d => dateFormat.format(new Date(d + "T00:00:00Z"))).join(", ")}{l.dates.length > 2 ? ` +${l.dates.length - 2}` : ""}</small></a>)}</>;
}
