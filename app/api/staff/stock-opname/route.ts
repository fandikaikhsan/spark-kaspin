import { parseFormEntry } from "@/lib/stock-opname/forms";
import { saveFormEntry } from "@/lib/stock-opname/form-service";
import { employeeSubmissionError, readEmployeeSubmission } from "@/lib/operations/employee-requests";
export const dynamic = "force-dynamic";
// Submission only. No anonymous history/catalog-management operations.
export async function POST(request: Request) {
  try {
    const input = parseFormEntry(await readEmployeeSubmission(request));
    const result = await saveFormEntry(input, "employee-form");
    return Response.json(result, { status: result.replayed ? 200 : 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeSubmissionError(error); }
}
