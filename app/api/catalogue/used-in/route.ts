import { itemErrorResponse, requireItemManager } from "@/lib/items/auth";
import { ItemError, parseItemId } from "@/lib/items/model";
import { loadMenuCatalog } from "@/lib/menu/service";
import { findCatalogueUsage } from "@/lib/catalogue-usage";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireItemManager();
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind");
    if (kind !== "item" && kind !== "product" && kind !== "menu") throw new ItemError("Choose an Item, Product, or Menu");
    const id = parseItemId(params.get("id"));
    const catalog = await loadMenuCatalog();
    const records = kind === "item" ? catalog.items : kind === "product" ? catalog.products : catalog.menus;
    if (!records.some(record => record.id === id)) throw new ItemError("Catalogue record not found", 404);
    return Response.json(findCatalogueUsage({ kind, id }, catalog), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return itemErrorResponse(error);
  }
}
