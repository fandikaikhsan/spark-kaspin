import { isBusinessDate, localClock } from "./dashboard";
import { addPlatformPayment, platformAmount, readPlatformColumns, type PlatformInput, type PlatformPayment, type PlatformReport } from "./platform-csv";

const fields = ["Merchant ID", "Waktu transaksi", "Nomor pesanan", "Mata Uang", "Penjualan", "Total Biaya", "Pendapatan Bersih"] as const;

export function parseGoFoodReport(source: PlatformInput, timeZone: string, excelOffset?: string): PlatformReport {
  const records = readPlatformColumns(source, fields, "Upload the GoFood transaction report with the Pendapatan Bersih column.");
  let storeId = "", skipped = 0;
  const observed = new Set<string>();
  const sales = new Map<string, PlatformPayment>();
  for (const [index, read] of records.entries()) {
    const rowNumber = index + 2;
    const merchant = read("Merchant ID");
    const order = read("Nomor pesanan").replace(/^'/, "");
    const value = read("Waktu transaksi");
    const stamp = excelOffset && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(value)
      ? value.replace(" ", "T") + excelOffset : value;
    const localTimestamp = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(stamp);
    const occurredAt = new Date(stamp);
    if (!merchant || !order || read("Mata Uang") !== "IDR" || !localTimestamp || !isBusinessDate(localTimestamp[1]) || Number.isNaN(occurredAt.getTime())) {
      throw new Error(`Check the GoFood merchant, order ID, IDR currency and timestamp on report row ${rowNumber}.`);
    }
    if (storeId && storeId !== merchant) throw new Error("Export transactions for one GoFood merchant at a time.");
    storeId = merchant;
    const reported_sales = platformAmount(read("Penjualan")), fees = platformAmount(read("Total Biaya")), payout = platformAmount(read("Pendapatan Bersih"));
    if (![reported_sales, fees, payout].every(Number.isFinite) || Math.round(reported_sales * 100) - Math.round(fees * 100) !== Math.round(payout * 100)) {
      throw new Error(`Penjualan minus Total Biaya must equal Pendapatan Bersih on GoFood report row ${rowNumber}.`);
    }
    observed.add(localClock(timeZone, occurredAt).date);
    if (addPlatformPayment(sales, { transaction_id: order, order_id: order, occurred_at: occurredAt.toISOString(), reported_sales, payout })) skipped++;
  }
  if (!sales.size) throw new Error("The report contains no GoFood transactions to import.");
  // This export lists transactions but does not certify which dates were requested.
  return { storeId, storeName: storeId, dates: [], observedDates: [...observed].sort(), skipped, rows: [...sales.values()] };
}
