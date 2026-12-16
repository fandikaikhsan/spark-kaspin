import { readPricedReceiving } from "@/lib/receiving/request";
import { saveReceiving } from "@/lib/receiving/service";
import { employeeSubmissionError } from "@/lib/operations/employee-requests";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    const { input, details } = await readPricedReceiving(request);
    const result = await saveReceiving(input, "employee-form", details);
    return Response.json(result, { status: result.replayed ? 200 : 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeSubmissionError(error); }
}
