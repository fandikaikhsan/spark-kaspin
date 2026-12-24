import { requireItemManager, itemErrorResponse } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { MAX_REPORT_BYTES, parseKasirpintarReports } from "@/lib/pos/kasirpintar-import";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { requireSameOriginUpload } from "@/lib/auth/upload-origin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    await requireItemManager();
    requireSameOriginUpload(request);
    if (Number(request.headers.get("content-length")) > MAX_REPORT_BYTES * 2 + 16_384) {
      throw new ItemError("The combined upload is over the 4 MB limit. Each report can be up to 2 MB.", 413);
    }
    let body: FormData;
    try { body = await request.formData(); }
    catch { throw new ItemError("Upload the two Kasirpintar reports."); }
    const headersFile = body.get("transactions");
    const detailsFile = body.get("items");
    const action = body.get("action");
    if (!(headersFile instanceof File) || !(detailsFile instanceof File) || (action !== "preview" && action !== "import")) {
      throw new ItemError("Upload both Kasirpintar reports.");
    }
    const db = getSupabaseAdmin();
    const { rows, preview, storeId } = await parseKasirpintarReports(headersFile, detailsFile, async (locationCode) => {
      const { data: store, error } = await db.from("stores").select("id,name,utc_offset")
        .eq("location_code", locationCode).eq("active", true).maybeSingle();
      if (error || !store) throw new ItemError("The branch matched to these Kasirpintar reports is unavailable.", 503);
      return { id: store.id, name: store.name, utcOffset: store.utc_offset };
    });
    const result = { ...preview, storeId };
    const responseHeaders = { "Cache-Control": "no-store" };
    if (action === "preview") return Response.json(result, { headers: responseHeaders });

    const { data, error: importError } = await db.rpc("import_kasirpintar_inventory_sales", {
      p_store: storeId, p_transactions: rows.transactions, p_items: rows.items,
    });
    if (importError) throw new ItemError("Could not save the Kasirpintar import.", 503);
    return Response.json({ ...result, ...data }, { headers: responseHeaders });
  } catch (error) {
    return itemErrorResponse(error);
  }
}
