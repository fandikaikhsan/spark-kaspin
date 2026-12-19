import { requireItemManager, itemErrorResponse, readItemBody } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { createCatalogueCategory, deleteCatalogueCategory, listCatalogueCategories, updateCatalogueCategory } from "@/lib/catalogue-categories";
import { parseCategoryName } from "@/lib/products/model";
import { createCategory, listCategories } from "@/lib/products/service";
import { parseStockUuid } from "@/lib/stock-opname/model";
export const dynamic = "force-dynamic";
function categoryScope(request: Request) {
  const scope = new URL(request.url).searchParams.get("scope");
  if (scope === null || scope === "menu") return null;
  if (scope === "item" || scope === "product") return scope;
  throw new ItemError("Choose an Item, Product, or Menu category list");
}

export async function GET(request: Request) {
  try {
    await requireItemManager();
    const scope = categoryScope(request);
    const categories = scope ? await listCatalogueCategories(scope) : await listCategories();
    return Response.json({ categories }, { headers: { "Cache-Control": "no-store" } });
  }
  catch (error) { return itemErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    await requireItemManager();
    const scope = categoryScope(request);
    const body = await readItemBody(request);
    const name = parseCategoryName(body && typeof body === "object" ? (body as Record<string, unknown>).name : undefined);
    const category = scope ? await createCatalogueCategory(scope, name) : await createCategory(name);
    return Response.json({ category }, { status: 201, headers: { "Cache-Control": "no-store" } });
  }
  catch (error) { return itemErrorResponse(error); }
}

export async function PATCH(request: Request) {
  try {
    await requireItemManager();
    const scope = categoryScope(request) ?? "menu";
    const body = await readItemBody(request) as Record<string, unknown> | null;
    const category = await updateCatalogueCategory(scope, parseStockUuid(body?.id, "Category"), parseCategoryName(body?.name));
    return Response.json({ category }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return itemErrorResponse(error); }
}

export async function DELETE(request: Request) {
  try {
    await requireItemManager();
    const scope = categoryScope(request) ?? "menu";
    const id = parseStockUuid(new URL(request.url).searchParams.get("id"), "Category");
    await deleteCatalogueCategory(scope, id);
    return Response.json({ deleted: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return itemErrorResponse(error); }
}
