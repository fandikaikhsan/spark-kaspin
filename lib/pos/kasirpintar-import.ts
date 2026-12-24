import readXlsxFile, { readSheet, SheetNotFoundError, type Row } from "read-excel-file/node";
import { isBusinessDate, reportingDate } from "@/lib/analytics/dashboard";
import { ItemError } from "@/lib/items/model";
import { readLegacySalesWorkbook } from "@/lib/legacy-sales-workbook";
import { readSalesCsv, salesCsvRows } from "@/lib/sales-report-csv";
import { salesReportFormat } from "@/lib/sales-report-formats";
import { normalizeTransactions } from "./normalize";
import type { PosItem, PosTransaction } from "./types";

export const MAX_REPORT_BYTES = 2_000_000;
const MAX_ROWS = 25_000;
const kasirpintarBranches = new Map([["1538246", "SKP001"], ["2775262", "SKP002"]]);

const transactionColumns = ["Kode Transaksi", "Waktu", "Total Pendapatan", "Diskon", "Pajak", "Biaya Layanan", "Pembulatan", "Alasan Retur", "Metode Pembayaran", "Tipe Pembayaran"] as const;
const itemColumns = ["Kode Transaksi", "Timestamp", "Kategori", "Kode Barang", "Nama Barang", "Jumlah", "Total"] as const;

export type KasirpintarImportPreview = {
  storeName: string;
  firstAt: string;
  lastAt: string;
  timeZoneLabel: string;
  latestBusinessDate: string;
  receipts: number;
  lines: number;
  units: number;
  netSales: number;
  payable: number;
  skippedOutsideDetail: number;
};

async function report(file: File, sheet: string, columns: readonly string[]) {
  const format = salesReportFormat(file.name);
  if (!format) throw new ItemError(`Use a CSV, XLS, or XLSX file for the ${sheet} report.`);
  if (!file.size) throw new ItemError(`The ${sheet} report is empty.`);
  if (file.size > MAX_REPORT_BYTES) throw new ItemError(`The ${sheet} report is over the 2 MB file limit.`, 413);
  let rows: Row[];
  try {
    if (format === "csv") rows = salesCsvRows(await readSalesCsv(file)).map((row) => row.map((value) => value || null));
    else {
      const workbook = Buffer.from(await file.arrayBuffer());
      const findTab = (tabs: { sheet: string; data: Row[] }[]) => {
        const expected = tabs.find((tab) => tab.sheet.replaceAll("_", "") === sheet.replaceAll("_", ""));
        if (expected) return expected.data;
        const matches = tabs.filter(({ data: [header] }) => header && columns.every((column) => header.some((value) => String(value).trim() === column)));
        if (matches.length !== 1) throw new Error("Expected one matching worksheet.");
        return matches[0].data;
      };
      if (format === "xls") rows = findTab(await readLegacySalesWorkbook(workbook, MAX_ROWS + 3));
      else {
        try { rows = await readSheet(workbook, sheet); }
        catch (error) {
          if (!(error instanceof SheetNotFoundError)) throw error;
          rows = findTab(await readXlsxFile(workbook));
        }
      }
    }
  } catch { throw new ItemError(`Could not read the ${sheet} report. Use the original Excel tab or a CSV exported from it.`); }
  const [header, ...body] = rows;
  const indexes = new Map(header?.map((value, index) => [String(value).trim(), index]));
  for (const column of columns) {
    if (!indexes.has(column)) throw new ItemError(`The ${sheet} tab is missing the ${column} column.`);
  }
  const receiptColumn = indexes.get("Kode Transaksi")!;
  const timeColumn = indexes.get(sheet === "Transaksi" ? "Waktu" : "Timestamp")!;
  const entries = body.map((row, index) => ({ row, index }))
    .filter(({row}) => row.some(value => value != null && value !== ""));
  const footer = entries.at(-1)?.row;
  if (footer?.[receiptColumn] === "Total Semua" && footer[timeColumn] == null) entries.pop();
  if (!entries.length || entries.length > MAX_ROWS) throw new ItemError(`Use a ${sheet} report with 1–${MAX_ROWS} rows.`);
  return entries.map(({row, index}) => {
    const get = (column: string) => row[indexes.get(column)!] ?? null;
    const fail = (message: string): never => { throw new ItemError(`${sheet} row ${index + 2}. ${message}`); };
    function label(column: string, fallback?: string): string {
      const value = get(column);
      if (typeof value === "string" && value.trim() && value.trim().length <= 300) return value.trim();
      if (value == null && fallback !== undefined) return fallback;
      return fail(`Check ${column}.`);
    }
    function scaled(column: string, scale: number, optional = false): number {
      const value = get(column);
      if ((value == null || value === "") && optional) return 0;
      const number = typeof value === "number" ? value : typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
      const scaledValue = number * scale;
      const rounded = Math.round(scaledValue);
      if (!Number.isFinite(number) || Math.abs(number) > 1e9 || Math.abs(scaledValue - rounded) > 0.001) return fail(`Check ${column}.`);
      return rounded;
    }
    function identity(timeColumn: string) {
      const code = label("Kode Transaksi");
      const value = get(timeColumn);
      const timestamp = value instanceof Date ? value.toISOString().slice(0, 19).replace("T", " ") : label(timeColumn).replace("T", " ");
      const date = timestamp.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(timestamp) || !isBusinessDate(date)) return fail(`Check ${timeColumn}.`);
      // The Excel ID prepends the account to the date/time key already used by the live API.
      const key = timestamp.replace(/[- :]/g, "");
      const account = code.slice(0, -key.length);
      if (!/^\d+$/.test(account) || code !== account + key) return fail("The receipt code does not match the transaction timestamp.");
      return { key, date, timestamp, account };
    }
    return { get, fail, label, scaled, identity };
  });
}

