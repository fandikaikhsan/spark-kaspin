import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseKasirpintarReports } from "@/lib/pos/kasirpintar-import";

const { readSheet } = vi.hoisted(() => ({ readSheet: vi.fn() }));
vi.mock("read-excel-file/node", () => ({ readSheet }));

const transactionColumns = ["Kode Transaksi", "Waktu", "Total Pendapatan", "Diskon", "Pajak", "Biaya Layanan", "Pembulatan", "Alasan Retur", "Metode Pembayaran", "Tipe Pembayaran"];
const itemColumns = ["Kode Transaksi", "Timestamp", "Kategori", "Kode Barang", "Nama Barang", "Jumlah", "Total"];
const paid = ["277526220261218000148", "2026-12-18 00:01:48", 109.89, 0, 9.9, 0, 0, null, "Cash", "tunai"];
const free = ["277526220261218001501", "2026-12-18 00:15:01", 0, 100, 0, 0, 0, null, "Cash", "tunai"];
const outside = ["277526220261217001501", "2026-12-17 00:15:01", 0, 100, 0, 0, 0, null, "Cash", "tunai"];
const store = { id: "palu", name: "Palu", utcOffset: "+08:00" };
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
});
