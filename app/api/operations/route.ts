import { itemErrorResponse, requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { getOperation, listOperations, postSaleOperation } from "@/lib/operations/inventory-service";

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

export async function POST(request: Request) {
  try {
    await requireItemManager();
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) throw new ItemError("Post deductions from this dashboard.", 403);
    if (url.searchParams.get("kind") !== "sale") throw new ItemError("Choose a sale to post its deductions.");
    const result = await postSaleOperation(url.searchParams.get("store") ?? "", url.searchParams.get("source") ?? "");
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return itemErrorResponse(error); }
}
