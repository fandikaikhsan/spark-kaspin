import { roleAbbreviationPattern, validMonday } from "@/lib/staffing/schedule";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { staffingActor, staffingResponse, StaffingError } from "@/lib/staffing/service";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const store = new URL(request.url).searchParams.get("store");
    if (!store || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(store)) throw new StaffingError("Pilih store yang valid.", 400);
    const { data, error } = await getSupabaseAdmin().rpc("staffing_store_schedule_settings", { ...await staffingActor(), p_store: store });
    if (error?.message === "FORBIDDEN") throw new StaffingError("Access denied", 403);
    if (error) throw new StaffingError("Pengaturan store belum dapat dimuat. Pastikan migration terbaru sudah diterapkan.", 503);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return staffingResponse(error); }
}
export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if ((origin && new URL(origin).host !== new URL(request.url).host) || !request.headers.get("content-type")?.startsWith("application/json")) throw new StaffingError("Invalid request origin or content type", 403);
    const body = await request.json();
    if (!body || typeof body !== "object" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.store_id || "") || typeof body.version !== "string" || !Array.isArray(body.roles) || body.roles.length > 50 || !Array.isArray(body.sessions) || body.sessions.length !== 5) throw new StaffingError("Pengaturan sesi dan peran tidak valid.", 400);
    for (const role of body.roles) {
      if (!role || typeof role !== "object" || Array.isArray(role)) throw new StaffingError("Role tidak valid.", 400);
      const code = role.abbreviation;
      if (code !== undefined && code !== null
          && (typeof code !== "string" || (code.trim() && !roleAbbreviationPattern.test(code.trim().toUpperCase())))) {
        throw new StaffingError("Singkatan role harus 1–8 karakter, menggunakan huruf, angka, atau tanda hubung.", 400);
      }
    }
    const weekly = body.week_start !== undefined;
    if (weekly && (typeof body.week_start !== "string" || !validMonday(body.week_start) || typeof body.schedule_version !== "string")) throw new StaffingError("Minggu tidak valid.", 400);
    const { data, error } = await getSupabaseAdmin().rpc(weekly ? "staffing_save_schedule_settings_week" : "staffing_save_schedule_settings", { ...await staffingActor(), p_store: body.store_id, p_version: body.version, p_roles: body.roles, p_sessions: body.sessions, ...(weekly ? { p_week: body.week_start, p_schedule_version: body.schedule_version } : {}) });
    if (error?.message === "FORBIDDEN") throw new StaffingError("Access denied", 403);
    if (error?.message === "SCHEDULE_STALE") throw new StaffingError("Pengaturan berubah sejak dibuka. Tutup pengaturan dan muat ulang jadwal.", 409);
    if (error?.message.includes("staffing_schedule_roles_active_abbreviation")) throw new StaffingError("Singkatan role harus berbeda dalam cabang yang sama.", 400);
    if (error) throw new StaffingError("Pengaturan gagal disimpan. Periksa role, waktu sesi, warna, dan target pria (tidak melebihi target staff).", 400);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return staffingResponse(error); }
}
