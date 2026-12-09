import { requireItemManager, itemErrorResponse, readItemBody } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { parseProductId, parseProductInput } from "@/lib/catalogue-products/model";
import { saveProduct, deleteProduct, setProductActive } from "@/lib/catalogue-products/service";
type Context = { params: Promise<{ id: string }> };
export async function PATCH(request: Request, context: Context) {
  try { const actor=await requireItemManager(); const id = parseProductId((await context.params).id); const body=await readItemBody(request);
    if(body&&typeof body==="object"&&!Array.isArray(body)&&"action" in body){if(body.action!=="archive"&&body.action!=="restore")throw new ItemError("Unknown product action");await setProductActive(id,body.action==="restore");}
    else await saveProduct(id,parseProductInput(body),actor);return Response.json({ id }, { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return itemErrorResponse(error); }
}
export async function DELETE(_request: Request, context: Context) {
  try { await requireItemManager(); await deleteProduct(parseProductId((await context.params).id)); return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return itemErrorResponse(error); }
}
