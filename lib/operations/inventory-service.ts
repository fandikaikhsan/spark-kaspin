import { ItemError } from "@/lib/items/model";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { OPERATION_PAGE_SIZE, isOperationKind, type InventoryEntryKind, type Operation, type OperationBranch, type OperationDetail, type OperationKind, type OperationLine, type OperationPage, type OperationStatus } from "./inventory-model";
import { loadSaleInventory } from "./inventory-sale-preview";
import type { ReceivingPhoto } from "@/lib/receiving/model";
import type { AdjustmentDirection, AdjustmentEntry, AdjustmentReason, PlannedAdjustmentMovement } from "./adjustment-model";

const columns = "store_id,store_name,location_code,time_zone,kind,status,source_id,source_reference,reference,effective_at,recorded_at,actor";
const adjustmentColumns = `${columns},entry_reason,entry_direction` as const;
const entryViews: Record<InventoryEntryKind, string> = {
  adjustment: "inventory_adjustment_entries", receiving: "inventory_receiving_entries", stock_opname: "inventory_stock_opname_entries",
};
const receiptMoney = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
type Header = {
  store_id: string; store_name: string; location_code: string | null; time_zone: string; kind: OperationKind;
  status: OperationStatus; source_id: string; source_reference: string; reference: string; effective_at: string;
  recorded_at: string | null; actor: string;
  entry_reason?: AdjustmentReason | "reversal"; entry_direction?: AdjustmentDirection;
};

function operation(row: Header): Operation {
  return { storeId: row.store_id, storeName: row.store_name, locationCode: row.location_code, timeZone: row.time_zone,
    kind: row.kind, status: row.status, sourceId: row.source_id, sourceReference: row.source_reference,
    reference: row.reference, effectiveAt: row.effective_at, recordedAt: row.recorded_at, actor: row.actor,
    entryReason: row.entry_reason, entryDirection: row.entry_direction };
}

function check(error: { code: string; message: string } | null) {
  if (!error) return;
  if (["42P01", "42703", "42883", "PGRST202", "PGRST205"].includes(error.code)) {
    throw new ItemError("Inventory Operations needs its database migration.", 503);
  }
  throw new Error(`Could not load Operations: ${error.message}`);
}

function storeFilter(value: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new ItemError("Choose a valid branch.");
  }
  return value;
}

function dateFilter(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ItemError("Choose a valid date.");
  }
  return value;
}

export async function listOperationBranches(): Promise<OperationBranch[]> {
  const { data, error } = await getSupabaseAdmin().from("stores").select("id,name,location_code").eq("active", true).order("name");
  check(error);
  return (data ?? []).map((row) => ({ id: row.id, name: row.name, locationCode: row.location_code }));
}

export async function listOperations(query: URLSearchParams): Promise<OperationPage> {
  return listRows(query);
}

export async function listInventoryEntries(kind: string, query: URLSearchParams): Promise<OperationPage> {
  if (!Object.hasOwn(entryViews, kind)) throw new ItemError("Choose an inventory entry type.");
  return listRows(query, kind as InventoryEntryKind);
}

