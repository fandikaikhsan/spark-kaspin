import { requireItemManager, itemErrorResponse, readItemBody } from "@/lib/items/auth";
import { parseReceiving, parseReceivingUuid } from "@/lib/receiving/model";
import { getReceivingPhoto, listReceivings, saveReceiving } from "@/lib/receiving/service";
import { readPricedReceiving } from "@/lib/receiving/request";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requireItemManager();
    const params = new URL(request.url).searchParams;
    const photo = params.get("photo");
    if (photo === "receipt" || photo === "goods") {
      const id = parseReceivingUuid(params.get("id"), "ID penerimaan");
      return new Response(await getReceivingPhoto(id, photo), { headers: {
        "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      } });
    }
    const value = params.get("store");
    const storeId = value ? parseReceivingUuid(value, "Toko") : undefined;
    return Response.json({ receivings: await listReceivings(storeId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return itemErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const session = await requireItemManager();
    let result;
    if (request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) {
      const { input, details } = await readPricedReceiving(request, session.username);
      result = await saveReceiving(input, session.username, details);
    } else {
      result = await saveReceiving(parseReceiving(await readItemBody(request)), session.username);
    }
    return Response.json(result, { status: result.replayed ? 200 : 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return itemErrorResponse(error); }
}
