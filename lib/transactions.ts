import { businessClock, businessWindow, type DayBasis } from "./analytics/dashboard";
import { summarizeStore, type Store } from "@/lib/stores";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type {
  LedgerTransaction,
  TransactionItem,
  TransactionPage,
  TransactionReceipt,
} from "@/lib/analytics/types";
import type { TransactionFilters } from "@/lib/transactions-model";

type TransactionRow = {
  transaction_code: string;
  receipt_number: number | null;
  occurred_at: string;
  subtotal: number;
  grand_total: number;
  discount_amount: number | null;
  discount_name: string | null;
  tax_amount: number | null;
  payment_type: string;
};

type ItemRow = {
  transaction_code: string;
  line_number: number;
  item_code: string;
  item_name: string;
  category: string;
  quantity: number;
  returned_quantity: number;
  gross_sales: number;
};

type LedgerRow = TransactionRow & ({ source: "pos" } | {
  source: "grabfood" | "gofood";
  order_id: string;
  payout: number | null;
});
const receiptColumns = "transaction_code,receipt_number,occurred_at,subtotal,grand_total,discount_amount,discount_name,tax_amount,payment_type";

function mapItem(row: ItemRow): TransactionItem {
  return {
    lineNumber: Number(row.line_number),
    itemCode: row.item_code,
    itemName: row.item_name,
    category: row.category,
    quantity: Number(row.quantity),
    returnedQuantity: Number(row.returned_quantity),
    grossSales: Number(row.gross_sales),
  };
}

async function loadItems(storeId: string, transactionCodes: string[]) {
  const grouped = new Map<string, TransactionItem[]>();
  if (!transactionCodes.length) return grouped;

  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await getSupabaseAdmin().from("pos_transaction_items")
      .select("transaction_code,line_number,item_code,item_name,category,quantity,returned_quantity,gross_sales")
      .eq("store_id", storeId).in("transaction_code", transactionCodes)
      .order("transaction_code").order("line_number").range(offset, offset + 999).returns<ItemRow[]>();
    if (error) throw new Error(`Could not load transaction items: ${error.message}`);
    for (const row of data) {
      const items = grouped.get(row.transaction_code) || [];
      items.push(mapItem(row));
      grouped.set(row.transaction_code, items);
    }
    if (data.length < 1000) return grouped;
  }
}

function mapReceipt(row: TransactionRow, date: string, items: TransactionItem[]): TransactionReceipt {
  return {
    transactionCode: row.transaction_code,
    receiptNumber: row.receipt_number == null ? null : Number(row.receipt_number),
    businessDate: date,
    occurredAt: row.occurred_at,
    subtotal: Number(row.subtotal),
    grandTotal: Number(row.grand_total),
    discountAmount: row.discount_amount == null ? null : Number(row.discount_amount),
    discountName: row.discount_name,
    taxAmount: row.tax_amount == null ? null : Number(row.tax_amount),
    paymentType: row.payment_type,
    items,
  };
}

export async function getTransactionsPage(store: Store, stores: Store[], filters: TransactionFilters): Promise<TransactionPage> {
  const { date, basis, source, search, sort, pageSize } = filters;
  const { from, until } = businessWindow(date, date, store.utcOffset, basis);
  const ascending = sort === "oldest";
  const db = getSupabaseAdmin();
  function queryLedger(columns: string, countOnly = false) {
    let query = db.from("dashboard_transaction_ledger").select(columns, countOnly ? { count: "exact", head: true } : undefined)
      .eq("store_id", store.id).gte("occurred_at", from).lt("occurred_at", until);
    if (source !== "all") query = query.eq("source", source);
    if (search) query = query.ilike("search_text", `%${search.replace(/[\\%_*]/g, "\\$&")}%`);
    return query;
  }
  const { count, error: countError } = await queryLedger("transaction_code", true);
  if (countError) throw new Error(`Could not count transactions: ${countError.message}`);
  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(filters.page, totalPages);
  const offset = (page - 1) * pageSize;
  let transactions: LedgerTransaction[] = [];
  if (totalCount) {
    const { data, error } = await queryLedger(`source,order_id,payout,${receiptColumns}`)
      .order("occurred_at", { ascending }).order("source").order("transaction_code", { ascending })
      .range(offset, offset + pageSize - 1).returns<LedgerRow[]>();
    if (error) throw new Error(`Could not load transactions: ${error.message}`);
    const posItems = await loadItems(store.id, data.filter(row => row.source === "pos").map(row => row.transaction_code));
    transactions = data.map(row => row.source === "pos"
      ? { ...mapReceipt(row, date, posItems.get(row.transaction_code) || []), source: "pos" }
      : { source: row.source, transactionCode: row.transaction_code, orderId: row.order_id, occurredAt: row.occurred_at,
          reportedSales: Number(row.grand_total), payout: row.payout === null ? null : Number(row.payout) });
  }
  return {
    filters: { ...filters, page },
    store: { ...summarizeStore(store), businessDate: businessClock(store.timeZone, new Date(), basis).date },
    stores: stores.map(branch => ({ ...summarizeStore(branch), businessDate: businessClock(branch.timeZone, new Date(), basis).date })),
    transactions,
    totalCount,
    totalPages,
  };
}

export async function getRecentTransactions(store: Store, date: string, limit = 8, basis: DayBasis = "operating") {
  const { from, until } = businessWindow(date, date, store.utcOffset, basis);
  const { data, error } = await getSupabaseAdmin().from("pos_transactions").select(receiptColumns)
    .eq("store_id", store.id).gte("occurred_at", from).lt("occurred_at", until)
    .order("occurred_at", { ascending: false }).order("transaction_code", { ascending: false }).limit(limit).returns<TransactionRow[]>();
  if (error) throw new Error(`Could not load recent POS receipts: ${error.message}`);
  const items = await loadItems(store.id, data.map(row => row.transaction_code));
  // The feed reads like a kitchen rail: oldest at the left, newest at the right.
  return data.map(row => mapReceipt(row, date, items.get(row.transaction_code) || [])).reverse();
}
