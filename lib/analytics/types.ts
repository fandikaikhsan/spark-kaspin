export type HourlyItemSale = {
  itemCode: string;
  itemName: string;
  category: string;
  hour: number;
  quantity: number;
  revenue: number;
};

export type AnalyticsStore = {
  id: string;
  name: string;
  timeZone: string;
  utcOffset: string;
  businessDate: string;
};

export type TransactionItem = {
  lineNumber: number;
  itemCode: string;
  itemName: string;
  category: string;
  quantity: number;
  returnedQuantity: number;
  grossSales: number;
};

export type TransactionReceipt = {
  transactionCode: string;
  receiptNumber: number | null;
  businessDate: string;
  occurredAt: string;
  subtotal: number;
  grandTotal: number;
  discountAmount?: number | null;
  discountName?: string | null;
  taxAmount?: number | null;
  paymentType: string;
  items: TransactionItem[];
};

export type LedgerTransaction =
  | (TransactionReceipt & { source: "pos" })
  | {
    source: import("./dashboard-extras").OnlinePlatform;
    transactionCode: string;
    orderId: string;
    occurredAt: string;
    reportedSales: number;
    payout: number | null;
  };

export type TransactionPage = {
  filters: import("../transactions-model").TransactionFilters;
  store: AnalyticsStore;
  stores: AnalyticsStore[];
  transactions: LedgerTransaction[];
  totalCount: number;
  totalPages: number;
};

export type DailyAnalytics = {
  basis?: import("./dashboard").DayBasis;
  date: string;
  source: "supabase" | "demo";
  store: AnalyticsStore;
  stores: AnalyticsStore[];
  transactionCount: number;
  totalUnits: number;
  totalRevenue: number;
  refreshSeconds: number;
  lastSyncedAt: string | null;
  hourlyItems: HourlyItemSale[];
  recentTransactions: TransactionReceipt[];
};

export type DashboardMode = "live" | "daily" | "monthly";

export type DatedHourlyItemSale = HourlyItemSale & { date: string };
export type DashboardTotals = {
  revenue: number;
  units: number;
  transactions: number;
};
export type DashboardReport = {
  basis?: import("./dashboard").DayBasis;
  date: string;
  mode: DashboardMode;
  storeId: string;
  source: "supabase" | "demo";
  startDate: string;
  endDate: string;
  hourlyItems: DatedHourlyItemSale[];
  daily: (DashboardTotals & { date: string })[];
  baskets: { label: string; count: number }[];
  weekdayHours: { weekday: number; occurrences: number; hours: number[] }[];
  comparison: DashboardTotals | null;
  comparisonStart: string;
  comparisonEnd: string;
  comparisonThrough: string | null;
  benchmarks: {
    average: (number | null)[];
    averageLabel: string;
    peak: (number | null)[];
    peakDates: (string | null)[];
    dailyPeak?: { date: string; revenue: number } | null;
  };
};
