import { itemErrorResponse, readItemBody, requireItemManager } from "@/lib/items/auth";
import { handleAdjustmentAction } from "@/lib/operations/adjustment-service";

export async function POST(request: Request) {
  try {
    const session = await requireItemManager();
    const result = await handleAdjustmentAction(await readItemBody(request), session);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return itemErrorResponse(error);
  }
}
