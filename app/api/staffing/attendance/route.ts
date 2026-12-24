import { attendancePageSize, type AttendanceQueuePage } from "@/lib/staffing/attendance-queue";
import { validDate } from "@/lib/staffing/operations-model";
import { operationsRpc, staffId } from "@/lib/staffing/operations-service";
import { StaffingError, staffingResponse } from "@/lib/staffing/service";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const summary = params.get("summary") === "1";
    const from = params.get("from");
    const to = params.get("to");
    const page = Number(params.get("page") ?? 1);
    if ((from !== null && !validDate(from)) || (to !== null && !validDate(to)) ||
      (from && to && from > to) || !Number.isSafeInteger(page) || page < 1 || page > 2_147_483_647) {
      throw new StaffingError("Select a valid date range and page.", 400);
    }
    const data = await operationsRpc<AttendanceQueuePage>("staffing_attendance_queue", {
      p_store: staffId(params.get("store")),
      p_reviewed: params.get("view") === "reviewed",
      p_from: from,
      p_to: to,
      p_query: (params.get("query") ?? "").trim().slice(0, 160),
      p_oldest: params.get("order") === "oldest",
      p_page: summary ? 0 : page,
    });
    return Response.json(summary ? { pendingCount: data.pendingCount } : data, { headers });
  } catch (error) {
    return staffingResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if ((origin && new URL(origin).host !== new URL(request.url).host) ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
      throw new StaffingError("Invalid request", 403);
    }
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new StaffingError("Invalid request", 400);
    const { store, operationId, rows } = body;
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > attendancePageSize) {
      throw new StaffingError(`Select up to ${attendancePageSize} attendance records.`, 400);
    }
    const selected = rows.map(row => {
      if (typeof row?.version !== "string" || !/^[a-f0-9]{32}$/i.test(row.version)) {
        throw new StaffingError("Refresh the attendance record before approving it.", 409);
      }
      return { id: staffId(row.id), version: row.version };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const data = await operationsRpc("staffing_approve_attendance", {
      p_store: staffId(store), p_key: staffId(operationId), p_rows: selected,
    });
    return Response.json(data, { headers });
  } catch (error) {
    return staffingResponse(error);
  }
}
