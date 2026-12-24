import { describe, expect, it } from "vitest";
import { businessClock, businessWindow, dashboardDayBasis } from "@/lib/analytics/dashboard";
import { defaultShift, isOnDuty, type DashboardShift } from "@/lib/analytics/dashboard-extras";
import { parseGrabReport } from "@/lib/analytics/grabfood";
import { parseGoFoodReport } from "@/lib/analytics/gofood";

const header = "Store Name,Store ID,Created On,Type,Category,Status,Transaction ID,Long Order ID,Net Sales,Total";
const payment = '"Branch, Test",outlet,21 Dec 2026 02:05 AM,GrabFood,Payment,Transferred,txn,order,"12,345.50","10,345.50"';
const filename = "Transaction_Store_2026-12-21_to_2026-12-21_example.csv";

describe("GrabFood reports", () => {
  it("reads the merchant export as local order times and deduplicates identical rows", () => {
    const result = parseGrabReport([header, payment, payment, payment.replace("Payment", "Adjustment")].join("\r\n"), filename, "+08:00");
    expect(result).toMatchObject({ storeName: "Branch, Test", dates: ["2026-12-21"], skipped: 2 });
    expect(result.rows).toEqual([{ transaction_id: "txn", order_id: "order", occurred_at: "2026-12-21T02:05:00+08:00", reported_sales: 12345.5, payout: 10345.5 }]);
  });

  it("rejects conflicting payments and reports that combine branches", () => {
    expect(() => parseGrabReport([header, payment, payment.replace("12,345", "22,345")].join("\n"), filename, "+08:00")).toThrow("Conflicting");
    expect(() => parseGrabReport([header, payment, payment.replace(",outlet,", ",other,")].join("\n"), filename, "+08:00")).toThrow("one Grab store");
    expect(() => parseGrabReport([header, payment.replace("02:05", "02:65")].join("\n"), filename, "+08:00")).toThrow("row 2");
  });

  it("keeps sales available without asserting full-day coverage from an unverified filename", () => {
    const result = parseGrabReport([header, payment].join("\n"), "grab.csv", "+07:00");
    expect(result.dates).toEqual([]);
    expect(result.rows).toHaveLength(1);
  });

  it("reads a matching Excel tab and keeps the GrabFood report date", () => {
    const result = parseGrabReport([
      [["Summary"]],
      [header.split(","), ["Branch", "outlet", "2026-12-21T02:05:00", "GrabFood", "Payment", "Transferred", "txn", "order", "12345.50", "10345.50"]],
    ], "Transaction_Store_2026-12-21_to_2026-12-21.xlsx", "+08:00");
    expect(result.dates).toEqual(["2026-12-21"]);
    expect(result.rows[0]).toMatchObject({ occurred_at: "2026-12-21T02:05:00+08:00", payout: 10345.5 });
  });
});

describe("GoFood reports", () => {
  const goHeader = "Merchant ID,Waktu transaksi,Nomor pesanan,Mata Uang,Penjualan,Total Biaya,Pendapatan Bersih";
  const order = "merchant,2026-12-20T23:35:19.000+07:00,'F-123,IDR,39250,8850,30400";
  it("uses the recorded payout and preserves the timestamp across branch-local midnight", () => {
    const report = parseGoFoodReport([goHeader, order, order].join("\n"), "Asia/Makassar");
    expect(report).toMatchObject({ storeId: "merchant", observedDates: ["2026-12-21"], dates: [], skipped: 1 });
    expect(report.rows).toEqual([{ transaction_id: "F-123", order_id: "F-123", occurred_at: "2026-12-20T16:35:19.000Z", reported_sales: 39250, payout: 30400 }]);
  });
  it("rejects mismatched fee totals and multiple merchants", () => {
    expect(() => parseGoFoodReport([goHeader, order.replace("30400", "30401")].join("\n"), "Asia/Jakarta")).toThrow("must equal");
    expect(() => parseGoFoodReport([goHeader, order, order.replace("merchant,", "another,")].join("\n"), "Asia/Jakarta")).toThrow("one GoFood merchant");
  });

  it("reads a GoFood Excel timestamp without an offset in branch time", () => {
    const report = parseGoFoodReport([[goHeader.split(","), ["merchant", "2026-12-21T00:35:19.000", "F-123", "IDR", "39250", "8850", "30400"]]], "Asia/Makassar", "+08:00");
    expect(report.rows[0]).toMatchObject({ occurred_at: "2026-12-20T16:35:19.000Z", payout: 30400 });
  });
});

describe("dashboard periods and shifts", () => {
  it("uses midnight for Calendar Day and 06:00 for Operating Day in the branch timezone", () => {
    const now = new Date("2026-12-20T18:10:00Z");
    expect(businessClock("Asia/Makassar", now, "calendar")).toMatchObject({ date: "2026-12-21", hourIndex: 2 });
    expect(businessClock("Asia/Makassar", now, "operating")).toMatchObject({ date: "2026-12-20", hourIndex: 20 });
    expect(businessWindow("2026-12-20", "2026-12-20", "+08:00", "operating").until).toBe("2026-12-21T06:00:00+08:00");
    expect(dashboardDayBasis("monthly", "operating")).toBe("calendar");
  });

  it("selects the latest-starting active shift and excludes checked-out or rejected attendance", () => {
    const shifts: DashboardShift[] = [
      { id: "overnight", label: "Shift 5", startsAt: "2026-12-20T22:00:00+08:00", endsAt: "2026-12-21T06:00:00+08:00", people: [] },
      { id: "morning", label: "Shift 1", startsAt: "2026-12-21T05:00:00+08:00", endsAt: "2026-12-21T14:00:00+08:00", people: [] },
    ];
    const now = Date.parse("2026-12-21T05:30:00+08:00");
    expect(defaultShift(shifts, now)?.id).toBe("morning");
    const attendance = { check_in_at: "2026-12-21T05:00:00+08:00", check_out_at: null, corrected_in_at: null, corrected_out_at: null, verification_state: "pending" };
    expect(isOnDuty(attendance, now)).toBe(true);
    expect(isOnDuty({ ...attendance, corrected_out_at: attendance.check_in_at }, now)).toBe(false);
    expect(isOnDuty({ ...attendance, verification_state: "rejected" }, now)).toBe(false);
  });
});
