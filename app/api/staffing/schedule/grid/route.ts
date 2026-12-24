import { validDate } from "@/lib/staffing/operations-model";
import { operationsRpc, staffId } from "@/lib/staffing/operations-service";
import { StaffingError, staffingResponse } from "@/lib/staffing/service";
import type { ScheduleCellChange } from "@/lib/staffing/schedule-grid";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const version = /^[a-f0-9]{32}$/;

export async function GET(request: Request) {
  try {
    const parameters = new URL(request.url).searchParams;
    const p_store = staffId(parameters.get("store"));
    if (parameters.has("staff")) {
      const p_month = parameters.get("month");
      if (!validDate(p_month) || !p_month.endsWith("-01")) throw new StaffingError("Select a valid month.", 400);
      const summary = await operationsRpc("staffing_schedule_month_summary", {
        p_store, p_staff: staffId(parameters.get("staff")), p_month,
      });
      return Response.json(summary, { headers });
    }
    const p_from = parameters.get("from");
    const p_to = parameters.get("to");
    if (!validDate(p_from) || !validDate(p_to) || p_to < p_from || Date.parse(p_to) - Date.parse(p_from) > 30 * 86_400_000) {
      throw new StaffingError("Select a valid schedule period.", 400);
    }
    return Response.json(await operationsRpc("staffing_schedule_grid", { p_store, p_from, p_to }), { headers });
  } catch (error) {
    return staffingResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if ((origin && new URL(origin).host !== new URL(request.url).host)
        || !request.headers.get("content-type")?.startsWith("application/json")) throw new StaffingError("Invalid request.", 403);
    const body = await request.json();
    if (!body || typeof body !== "object" || !Array.isArray(body.changes) || body.changes.length < 1
        || body.changes.length > 1000 || typeof body.settings_version !== "string" || !version.test(body.settings_version)) {
      throw new StaffingError("Invalid schedule changes.", 400);
    }
    const changes = (body.changes as unknown[]).map((raw): ScheduleCellChange => {
      if (!raw || typeof raw !== "object") throw new StaffingError("Invalid schedule assignment.", 400);
      const change = raw as Record<string, unknown>;
      const { day, mode, session_code, role_ids } = change;
      if (!validDate(day) || typeof change.version !== "string"
          || (change.version !== "empty" && !version.test(change.version)) || (mode !== "shift" && mode !== "off" && mode !== "clear")
          || (session_code !== null && (typeof session_code !== "string" || !/^S[1-5]$/.test(session_code)))
          || !Array.isArray(role_ids) || role_ids.length > 10) throw new StaffingError("Invalid schedule assignment.", 400);
      return {
        staff_id: staffId(change.staff_id), day, version: change.version, mode,
        session_code, role_ids: role_ids.map(staffId),
      };
    }).sort((a, b) => a.staff_id.localeCompare(b.staff_id) || a.day.localeCompare(b.day));
    return Response.json(await operationsRpc("staffing_save_schedule_grid", {
      p_store: staffId(body.store), p_key: staffId(body.operation_id), p_settings_version: body.settings_version, p_changes: changes,
    }), { headers });
  } catch (error) {
    if (error instanceof StaffingError) {
      const conflict: Record<string,string> = {
        SCHEDULE_STALE: "The schedule changed while you were editing. Reload it before saving again.",
        SCHEDULE_OVERLAP: "This change overlaps another shift, possibly at another branch.",
        SCHEDULE_LOCKED: "This shift already has attendance or an attendance check in progress.",
      };
      if (conflict[error.message]) return staffingResponse(new StaffingError(conflict[error.message], 409));
    }
    return staffingResponse(error);
  }
}