async function listRows(query: URLSearchParams, entryKind?: InventoryEntryKind): Promise<OperationPage> {
  const store = query.get("store");
  const kind = entryKind ?? query.get("kind");
  const status = entryKind === "adjustment" ? query.get("status") : null;
  const from = query.get("from");
  const through = query.get("through");
  const search = query.get("q")?.trim().slice(0, 120);
  const compactReference = search?.match(/^(SO|RCV|R|A)-([0-9]+)$/i);
  const saleCode = !entryKind ? search?.match(/^S-(.+)$/i)?.[1] : undefined;
  const wanted = Number(query.get("page"));
  const page = Number.isSafeInteger(wanted) ? Math.max(1, Math.min(wanted, 1_000_000)) : 1;
  const ascending = query.get("sort") === "oldest";
  if (kind && !isOperationKind(kind)) throw new ItemError("Choose a valid operation type.");
  if (status && status !== "pending" && status !== "posted") throw new ItemError("Choose a valid adjustment status.");
  if (from && through && from > through) throw new ItemError("The end date must follow the start date.");

  function filtered() {
    let request = getSupabaseAdmin().from(entryKind ? entryViews[entryKind] : "inventory_operations")
      .select(entryKind === "adjustment" ? adjustmentColumns : columns, { count: "exact" });
    if (store) request = request.eq("store_id", storeFilter(store));
    if (kind) request = request.eq("kind", kind);
    if (status) request = request.eq("status", status);
    if (from) request = request.gte("local_date", dateFilter(from));
    if (through) request = request.lte("local_date", dateFilter(through));
    if (compactReference) {
      const prefix = compactReference[1].toUpperCase();
      request = request.eq("kind", prefix === "SO" ? "stock_opname" : prefix === "A" ? "adjustment" : "receiving")
        .like("number", `${compactReference[2]}%`);
    } else if (search) {
      if (saleCode) request = request.eq("kind", "sale");
      request = request.ilike("search_text", `%${(saleCode ?? search).replace(/[\\%_*]/g, "\\$&")}%`);
    }
    return request.order("effective_at", { ascending }).order("store_id").order("kind").order("source_id");
  }

  const start = (page - 1) * OPERATION_PAGE_SIZE;
  let result = await filtered().range(start, start + OPERATION_PAGE_SIZE - 1).overrideTypes<Header[], { merge: false }>();
  if (result.error?.code === "PGRST103" && page > 1) {
    const fallback = new URLSearchParams(query);
    fallback.delete("page");
    return listRows(fallback, entryKind);
  }
  check(result.error);
  const last = Math.max(1, Math.ceil((result.count ?? 0) / OPERATION_PAGE_SIZE));
  if (page > last) {
    const offset = (last - 1) * OPERATION_PAGE_SIZE;
    result = await filtered().range(offset, offset + OPERATION_PAGE_SIZE - 1).overrideTypes<Header[], { merge: false }>();
    check(result.error);
  }
  return { rows: (result.data ?? []).map(operation), total: result.count ?? 0, page: Math.min(page, last) };
}

