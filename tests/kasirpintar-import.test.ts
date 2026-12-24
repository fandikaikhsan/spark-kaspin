import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseKasirpintarReports } from "@/lib/pos/kasirpintar-import";
import { utils, write } from "xlsx";

const { readSheet } = vi.hoisted(() => ({ readSheet: vi.fn() }));
vi.mock("read-excel-file/node", () => ({ readSheet }));

const transactionColumns = ["Kode Transaksi", "Waktu", "Total Pendapatan", "Diskon", "Pajak", "Biaya Layanan", "Pembulatan", "Alasan Retur", "Metode Pembayaran", "Tipe Pembayaran"];
const itemColumns = ["Kode Transaksi", "Timestamp", "Kategori", "Kode Barang", "Nama Barang", "Jumlah", "Total"];
const paid = ["277526220261218000148", "2026-12-18 00:01:48", 109.89, 0, 9.9, 0, 0, null, "Cash", "tunai"];
const free = ["277526220261218001501", "2026-12-18 00:15:01", 0, 100, 0, 0, 0, null, "Cash", "tunai"];
const outside = ["277526220261217001501", "2026-12-17 00:15:01", 0, 100, 0, 0, 0, null, "Cash", "tunai"];
const store = async (location: string) => location === "SKP001"
  ? { id: "nangor", name: "Jatinangor", utcOffset: "+07:00" }
  : { id: "palu", name: "Palu", utcOffset: "+08:00" };
const transactions = new File(["data"], "transactions.xlsx");
const items = new File(["data"], "items.xlsx");

function useReports(detailTotal = "100.00") {
  readSheet.mockImplementation(async (_file, sheet) => sheet === "Transaksi"
    ? [transactionColumns, outside, paid, free, ["Total Semua", null, 109.89]]
    : [itemColumns, [...paid.slice(0, 2), "Drinks", "TEA", "Tea", "1.00", detailTotal],
        [...free.slice(0, 2), "Food", "MEAL", "Staff meal", "1.00", "100.00"], ["Total Semua", null, null, null, null, 2]]);
}

beforeEach(() => { readSheet.mockReset(); useReports(); });

describe("Kasirpintar XLSX adapter", () => {
  it("ignores known footers, tolerates one cent of rounding, and keeps discounted quantities", async () => {
    const { rows, preview } = await parseKasirpintarReports(transactions, items, store);
    expect(preview).toMatchObject({ receipts: 2, lines: 2, units: 2, netSales: 99.99, payable: 109.89,
      skippedOutsideDetail: 1, latestBusinessDate: "2026-12-17" });
    expect(rows.transactions[0]).toMatchObject({ transaction_code: "20261218000148", receipt_number: null, subtotal: 99.99 });
    expect(rows.transactions[1]).toMatchObject({ grand_total: 0, discount_amount: 100 });
    expect(rows.items[1]).toMatchObject({ item_code: "MEAL", quantity: 1 });
  });

  it("rejects a receipt whose header and lines differ by more than rounding", async () => {
    useReports("95.00");
    await expect(parseKasirpintarReports(transactions, items, store)).rejects.toThrow("receipt and item totals do not agree");
  });

  it("reads both POS reports as CSV while preserving long receipt IDs", async () => {
    const csv = (name: string, fields: unknown[][]) => new File([
      fields.map((row) => row.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(";")).join("\r\n"),
    ], name);
    const headers = csv("headers.csv", [transactionColumns, paid, ["Total Semua", null, 109.89]]);
    const lines = csv("lines.csv", [itemColumns, [...paid.slice(0, 2), "Drinks", "TEA", 'Tea; "Large"', 1, 100]]);
    const { rows, preview } = await parseKasirpintarReports(headers, lines, store);
    expect(preview).toMatchObject({ receipts: 1, netSales: 99.99, units: 1 });
    expect(rows.items[0]).toMatchObject({ item_code: "TEA", item_name: 'Tea; "Large"' });
    expect(readSheet).not.toHaveBeenCalled();
  });

  it("routes legacy Kasirpintar reports to the branch in their receipt IDs and reads TransaksiBarang", async () => {
    const legacy = (name: string, sheet: string, records: unknown[][]) => {
      const book = utils.book_new();
      utils.book_append_sheet(book, utils.aoa_to_sheet(records), sheet);
      return new File([write(book, { bookType: "biff8", type: "array" })], name);
    };
    const receipt = paid.map((cell, index) => index === 0 ? String(cell).replace("2775262", "1538246") : cell);
    const headers = legacy("headers.xls", "Transaksi", [transactionColumns, receipt]);
    const lines = legacy("lines.xls", "TransaksiBarang", [itemColumns, [...receipt.slice(0, 2), "Drinks", "TEA", "Tea", 1, 100]]);
    const result = await parseKasirpintarReports(headers, lines, store);
    expect(result.preview).toMatchObject({ storeName: "Jatinangor", timeZoneLabel: "WIB", receipts: 1 });
    expect(result.rows.transactions[0]).toMatchObject({ store_id: "nangor" });
    const mismatched = legacy("other.xls", "TransaksiBarang", [itemColumns, [...paid.slice(0, 2), "Drinks", "TEA", "Tea", 1, 100]]);
    await expect(parseKasirpintarReports(headers, mismatched, store)).rejects.toThrow("same Kasirpintar account");
  });
});