type ImportStore = { id: string; name: string; utcOffset: string };

export async function parseKasirpintarReports(transactionsFile: File, itemsFile: File, resolveStore: (locationCode: string) => Promise<ImportStore>) {
  const [headers, details] = await Promise.all([
    report(transactionsFile, "Transaksi", transactionColumns),
    report(itemsFile, "Transaksi_Barang", itemColumns),
  ]);
  const account = headers[0].identity("Waktu").account;
  const locationCode = kasirpintarBranches.get(account);
  if (!locationCode) throw new ItemError(`Kasirpintar account ${account} has no verified branch mapping.`, 409);
  const grouped = new Map<string, { items: PosItem[]; gross: number; units: number }>();
  let firstDate = "9999-99-99", lastDate = "";
  for (const row of details) {
    const { key, date, account: rowAccount } = row.identity("Timestamp");
    if (rowAccount !== account) row.fail("Both reports must belong to the same Kasirpintar account.");
    const quantity = row.scaled("Jumlah", 1_000);
    const gross = row.scaled("Total", 100);
    if (quantity <= 0 || gross < 0) row.fail("Return or reversal lines need review before import.");
    const group = grouped.get(key) ?? { items: [], gross: 0, units: 0 };
    group.items.push({
      kode_barang: row.label("Kode Barang"), nama_barang: row.label("Nama Barang"),
      kategori: row.label("Kategori", "Uncategorized"), banyak_barang: quantity / 1_000,
      harga_jual: 0, sub_total: gross / 100, jumlah_retur: 0, is_retur: false,
    });
    group.gross += gross;
    group.units += quantity;
    grouped.set(key, group);
    if (date < firstDate) firstDate = date;
    if (date > lastDate) lastDate = date;
  }

  const seen = new Set<string>();
  const transactions: PosTransaction[] = [];
  let skippedOutsideDetail = 0, netSales = 0, payable = 0, units = 0;
  for (const row of headers) {
    const { key, date, timestamp, account: rowAccount } = row.identity("Waktu");
    if (rowAccount !== account) row.fail("Both reports must belong to the same Kasirpintar account.");
    if (seen.has(key)) row.fail("Duplicate receipt.");
    seen.add(key);
    if (date < firstDate || date > lastDate) { skippedOutsideDetail++; continue; }
    const group = grouped.get(key) ?? row.fail("Receipt has no item lines. Export both reports through the same time.");
    const total = row.scaled("Total Pendapatan", 100);
    const discount = row.scaled("Diskon", 100, true);
    const tax = row.scaled("Pajak", 100, true);
    const service = row.scaled("Biaya Layanan", 100, true);
    const rounding = row.scaled("Pembulatan", 100, true);
    const net = total - tax - service - rounding;
    const subtotal = net + discount;
    if (row.get("Alasan Retur") || [net, total, tax, service, discount].some(value => value < 0)) row.fail("Return or reversal receipts need review before import.");
    // Kasirpintar can round exported receipt and line totals independently by one cent.
    if (Math.abs(group.gross - subtotal) > 1 || (group.gross === 0 && net !== 0)) {
      row.fail("The receipt and item totals do not agree. Export both reports again.");
    }
    netSales += net;
    payable += total;
    units += group.units;
    transactions.push({
      kode: key, timestamp, no_struk: null, sub_total: subtotal / 100, grand_total: total / 100,
      diskon: discount / 100, pajak: tax / 100, data_transaksi: group.items,
      tipe_pembayaran: row.label("Metode Pembayaran", row.label("Tipe Pembayaran", "unknown")),
    });
  }
  if (!transactions.length || transactions.length !== grouped.size) {
    throw new ItemError("The item report contains receipts missing from the transaction report. Export both reports through the same time.");
  }
  transactions.sort((a, b) => a.kode.localeCompare(b.kode));
  const first = transactions[0].timestamp;
  const last = transactions[transactions.length - 1].timestamp;
  const store = await resolveStore(locationCode);
  const rows = normalizeTransactions(transactions, store.id, store.utcOffset);
  const preview: KasirpintarImportPreview = {
    storeName: store.name, firstAt: first, lastAt: last, timeZoneLabel: store.utcOffset === "+08:00" ? "WITA" : "WIB",
    latestBusinessDate: reportingDate(last.slice(0, 10), Number(last.slice(11, 13))),
    receipts: rows.transactions.length, lines: rows.items.length, units: units / 1_000,
    netSales: netSales / 100, payable: payable / 100, skippedOutsideDetail,
  };
  return { rows, preview, storeId: store.id };
}
