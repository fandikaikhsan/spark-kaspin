import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTransactionsForDate } from "@/lib/pos/client";
import type { PosTransaction } from "@/lib/pos/types";
import type { Store } from "@/lib/stores";
import { syncStoreData } from "@/lib/sync";

const calls = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), postReceipts: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => {
  const selection = { eq() { return this; }, maybeSingle: calls.read };
  return { getSupabaseAdmin: () => ({ from: () => ({ select: () => selection, upsert: calls.save }), rpc: calls.postReceipts }) };
});

const store: Store = {
  id: "test-store", name: "Test store", timeZone: "Asia/Makassar", utcOffset: "+08:00", isDefault: false, active: true,
};
const date = "2026-12-09";
const reportUrl = "https://pos.example/api/web/laporan/penjualan/filter-data-laporan-penjualan";
const sale: PosTransaction = {
  kode: "TEST-SALE-1",
  no_struk: 1,
  timestamp: "2026-12-09 12:00:00",
  sub_total: 10_000,
  grand_total: 10_000,
  tipe_pembayaran: "tunai",
  data_transaksi: [{
    nama_barang: "Coffee", kode_barang: "COFFEE", kategori: "Drinks", banyak_barang: 1,
    harga_jual: 10_000, sub_total: 10_000, jumlah_retur: 0, is_retur: false,
  }],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BASE_URL", "https://pos.example/");
  vi.stubGlobal("fetch", calls.fetch);
  calls.read.mockResolvedValue({
    data: { access_token: "cached-access", refresh_token: "stored-refresh", access_token_expires_at: new Date(Date.now() + 600_000).toISOString() },
    error: null,
  });
  calls.save.mockResolvedValue({ error: null });
  calls.postReceipts.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Kasir Pintar sales filter", () => {
  it("posts one calendar date with all filters and returns the nested item lines", async () => {
    calls.fetch.mockResolvedValueOnce(Response.json({ status: "success", data: { listDataPenjualan: [sale] } }));
    expect(await fetchTransactionsForDate(store, date)).toEqual([sale]);
    const [url, request] = calls.fetch.mock.calls[0];
    expect(url).toBe(reportUrl);
    expect(request).toMatchObject({
      method: "POST",
      headers: { Accept: "application/json", Authorization: "Bearer cached-access", "Content-Type": "application/json" },
      cache: "no-store",
    });
    expect(JSON.parse(request.body)).toEqual({
      dateStart: date, dateEnd: date, tipe: "Semua", staff: "Semua", metode: "Semua", struk: "",
    });
  });

  it("refreshes on HTTP 401 and retries the identical POST with the rotated access token", async () => {
    calls.fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    calls.fetch.mockResolvedValueOnce(Response.json({ status: "success", data: { token: "new-access", token_refresh: "new-refresh" } }));
    calls.fetch.mockResolvedValueOnce(Response.json({ status: "success", data: { listDataPenjualan: [] } }));

    expect(await fetchTransactionsForDate(store, date)).toEqual([]);
    expect(calls.fetch.mock.calls[1]).toMatchObject([
      "https://pos.example/api/refresh-token", { method: "POST", headers: { Authorization: "Bearer stored-refresh" } },
    ]);
    expect(calls.save).toHaveBeenCalledWith(expect.objectContaining({
      store_id: store.id, access_token: "new-access", refresh_token: "new-refresh",
    }), { onConflict: "store_id,provider" });
    const [, originalRequest] = calls.fetch.mock.calls[0];
    expect(calls.fetch.mock.calls[2]).toEqual([reportUrl, {
      ...originalRequest,
      headers: { ...originalRequest.headers, Authorization: "Bearer new-access" },
    }]);
  });

  it("rejects a response missing the transaction list", async () => {
    calls.fetch.mockResolvedValueOnce(Response.json({ status: "success", data: { totalTransaksi: 192 } }));
    await expect(fetchTransactionsForDate(store, date)).rejects.toThrow("POS transaction endpoint returned an unexpected response");
  });

  it("passes optional POS metadata and item lines to the atomic receipt posting function", async () => {
    calls.fetch.mockResolvedValueOnce(Response.json({ status: "success", data: { listDataPenjualan: [
      sale,
      { ...sale, kode: "NAMED", nama_pelanggan: "Test Customer", data_transaksi: [] },
      { ...sale, kode: "NO-NAME", nama_pelanggan: "", data_transaksi: [] },
      { ...sale, kode: "SEATED", no_meja: "104/3", data_transaksi: [] },
      { ...sale, kode: "NAMED-SEATED", nama_pelanggan: "Test Customer", no_meja: "007", data_transaksi: [] },
    ] } }));

    await expect(syncStoreData(store, date)).resolves.toMatchObject({ transactionCount: 5 });
    expect(calls.postReceipts).toHaveBeenCalledExactlyOnceWith("sync_inventory_pos_receipts", {
      p_store: store.id,
      p_transactions: [
        expect.objectContaining({ transaction_code: sale.kode }),
        expect.objectContaining({ transaction_code: "NAMED", customer_name: "Test Customer" }),
        expect.objectContaining({ transaction_code: "NO-NAME", customer_name: null }),
        expect.objectContaining({ transaction_code: "SEATED", table_number: "104/3" }),
        expect.objectContaining({ transaction_code: "NAMED-SEATED", customer_name: "Test Customer", table_number: "007" }),
      ],
      p_items: [expect.objectContaining({ transaction_code: sale.kode, item_code: "COFFEE" })],
    });
    const rows = calls.postReceipts.mock.calls[0][1].p_transactions;
    expect(rows[0]).not.toHaveProperty("customer_name");
    expect(rows[0]).not.toHaveProperty("table_number");
    expect(rows[1]).not.toHaveProperty("table_number");
    expect(rows[3]).not.toHaveProperty("customer_name");
  });
});
