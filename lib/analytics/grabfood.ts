import { addDays, dateRange, isBusinessDate } from "./dashboard";
import { addPlatformPayment, platformAmount, readPlatformColumns, type PlatformInput, type PlatformPayment, type PlatformReport } from "./platform-csv";

const fields = ["Store Name", "Store ID", "Created On", "Type", "Category", "Status", "Transaction ID", "Long Order ID", "Net Sales", "Total"] as const;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function grabLocalTimestamp(value: string) {
  const excelTime = /^(\d{4}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/.exec(value);
  if (excelTime && isBusinessDate(excelTime[1])) return `${excelTime[1]}T${excelTime[2]}`;
  const stamp = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))? (AM|PM)$/.exec(value);
  if (!stamp) return null;
  const [, day, month, year, hour, minute, second = "00", meridiem] = stamp;
  const date = `${year}-${String(months.indexOf(month) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
  const clockHour = Number(hour);
  if (!isBusinessDate(date) || clockHour < 1 || clockHour > 12 || Number(minute) > 59 || Number(second) > 59) return null;
  return `${date}T${String(clockHour % 12 + (meridiem === "PM" ? 12 : 0)).padStart(2, "0")}:${minute}:${second}`;
}

export function parseGrabReport(source: PlatformInput, filename: string, offset: string): PlatformReport {
  const records = readPlatformColumns(source, fields, "Upload a Grab Merchant Finance Transactions report with Net Sales and Total.");
  let storeId = "", storeName = "", skipped = 0;
  const observed = new Set<string>();
  const sales = new Map<string, PlatformPayment>();
  for (const [index, read] of records.entries()) {
    const invalid = () => new Error(`Check the store, timestamp, IDs and amounts on report row ${index + 2}.`);
    if (!read("Store ID") || !read("Store Name")) throw invalid();
    if (storeId && (storeId !== read("Store ID") || storeName !== read("Store Name"))) {
      throw new Error("Export transactions for one Grab store at a time.");
    }
    storeId = read("Store ID"); storeName = read("Store Name");
    const occurredAt = grabLocalTimestamp(read("Created On"));
    if (!occurredAt) throw invalid();
    observed.add(occurredAt.slice(0, 10));
    if (read("Type") !== "GrabFood" || read("Category") !== "Payment" || read("Status") !== "Transferred") { skipped++; continue; }
    const transaction_id = read("Transaction ID"), order_id = read("Long Order ID");
    const reported_sales = platformAmount(read("Net Sales")), payout = platformAmount(read("Total"));
    if (!transaction_id || !order_id || !Number.isFinite(reported_sales) || !Number.isFinite(payout)) throw invalid();
    if (addPlatformPayment(sales, { transaction_id, order_id, occurred_at: `${occurredAt}${offset}`, reported_sales, payout })) skipped++;
  }
  if (!sales.size) throw new Error("The report contains no transferred GrabFood payments to import.");
  const range = /^Transaction_Store_(\d{4}-\d{2}-\d{2})_to_(\d{4}-\d{2}-\d{2})(?:_|\.(?:csv|xlsx?)$)/i.exec(filename);
  let dates: string[] = [];
  if (range) {
    const [, start, end] = range;
    if (isBusinessDate(start) && isBusinessDate(end) && end >= start && end <= addDays(start, 92) && [...observed].every((date) => date >= start && date <= end)) dates = dateRange(start, end);
  }
  return { storeId, storeName, dates, observedDates: [...observed].sort(), skipped, rows: [...sales.values()] };
}
