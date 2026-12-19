import { parseFormEntry } from "@/lib/stock-opname/forms";
import { saveFormEntry } from "@/lib/stock-opname/form-service";
import { respondToStockSession } from "@/lib/stock-opname/session-service";
import { employeeSubmissionError, readEmployeeSubmission } from "@/lib/operations/employee-requests";
export const dynamic = "force-dynamic";
// Employee entry and ownership actions only.
export async function POST(request: Request) {
  try {
    const body = await readEmployeeSubmission(request);
    const action = await respondToStockSession(body);
    if (action) return action;
    const input = parseFormEntry(body);
    const result = await saveFormEntry(input, "employee-form");
    return Response.json(result, { status: result.replayed ? 200 : 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeSubmissionError(error); }
}
