import { requireItemManager, itemErrorResponse } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { MAX_REPORT_BYTES, PALU_LOCATION_CODE, parseKasirpintarReports } from "@/lib/pos/kasirpintar-import";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    await requireItemManager();
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) {
      throw new ItemError("Upload files from this dashboard.", 403);
    }
    if (Number(request.headers.get("content-length")) > MAX_REPORT_BYTES * 2 + 16_384) {
      throw new ItemError("Upload two XLSX files under 2 MB each.", 413);
    }
    let body: FormData;
    try { body = await request.formData(); }
    catch { throw new ItemError("Upload the two Kasirpintar XLSX reports."); }
    const headersFile = body.get("transactions");
    const detailsFile = body.get("items");
    const action = body.get("action");
    if (!(headersFile instanceof File) || !(detailsFile instanceof File) || (action !== "preview" && action !== "import")) {
      throw new ItemError("Upload both Kasirpintar reports.");
    }
    const db = getSupabaseAdmin();
    const { data: store, error } = await db.from("stores").select("id,name,utc_offset")
      .eq("location_code", PALU_LOCATION_CODE).eq("active", true).maybeSingle();
    if (error || !store) throw new ItemError("Palu is unavailable for import.", 503);
    const { rows, preview } = await parseKasirpintarReports(headersFile, detailsFile, { ...store, utcOffset: store.utc_offset });
    const result = { ...preview, storeId: store.id };
    const responseHeaders = { "Cache-Control": "no-store" };
    if (action === "preview") return Response.json(result, { headers: responseHeaders });

    const { data, error: importError } = await db.rpc("import_palu_kasirpintar_sales", {
      p_store: store.id, p_transactions: rows.transactions, p_items: rows.items,
    });
    if (importError) throw new ItemError("Could not save the Kasirpintar import.", 503);
    return Response.json({ ...result, ...data }, { headers: responseHeaders });
  } catch (error) {
    return itemErrorResponse(error);
  }
}
