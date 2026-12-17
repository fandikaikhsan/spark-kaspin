import { describe, expect, it } from "vitest";
import { normalizeTransactions } from "@/lib/pos/normalize";
import type { PosTransaction } from "@/lib/pos/types";

describe("POS normalization", () => {
  it("creates an idempotent transaction row and hourly item rows", () => {
    const transaction: PosTransaction = {
      kode: "TX-1",
      no_struk: 42,
      timestamp: "2026-09-27 08:14:03",
      sub_total: 20_000,
      grand_total: 22_000,
      tipe_pembayaran: "tunai",
      nama_pelanggan: "  Test Customer  ",
      no_meja: "104/3",
      data_transaksi: [{
        nama_barang: "Coffee",
        kode_barang: "CF-1",
        kategori: "Drink",
        banyak_barang: 2,
        harga_jual: 10_000,
        sub_total: 20_000,
        jumlah_retur: 0,
        is_retur: false,
      }],
    };

    const result = normalizeTransactions([transaction], "store-1", "+07:00");
    expect(result.transactions[0]).toMatchObject({
      store_id: "store-1",
      transaction_code: "TX-1",
      business_date: "2026-09-27",
      business_hour: 8,
      occurred_at: "2026-09-27T08:14:03+07:00",
      customer_name: "Test Customer",
      table_number: "104/3",
    });
    expect(result.items[0]).toMatchObject({
      store_id: "store-1",
      transaction_code: "TX-1",
      line_number: 0,
      item_code: "CF-1",
      quantity: 2,
    });

    const { transactions } = normalizeTransactions([
      { ...transaction, nama_pelanggan: " ", no_meja: "" },
      { ...transaction, nama_pelanggan: null, no_meja: null },
      { ...transaction, nama_pelanggan: undefined, no_meja: undefined },
    ], "store-1", "+07:00");
    expect(transactions[0].customer_name).toBeNull();
    expect(transactions[1].customer_name).toBeNull();
    expect(transactions[2]).not.toHaveProperty("customer_name");
    expect(transactions[0].table_number).toBeNull();
    expect(transactions[1].table_number).toBeNull();
    expect(transactions[2]).not.toHaveProperty("table_number");
  });
});
