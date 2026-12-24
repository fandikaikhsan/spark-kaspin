import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { Operation, OperationDetail, OperationLine } from "./inventory-model";

function read<T>(result: { data: T; error: { message: string } | null }) {
  if (result.error) throw new Error(`Could not load sale inventory: ${result.error.message}`);
  return result.data;
}

export async function loadSaleInventory(operation: Operation): Promise<Pick<OperationDetail, "lines" | "issues" | "movements" | "sale">> {
  const db = getSupabaseAdmin();
  const [ticket, posting] = await Promise.all([
    db.from("pos_transaction_items").select("line_number,item_code,item_name,quantity,returned_quantity")
      .eq("store_id", operation.storeId).eq("transaction_code", operation.sourceId).order("line_number"),
    db.from("inventory_sale_postings").select("posted_at,issues")
      .eq("store_id", operation.storeId).eq("transaction_code", operation.sourceId).maybeSingle(),
  ]);
  const lines: OperationLine[] = (read(ticket) ?? []).map((line) => ({
    key: String(line.line_number), name: line.item_name, quantity: Number(line.quantity), unit: "",
    context: Number(line.returned_quantity) > 0 ? `${line.item_code} · Return recorded in POS` : line.item_code,
  }));
  const record = read(posting);
  if (record?.posted_at) {
    const posted = read(await db.from("inventory_movements").select("item_id,item_name,quantity_delta,main_unit")
      .eq("store_id", operation.storeId).eq("kind", "sale").eq("source_id", operation.sourceId).order("item_name").order("item_id")) ?? [];
    const issues = record.issues.length ? [...record.issues, "The previous ledger posting is still in effect."] : [];
    return { lines, issues, sale: { postedAt: record.posted_at },
      movements: posted.map((row) => ({ key: row.item_id, name: row.item_name, quantity: Number(row.quantity_delta), unit: row.main_unit })) };
  }
  const plan = read(await db.rpc("inventory_sale_plan", { p_store: operation.storeId, p_code: operation.sourceId })) as
    { issues: string[]; movements: OperationLine[] };
  return { lines, issues: record?.issues?.length ? record.issues : plan.issues, movements: plan.movements, sale: {} };
}
