import { itemErrorResponse, requireItemManager } from "@/lib/items/auth";
import { listInventoryEntries } from "@/lib/operations/inventory-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireItemManager();
    const params = new URL(request.url).searchParams;
    const result = await listInventoryEntries(params.get("kind") ?? "", params);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return itemErrorResponse(error);
  }
}
