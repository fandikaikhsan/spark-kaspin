import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { Store } from "@/lib/stores";
import { addDays, businessWindow, reportingDate, type DayBasis } from "./dashboard";
import type { DatedHourlyItemSale } from "./types";

export type ReportOrder = { transaction_code: string; business_date: string; business_hour: number; occurred_at: string; subtotal: number; grand_total: number; discount_amount: number | null };
export type ReportLine = { transaction_code: string; quantity: number; returned_quantity: number; gross_sales: number };

export async function applyMenuCategories(storeId: string, rows: DatedHourlyItemSale[]) {
  const codes = [...new Set(rows.map((row) => row.itemCode))].filter(Boolean);
  const labels = new Map<string, string>();
  const parents = new Map<string, string>();
  const db = getSupabaseAdmin();
  for (let offset = 0; offset < codes.length; offset += 100) {
    const { data, error } = await db.from("menu_offerings")
      .select("external_code,menu:menu_entries!menu_offerings_menu_id_fkey(parent_menu_id,category:categories(name))")
      .eq("store_id", storeId).eq("channel", "in_store").in("external_code", codes.slice(offset, offset + 100))
      .returns<{ external_code: string; menu: { category: { name: string } | null; parent_menu_id: string | null } | null }[]>();
    if (error) throw new Error("Could not load the menu categories for this branch.");
    for (const { external_code, menu } of data) {
      if (menu?.category?.name) labels.set(external_code, menu.category.name);
      else if (menu?.parent_menu_id) parents.set(external_code, menu.parent_menu_id);
    }
  }
  const parentIds = [...new Set(parents.values())];
  const parentLabels = new Map<string, string>();
  for (let offset = 0; offset < parentIds.length; offset += 100) {
    const { data, error } = await db.from("menu_entries").select("id,category:categories(name)")
      .in("id", parentIds.slice(offset, offset + 100)).returns<{ id: string; category: { name: string } | null }[]>();
    if (error) throw new Error("Could not load parent menu categories.");
    for (const { id, category } of data) if (category?.name) parentLabels.set(id, category.name);
  }
  for (const [code, parentId] of parents) {
    const label = parentLabels.get(parentId);
    if (label) labels.set(code, label);
  }
  return rows.map((row) => ({ ...row, category: labels.get(row.itemCode) ?? row.category }));
}

export async function loadOrders(store: Store, start: string, end: string, basis: DayBasis = "operating"): Promise<ReportOrder[]> {
  const window = businessWindow(start, end, store.utcOffset, basis);
  const rows: ReportOrder[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabaseAdmin().from("pos_transactions")
      .select("transaction_code,business_date,business_hour,occurred_at,subtotal,grand_total,discount_amount").eq("store_id", store.id)
      .gte("occurred_at", window.from).lt("occurred_at", window.until)
      .order("transaction_code").range(from, from + 999);
    if (error) throw new Error(`Could not load report transactions: ${error.message}`);
    rows.push(...(data || []).map((row) => ({ ...row, business_date: reportingDate(row.business_date, row.business_hour, basis) })));
    if (!data || data.length < 1000) return rows;
  }
}

export async function loadLines(store: Store, orders: ReportOrder[]): Promise<ReportLine[]> {
  const rows: ReportLine[] = [];
  for (let index = 0; index < orders.length; index += 150) {
    const codes = orders.slice(index, index + 150).map((order) => order.transaction_code);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await getSupabaseAdmin().from("pos_transaction_items")
        .select("transaction_code,quantity,returned_quantity,gross_sales").eq("store_id", store.id).in("transaction_code", codes)
        .order("transaction_code").order("line_number").range(from, from + 999);
      if (error) throw new Error(`Could not load report items: ${error.message}`);
      rows.push(...(data || []) as ReportLine[]);
      if (!data || data.length < 1000) break;
    }
  }
  return rows;
}

export async function loadHours(storeId: string, start: string | null, end: string, basis: DayBasis = "operating"): Promise<DatedHourlyItemSale[]> {
  const rows: DatedHourlyItemSale[] = [];
  for (let from = 0; ; from += 1000) {
    let query = getSupabaseAdmin().from("pos_hourly_item_net_sales")
      .select("business_date,business_hour,item_code,item_name,category,quantity,revenue")
      .eq("store_id", storeId).lte("business_date", basis === "operating" ? addDays(end, 1) : end);
    if (start) query = query.gte("business_date", start);
    const { data, error } = await query.order("business_date").order("item_code").order("business_hour").range(from, from + 999);
    if (error) throw new Error(`Could not load hourly sales: ${error.message}`);
    for (const row of data || []) {
      const date = reportingDate(row.business_date, Number(row.business_hour), basis);
      if ((!start || date >= start) && date <= end) rows.push({ date, hour: Number(row.business_hour), itemCode: row.item_code,
        itemName: row.item_name, category: row.category, quantity: Number(row.quantity), revenue: Number(row.revenue) });
    }
    if (!data || data.length < 1000) return rows;
  }
}
