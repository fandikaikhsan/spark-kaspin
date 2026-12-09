import { requireItemManager, itemErrorResponse, readItemBody } from "@/lib/items/auth";
import { parseProductInput } from "@/lib/catalogue-products/model";
import { loadCatalog, saveProduct } from "@/lib/catalogue-products/service";
export const dynamic = "force-dynamic";
export async function GET() {
  try { await requireItemManager(); return Response.json(await loadCatalog(), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return itemErrorResponse(error); }
}
export async function POST(request: Request) {
  try { const actor=await requireItemManager(); return Response.json({ id: await saveProduct(null, parseProductInput(await readItemBody(request)),actor) }, { status: 201, headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return itemErrorResponse(error); }
}
