import { itemErrorResponse, requireItemManager } from "@/lib/items/auth";
import { getOperation, listOperations } from "@/lib/operations/inventory-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireItemManager();
    const params = new URL(request.url).searchParams;
    const source = params.get("source");
    const result = source !== null
      ? await getOperation(params.get("kind") ?? "", params.get("store") ?? "", source)
      : await listOperations(params);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return itemErrorResponse(error); }
}
