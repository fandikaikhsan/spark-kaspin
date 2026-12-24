import type { DayBasis } from "./analytics/dashboard";
import { onlinePlatforms, type OnlinePlatform } from "./analytics/dashboard-extras";

export const transactionSources = { pos: "POS", grabfood: onlinePlatforms.grabfood.label, gofood: onlinePlatforms.gofood.label };
export type TransactionSource = "pos" | OnlinePlatform;
export type TransactionFilters = {
  date: string;
  basis: DayBasis;
  source: TransactionSource | "all";
  search: string;
  sort: "newest" | "oldest";
  page: number;
  pageSize: number;
};

function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === value;
}

export function transactionFilters(params: URLSearchParams, defaultDate: (basis: DayBasis) => string): TransactionFilters {
  const basis = params.get("day") === "calendar" ? "calendar" : "operating";
  const date = params.get("date");
  const source = params.get("source");
  const page = Number(params.get("page"));
  const pageSize = Number(params.get("pageSize"));
  return {
    date: validDate(date) ? date : defaultDate(basis),
    basis,
    source: source === "pos" || source === "grabfood" || source === "gofood" ? source : "all",
    search: (params.get("q") || "").trim().slice(0, 100),
    sort: params.get("sort") === "oldest" ? "oldest" : "newest",
    page: Number.isSafeInteger(page) && page >= 1 ? Math.min(page, 2_000_000) : 1,
    pageSize: Number.isInteger(pageSize) && pageSize >= 1 ? Math.min(pageSize, 50) : 50,
  };
}

export function transactionParams(store: string, filters: TransactionFilters) {
  const params = new URLSearchParams({ store, date: filters.date, day: filters.basis });
  if (filters.source !== "all") params.set("source", filters.source);
  if (filters.search) params.set("q", filters.search);
  if (filters.sort !== "newest") params.set("sort", filters.sort);
  if (filters.page !== 1) params.set("page", String(filters.page));
  if (filters.pageSize !== 50) params.set("pageSize", String(filters.pageSize));
  return params;
}