export async function getOperation(kind: string, store: string, source: string): Promise<OperationDetail> {
  if (!isOperationKind(kind) || !source || source.length > 300) throw new ItemError("Operation not found.", 404);
  const db = getSupabaseAdmin();
  const { data, error } = await db.from(kind === "adjustment" ? entryViews.adjustment : "inventory_operations")
    .select(kind === "adjustment" ? adjustmentColumns : columns)
    .eq("store_id", storeFilter(store)).eq("kind", kind).eq("source_id", source).maybeSingle().overrideTypes<Header, { merge: false }>();
  check(error);
  if (!data) throw new ItemError("Operation not found.", 404);
  const header = operation(data);
  if (kind === "sale") return { operation: header, ...await loadSaleInventory(header) };

  if (kind === "receiving") {
    const [received, posted, receipt] = await Promise.all([
      db.from("receiving_lines").select("item_id,item_name,quantity,received_uom,received_conversion,base_uom,line_total").eq("receiving_id", source).order("line_number"),
      db.from("inventory_movements").select("item_id,item_name,quantity_delta,main_unit").eq("store_id", store).eq("kind", kind).eq("source_id", source).order("item_name").order("item_id"),
      db.from("receivings").select("supplier,note,shipping_amount,tax_amount,photos:receiving_photos(kind)").eq("id", source).eq("store_id", store).maybeSingle(),
    ]);
    check(received.error);
    check(posted.error);
    check(receipt.error);
    return { operation: header, issues: [],
      receiving: receipt.data ? {
        supplier: receipt.data.supplier ?? undefined, note: receipt.data.note ?? undefined,
        shipping: receipt.data.shipping_amount == null ? undefined : Number(receipt.data.shipping_amount),
        tax: receipt.data.tax_amount == null ? undefined : Number(receipt.data.tax_amount),
        photos: (receipt.data.photos as { kind: ReceivingPhoto }[]).map((photo) => photo.kind),
      } : undefined,
      lines: (received.data ?? []).map((row) => ({
        key: row.item_id, name: row.item_name, quantity: Number(row.quantity), unit: row.received_uom,
        context: row.line_total == null ? undefined : `Rp ${receiptMoney.format(row.line_total)} · Rp ${receiptMoney.format(
          Number(row.line_total) / (Number(row.quantity) * Number(row.received_conversion)),
        )} / ${row.base_uom}`,
      })),
      movements: (posted.data ?? []).map((row) => ({ key: row.item_id, name: row.item_name, quantity: Number(row.quantity_delta), unit: row.main_unit })),
    };
  }
  if (kind === "adjustment") {
    const [entry, posted, reversal] = await Promise.all([
      db.from("inventory_adjustments").select("reason,note,entries,reverses_id,posted_at,planned_movements").eq("id", source).eq("store_id", store).single(),
      db.from("inventory_movements").select("item_id,item_name,quantity_delta,main_unit").eq("store_id", store).eq("kind", kind).eq("source_id", source).order("item_name").order("item_id"),
      db.from("inventory_adjustments").select("id,reference_number").eq("store_id", store).eq("reverses_id", source).maybeSingle(),
    ]);
    check(entry.error);
    check(posted.error);
    check(reversal.error);
    if (!entry.data) throw new ItemError("Adjustment not found.", 404);
    const adjustment: NonNullable<OperationDetail["adjustment"]> = {
      reason: entry.data.reason as AdjustmentReason | "reversal", note: entry.data.note,
      postedAt: entry.data.posted_at ?? undefined,
    };
    if (entry.data.posted_at && header.status === "pending") header.status = "posted";
    if (header.status === "pending" && Array.isArray(entry.data.planned_movements)) {
      adjustment.planned = (entry.data.planned_movements as PlannedAdjustmentMovement[]).map((line) => ({
        key: line.itemId, name: line.name, quantity: Number(line.quantityDelta), unit: line.unit,
      }));
    }
    if (entry.data.reverses_id) {
      const original = await db.from("inventory_adjustments").select("id,reference_number").eq("store_id", store).eq("id", entry.data.reverses_id).single();
      check(original.error);
      if (original.data) adjustment.reverses = { id: original.data.id, referenceNumber: Number(original.data.reference_number) };
    }
    if (reversal.data) adjustment.reversedBy = { id: reversal.data.id, referenceNumber: Number(reversal.data.reference_number) };
    return { operation: header, issues: [], adjustment,
      lines: (entry.data.entries as AdjustmentEntry[]).map((line, index) => ({
        key: `${index}/${line.targetId}`, name: line.name, quantity: Number(line.quantity), unit: line.unit,
        context: line.kind === "item" ? "Item" : "Product",
      })),
      movements: (posted.data ?? []).map((row) => ({ key: row.item_id, name: row.item_name, quantity: Number(row.quantity_delta), unit: row.main_unit })),
    };
  }

  const counted = await db.from("stock_opname_lines").select("field_key,name,quantity,uom,section_name,needs_restock")
    .eq("stock_opname_id", source).order("position").order("field_key");
  check(counted.error);
  const lines: OperationLine[] = (counted.data ?? []).map((row) => ({
    key: row.field_key, name: row.name, quantity: row.quantity === null ? null : Number(row.quantity), unit: row.uom ?? "",
    context: row.needs_restock === null ? row.section_name : row.needs_restock ? "Restock needed" : "No restock needed",
  }));
  return { operation: header, lines, movements: [], issues: ["Physical count recorded. No reconciliation has been posted."] };
}

export async function postSaleOperation(store: string, source: string): Promise<OperationDetail> {
  if (!source || source.length > 300) throw new ItemError("Sale not found.", 404);
  const branch = storeFilter(store);
  const { error } = await getSupabaseAdmin().rpc("post_inventory_sales", { p_store: branch, p_codes: [source] });
  check(error);
  return getOperation("sale", branch, source);
}
