import { NextRequest } from "next/server";
import { businessWindow, localClock } from "@/lib/analytics/dashboard";
import { isOnDuty, type DashboardShift } from "@/lib/analytics/dashboard-extras";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { listStores } from "@/lib/stores";

type ShiftRow = {
  staff_id: string; label: string; session_code: string | null; starts_at: string; ends_at: string;
  role_names: string[] | null; role_ids: string[] | null; staff: { full_name: string };
  attendance: Parameters<typeof isOnDuty>[0] | NonNullable<Parameters<typeof isOnDuty>[0]>[];
};

export async function GET(request: NextRequest) {
  const store = (await listStores(true)).find((branch) => branch.id === request.nextUrl.searchParams.get("store"));
  if (!store) return Response.json({ error: "Branch unavailable." }, { status: 404 });
  const now = new Date();
  const date = localClock(store.timeZone, now).date;
  const window = businessWindow(date, date, store.utcOffset, "calendar");
  const db = getSupabaseAdmin();
  const [result, settings] = await Promise.all([
    db.from("staffing_shifts").select("staff_id,label,session_code,starts_at,ends_at,role_ids,role_names,staff:staffing_staff!staffing_shifts_staff_id_fkey(full_name),attendance:staffing_sessions!staffing_sessions_shift_id_fkey(check_in_at,check_out_at,corrected_in_at,corrected_out_at,verification_state)")
      .eq("store_id", store.id).lt("starts_at", window.until).gt("ends_at", window.from)
      .order("starts_at").order("staff_id").returns<ShiftRow[]>(),
    db.rpc("staffing_schedule_settings", { p_store: store.id }),
  ]);
  if (result.error) return Response.json({ error: "Could not load scheduled staff." }, { status: 503 });
  const abbreviations = settings.data?.role_abbreviations as Record<string, string> | undefined;
  const shifts = new Map<string, DashboardShift>();
  for (const row of result.data ?? []) {
    const id = `${row.session_code || row.label}/${row.starts_at}/${row.ends_at}`;
    let shift = shifts.get(id);
    if (!shift) {
      const numbered = /^S(\d+)$/i.exec(row.session_code || "");
      shift = { id, label: numbered ? `Shift ${numbered[1]}` : row.label, startsAt: row.starts_at, endsAt: row.ends_at, people: [] };
      shifts.set(id, shift);
    }
    const roles = (row.role_names ?? []).map((name, index) => abbreviations?.[row.role_ids?.[index] ?? ""] || name);
    if (row.staff) shift.people.push({ id: row.staff_id, name: row.staff.full_name, roles, onDuty: isOnDuty(Array.isArray(row.attendance) ? row.attendance[0] ?? null : row.attendance, now.getTime()) });
  }
  for (const shift of shifts.values()) shift.people.sort((a, b) => a.name.localeCompare(b.name));
  return Response.json({ date, shifts: [...shifts.values()] }, { headers: { "Cache-Control": "no-store" } });
}
