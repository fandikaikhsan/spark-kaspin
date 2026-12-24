import { ItemError } from "@/lib/items/model";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { parseFormRevision } from "./forms";
import { stockFormError } from "./form-service";
import { parseStockUuid } from "./model";
import { COUNTERS } from "./template";

type StartResult = { active: true } | { active: false; owner: string; sessionId: string };

export async function respondToStockSession(body: unknown, managerName?: string): Promise<Response | undefined> {
  if (!body || typeof body !== "object" || !("action" in body)) return;
  const input = body as Record<string, unknown>;
  const actor = managerName ?? "employee-form";
  const headers = { "Cache-Control": "no-store" };

  if (input.action === "start") {
    const counter = managerName ?? COUNTERS.find(name => name === input.countedBy);
    if (!counter) throw new ItemError("Pilih nama yang melakukan stock opname.");
    const { data, error } = await getSupabaseAdmin().rpc("start_stock_opname_session", {
      p_id: parseStockUuid(input.id, "Sesi hitung"),
      p_store: parseStockUuid(input.storeId, "Toko"),
      p_form: parseStockUuid(input.formId, "Formulir"),
      p_revision: parseFormRevision(input.revision),
      p_counter: counter,
      p_submitter: actor,
    });
    if (error) stockFormError(error);
    const result = data as StartResult;
    if (result.active) return Response.json({ active: true }, { headers });
    return Response.json({
      owner: result.owner,
      error: `Sedang dihitung oleh ${result.owner}.`,
      ...(managerName === undefined ? {} : { sessionId: result.sessionId }),
    }, { status: 409, headers });
  }

  if (input.action === "status") {
    const { data, error } = await getSupabaseAdmin().from("stock_opname_sessions")
      .select("outcome").eq("id", parseStockUuid(input.id, "Sesi hitung")).eq("submitted_by", actor).maybeSingle();
    if (error) stockFormError(error);
    if (data?.outcome === "submitted") return Response.json({ state: "submitted" }, { headers });
    return Response.json({ state: data && data.outcome === null ? "active" : "closed" }, { headers });
  }

  if (input.action === "cancel" || (input.action === "abandon" && managerName !== undefined)) {
    const { error } = await getSupabaseAdmin().rpc("close_stock_opname_session", {
      p_id: parseStockUuid(input.id, "Sesi hitung"),
      p_actor: actor,
      p_abandon: input.action === "abandon",
    });
    if (error) stockFormError(error);
    return Response.json({ closed: true }, { headers });
  }
  throw new ItemError("Tindakan stock opname tidak tersedia.");
}
