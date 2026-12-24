import { afterEach, describe, expect, it, vi } from "vitest";
import { averageOrderValue } from "@/lib/analytics/dashboard";
import { salesRating } from "@/lib/analytics/benchmarks";
import { listStores, type Store } from "@/lib/stores";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/analytics/report/route";
import type { ReportOrder } from "@/lib/analytics/sales-data";

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/stores", () => ({ listStores: vi.fn() }));
vi.mock("@/lib/analytics/sales-data", () => ({ loadHours: vi.fn(), loadOrders: vi.fn(), loadLines: vi.fn() }));
import { loadHours, loadOrders, loadLines } from "@/lib/analytics/sales-data";
import { getDashboardReport } from "@/lib/analytics/report";

const store: Store = { id: "palu", name: "Palu", timeZone: "Asia/Makassar", utcOffset: "+08:00", active: true, isDefault: true };
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("dashboard report date defaults", () => {
  it("uses the selected store's reporting date when the request omits the date", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T22:30:00Z")); // Dec 10 at 06:30 WITA and 05:30 WIB.
    vi.stubEnv("SUPABASE_URL", "https://pos-test.example");
    vi.stubEnv("SUPABASE_SECRET_KEY", "test-secret");
    vi.mocked(listStores).mockResolvedValue([store]);
    vi.mocked(loadHours).mockResolvedValue([]);
    vi.mocked(loadOrders).mockResolvedValue([]);
    vi.mocked(loadLines).mockResolvedValue([]);

    const response = await GET(new NextRequest(`https://dashboard.example/api/analytics/report?store=${store.id}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ date: "2026-12-10", storeId: store.id });
  });
});

describe("live seven-day KPI comparisons", () => {
  it("excludes employee discounts from baseline revenue while retaining meals and receipts", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-02T12:00:00+08:00"));
    vi.mocked(loadHours).mockResolvedValue([]);
    vi.mocked(loadOrders).mockResolvedValue([
      {transaction_code:"paid",business_date:"2026-12-01",business_hour:10,occurred_at:"2026-12-01T10:00:00+08:00",subtotal:100000,grand_total:110000,discount_amount:0},
      {transaction_code:"meal",business_date:"2026-12-01",business_hour:11,occurred_at:"2026-12-01T11:00:00+08:00",subtotal:200000,grand_total:0,discount_amount:200000},
    ]);
    vi.mocked(loadLines).mockResolvedValue([
      {transaction_code:"paid",quantity:1,returned_quantity:0,gross_sales:100000},
      {transaction_code:"meal",quantity:2,returned_quantity:0,gross_sales:200000},
    ]);
    const report=await getDashboardReport(store,"live","2026-12-02");
    expect(report.comparison).toEqual({revenue:100000/7,units:3/7,transactions:2/7});
  });
  it("uses each day's same elapsed business time and a weighted AOV, including the after-midnight tail", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-02T16:30:00Z")); // 00:30 on Nov 3, still Nov 2's business day.
    const order = (code: string, date: string, time: string): ReportOrder => ({ transaction_code: code, business_date: date, business_hour: Number(time.slice(11,13)), occurred_at: time, subtotal: 700 * (code.charCodeAt(0) - 64), grand_total: 700 * (code.charCodeAt(0) - 64), discount_amount: 0 });
    const orders = [order("A", "2026-10-26", "2026-10-26T10:00:00+08:00"), order("B", "2026-11-01", "2026-11-02T00:00:00+08:00"), order("C", "2026-11-01", "2026-11-02T00:30:00+08:00"), order("D", "2026-11-01", "2026-11-02T00:31:00+08:00")];
    vi.mocked(loadHours).mockResolvedValue([]); vi.mocked(loadOrders).mockResolvedValue(orders);
    vi.mocked(loadLines).mockImplementation(async (_store, selected) => selected.map((order) => {
      const multiple = order.transaction_code.charCodeAt(0) - 64;
      return { transaction_code: order.transaction_code, quantity: 7 * multiple, returned_quantity: 0, gross_sales: 700 * multiple };
    }));
    const report = await getDashboardReport(store, "live", "2026-11-02");
    expect(loadOrders).toHaveBeenCalledWith(store, "2026-10-26", "2026-11-01", "operating");
    expect(vi.mocked(loadLines).mock.calls[0][1].map((order) => order.transaction_code)).toEqual(["A", "B", "C"]);
    expect(report.comparison).toEqual({ revenue: 600, units: 6, transactions: 3 / 7 });
    expect(averageOrderValue(report.comparison!)).toBe(1400);
    expect(report.comparisonThrough).toBe("00:30:00");
  });
  it("includes completed hours from today in all-time peaks but excludes the current partial hour", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-02T04:30:00Z")); // 12:30 WITA.
    const row = (date: string, hour: number, revenue: number) => ({ date, hour, revenue, quantity: 1, itemCode: "A", itemName: "A", category: "Food" });
    vi.mocked(loadHours).mockResolvedValue([row("2026-11-01", 11, 100), row("2026-11-01", 12, 200), row("2026-11-02", 11, 300), row("2026-11-02", 12, 999)]);
    vi.mocked(loadOrders).mockResolvedValue([]); vi.mocked(loadLines).mockResolvedValue([]);
    const report = await getDashboardReport(store, "live", "2026-11-02");
    expect(report.benchmarks.peak[5]).toBe(300); expect(report.benchmarks.peakDates[5]).toBe("2026-11-02");
    expect(report.benchmarks.peak[6]).toBe(200); expect(report.benchmarks.peakDates[6]).toBe("2026-11-01");
    expect(report.benchmarks.dailyPeak).toEqual({ date: "2026-11-01", revenue: 300 });
  });
  it("keeps an absent baseline unavailable instead of inventing a percentage", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-02T04:00:00Z"));
    vi.mocked(loadHours).mockResolvedValue([]); vi.mocked(loadOrders).mockResolvedValue([]); vi.mocked(loadLines).mockResolvedValue([]);
    const report = await getDashboardReport(store, "live", "2026-11-02");
    expect(report.comparison).toBeNull(); expect(report.benchmarks.average).toEqual([]); expect(report.benchmarks.peakDates).toEqual(Array(24).fill(null));
    expect(report.benchmarks.dailyPeak).toBeNull();
  });
});

describe("net sales rating", () => {
  it("grades the agreed record-day thresholds without rounding across a boundary", () => {
    expect([80, 79.99, 70, 69.99, 60, 59.99, 45.01, 45, 0].map(revenue => salesRating(revenue, 100)))
      .toEqual(["excellent", "good", "good", "average", "average", "poor", "poor", "dangerous", "dangerous"]);
    expect(salesRating(80, 0)).toBeNull();
  });
});
