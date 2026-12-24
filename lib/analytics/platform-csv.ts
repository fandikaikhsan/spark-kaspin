import { salesCsvRows } from "@/lib/sales-report-csv";

export const PLATFORM_REPORT_LIMIT = 2_000_000;

export type PlatformPayment = {
  transaction_id: string;
  order_id: string;
  occurred_at: string;
  reported_sales: number;
  payout: number;
};

export type PlatformReport = {
  storeId: string;
  storeName: string;
  dates: string[];
  observedDates: string[];
  skipped: number;
  rows: PlatformPayment[];
};

export type PlatformInput = string | string[][][];

export function readPlatformColumns(source: PlatformInput, fields: readonly string[], invalidHeader: string) {
  const fromCsv = typeof source === "string";
  const tables = fromCsv ? [salesCsvRows(source)] : source;
  const matches = tables.filter(([header]) => header && fields.every((name) => header.filter((heading) => heading === name).length === 1));
  if (!matches.length) throw new Error(invalidHeader);
  if (matches.length > 1) throw new Error("The workbook has multiple sheets with these report columns. Upload one report sheet at a time.");
  const [header, ...rows] = matches[0];
  const columns = new Map(fields.map((name) => [name, header.indexOf(name)]));
  return rows.filter((row) => row.some(Boolean)).map((row, index) => {
    if (fromCsv && row.length !== header.length) throw new Error(`Check the CSV columns on row ${index + 2}.`);
    return (name: typeof fields[number]) => row[columns.get(name)!] ?? "";
  });
}

export function platformAmount(input: string) {
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(input)) return NaN;
  const amount = Number(input.replaceAll(",", ""));
  return Number.isFinite(amount) && Math.abs(amount) < 1e12 ? amount : NaN;
}

export function addPlatformPayment(rows: Map<string, PlatformPayment>, row: PlatformPayment) {
  const previous = rows.get(row.transaction_id);
  if (previous && JSON.stringify(previous) !== JSON.stringify(row)) throw new Error(`Conflicting entries for transaction ${row.transaction_id}.`);
  rows.set(row.transaction_id, row);
  return !!previous;
}
