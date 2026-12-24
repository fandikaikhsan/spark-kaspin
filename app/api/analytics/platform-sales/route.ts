import { NextRequest } from "next/server";
import readXlsxFile from "read-excel-file/node";
import { addDays, businessClock, businessWindow, dashboardDayBasis, dateRange, hoursForBasis, isBusinessDate, localClock, percentageChange, reportingPeriod, withinBusinessTime, type DayBasis } from "@/lib/analytics/dashboard";
import { isOnlinePlatform, onlinePlatforms, type OnlinePlatform, type OnlineSales, type PlatformPreview } from "@/lib/analytics/dashboard-extras";
import { requireSameOriginUpload } from "@/lib/auth/upload-origin";
import { parseGoFoodReport } from "@/lib/analytics/gofood";
import { parseGrabReport } from "@/lib/analytics/grabfood";
import { PLATFORM_REPORT_LIMIT, type PlatformInput, type PlatformReport } from "@/lib/analytics/platform-csv";
import { itemErrorResponse, requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { listStores } from "@/lib/stores";
import { readSalesCsv } from "@/lib/sales-report-csv";
import { salesReportFormat } from "@/lib/sales-report-formats";
import { readLegacySalesWorkbook } from "@/lib/legacy-sales-workbook";

const headers = { "Cache-Control": "no-store" };
type Payment = { platform: OnlinePlatform; order_id: string; occurred_at: string; payout: number | null };

function calendarDays(start: string, end: string, basis: DayBasis, through: string) {
  const last = basis === "operating" ? addDays(end, 1) : end;
  return dateRange(start, last < through ? last : through);
}

function sumPayout(rows: Payment[]) {
  return rows.reduce((total, row) => total + Math.round((row.payout ?? 0) * 100), 0) / 100;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = params.get("mode"), date = params.get("date"), filter = params.get("platform") || "all";
  if (!date || !isBusinessDate(date) || (mode !== "live" && mode !== "daily" && mode !== "monthly")
    || (filter !== "all" && !isOnlinePlatform(filter))) {
    return Response.json({ error: "Choose a valid dashboard period and platform." }, { status: 400, headers });
  }
  const branch = (await listStores(true)).find((store) => store.id === params.get("store"));
  if (!branch) return Response.json({ error: "Branch unavailable." }, { status: 404, headers });
  const selected = filter === "all" ? Object.keys(onlinePlatforms).filter(isOnlinePlatform) : [filter];
  const basis = dashboardDayBasis(mode, params.get("day"));
  const now = new Date(), clock = businessClock(branch.timeZone, now, basis), today = localClock(branch.timeZone, now).date;
  if (date > clock.date) return Response.json({ error: "Choose today or an earlier date." }, { status: 400, headers });
  const period = reportingPeriod(mode, date, clock.date);
  const current = calendarDays(period.start, period.end, basis, today);
  const partial = period.end === clock.date;
  const previousEnd = basis === "operating" && (!partial || clock.hour < 6) ? addDays(period.comparisonEnd, 1) : period.comparisonEnd;
  const previous = dateRange(period.comparisonStart, previousEnd);
  const db = getSupabaseAdmin();
  const storeId = branch.id, offset = branch.utcOffset;

  async function salesBetween(start: string, end: string) {
    const window = businessWindow(start, end, offset, basis);
    const rows: Payment[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("platform_payments").select("platform,order_id,occurred_at,payout")
        .eq("store_id", storeId).in("platform", selected).gte("occurred_at", window.from).lt("occurred_at", window.until)
        .order("occurred_at").order("platform").order("transaction_id").range(from, from + 999).returns<Payment[]>();
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) return rows;
    }
  }

  try {
    const [coverage, sales] = await Promise.all([
      db.from("platform_report_days").select("platform,report_date").eq("store_id", storeId).in("platform", selected)
        .in("report_date", [...new Set([...current, ...previous])]),
      salesBetween(period.start, period.end),
    ]);
    if (coverage.error) throw coverage.error;
    const covered = new Set(coverage.data.map((row) => `${row.platform}:${row.report_date}`));
    const hasCoverage = (platform: OnlinePlatform, days: string[]) => days.every((day) => covered.has(`${platform}:${day}`));
    const legacyGrab = sales.some((sale) => sale.payout === null && sale.platform === "grabfood");
    const clean = sales.filter((sale) => sale.payout !== null);
    const uncovered = selected.filter((platform) => !hasCoverage(platform, current) || (platform === "grabfood" && legacyGrab));
    const canCompare = !uncovered.length && selected.every((platform) => hasCoverage(platform, previous));
    const slots = mode === "monthly" ? dateRange(period.start, period.end) : hoursForBasis(basis);
    const nowMs = now.getTime();
    const currentPayments = partial ? clean.filter((sale) => Date.parse(sale.occurred_at) <= nowMs) : clean;
    const breakdown = selected.flatMap((platform) => {
      const rows = currentPayments.filter((sale) => sale.platform === platform);
      if (!rows.length && !current.some((day) => covered.has(`${platform}:${day}`))) return [];
      const sumBySlot = new Map<string | number, number>();
      for (const sale of rows) {
        const local = localClock(branch.timeZone, new Date(sale.occurred_at));
        const slot = mode === "monthly" ? local.date : local.hour;
        sumBySlot.set(slot, (sumBySlot.get(slot) || 0) + Math.round(sale.payout! * 100));
      }
      const values = slots.map((slot, index) => {
        if (partial && typeof slot === "number" && index > clock.hourIndex) return null;
        const reportDay = typeof slot === "string" ? slot : basis === "operating" && slot < 6 ? addDays(date, 1) : date;
        const sum = sumBySlot.get(slot);
        return sum !== undefined ? sum / 100 : covered.has(`${platform}:${reportDay}`) ? 0 : null;
      });
      return [{ platform, sales: sumPayout(rows), values }];
    });
    if (!breakdown.length && !legacyGrab) return Response.json(null, { headers });
    const comparisonSales = canCompare ? await salesBetween(period.comparisonStart, period.comparisonEnd) : [];
    const comparable = comparisonSales.filter((sale) => {
      if (!partial) return true;
      const local = businessClock(branch.timeZone, new Date(sale.occurred_at), basis);
      return mode === "monthly" && local.date < period.comparisonEnd
        || withinBusinessTime(sale.occurred_at, local.date, offset, clock.time, basis);
    });
    const amount = sumPayout(currentPayments);
    const result: OnlineSales = {
      sales: amount, orders: new Set(currentPayments.map((sale) => `${sale.platform}:${sale.order_id}`)).size,
      values: slots.map((_, index) => {
        const amounts = breakdown.flatMap((series) => series.values[index] === null ? [] : [series.values[index]!]);
        return amounts.length ? amounts.reduce((total, value) => total + value, 0) : null;
      }),
      labels: slots.map((slot) => typeof slot === "number" ? `${String(slot).padStart(2, "0")}:00` : String(Number(slot.slice(8)))),
      incomplete: uncovered.length > 0, uncovered, breakdown, legacyGrab,
      comparison: canCompare && comparisonSales.every((sale) => sale.payout !== null) ? percentageChange(amount, sumPayout(comparable) / (mode === "monthly" ? 1 : 7)) : null,
      comparisonLabel: mode === "monthly" ? "vs previous month" : `vs 7-day avg.${partial ? ", same time" : ""}`,
    };
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: "Could not load online sales." }, { status: 503, headers });
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireItemManager();
    requireSameOriginUpload(request);
    if (Number(request.headers.get("content-length")) > PLATFORM_REPORT_LIMIT + 16_384) throw new ItemError("The upload is over the 2 MB file limit.", 413);
    const body = await request.formData().catch(() => { throw new ItemError("Select a platform sales report."); });
    const file = body.get("report"), action = body.get("action"), platform = body.get("platform") ?? "grabfood";
    if (!(file instanceof File) || !isOnlinePlatform(platform) || (action !== "preview" && action !== "import")) throw new ItemError("Select a platform sales report.");
    const format = salesReportFormat(file.name);
    if (!format) throw new ItemError("Select a CSV, XLS, or XLSX file.");
    if (!file.size) throw new ItemError("The selected report is empty.");
    if (file.size > PLATFORM_REPORT_LIMIT) throw new ItemError("The file is over the 2 MB limit.", 413);
    const branch = (await listStores(true)).find((candidate) => candidate.id === body.get("store"));
    if (!branch) throw new ItemError("Choose an active branch.", 404);
    let input: PlatformInput;
    try {
      if (format === "csv") input = await readSalesCsv(file);
      else {
        const bytes = Buffer.from(await file.arrayBuffer());
        const sheets = format === "xls" ? await readLegacySalesWorkbook(bytes) : await readXlsxFile(bytes);
        if (sheets.some(({ data }) => data.length > 25_001)) throw new Error("Too many rows.");
        input = sheets.map(({ data }) => data.map((row) => row.map((cell) => {
          if (cell instanceof Date) return cell.toISOString().slice(0, platform === "gofood" ? 23 : 19);
          if (typeof cell === "number" && Number.isInteger(cell) && Math.abs(cell) >= 1e15) return "";
          return String(cell ?? "").trim();
        })));
      }
    } catch {
      throw new ItemError(`Could not read the ${format === "csv" ? "CSV" : "Excel workbook"}. Upload the original report or a copy with the original column headers.`);
    }
    let report: PlatformReport;
    try { report = platform === "grabfood" ? parseGrabReport(input, file.name, branch.utcOffset) : parseGoFoodReport(input, branch.timeZone, format !== "csv" ? branch.utcOffset : undefined); }
    catch (error) { throw new ItemError(error instanceof Error ? error.message : "Could not read the platform report."); }

    const start = body.get("start"), end = body.get("end");
    if (platform === "gofood" && (start || end)) {
      const today = localClock(branch.timeZone).date;
      if (typeof start !== "string" || typeof end !== "string" || !isBusinessDate(start) || !isBusinessDate(end) || end < start
        || end > today || end > addDays(start, 92) || report.observedDates.some((date) => date < start || date > end)) {
        throw new ItemError("Enter the complete export dates in the branch’s time zone, including all transaction dates in the file.");
      }
      report.dates = dateRange(start, end);
    }
    const db = getSupabaseAdmin();
    const [assigned, owner] = await Promise.all([
      db.from("platform_store_links").select("external_store_id").eq("platform", platform).eq("store_id", branch.id).maybeSingle(),
      db.from("platform_store_links").select("store_id").eq("platform", platform).eq("external_store_id", report.storeId).maybeSingle(),
    ]);
    if (assigned.error || owner.error) throw new ItemError("Could not verify the branch link.", 503);
    if ((assigned.data && assigned.data.external_store_id !== report.storeId) || (owner.data && owner.data.store_id !== branch.id)) {
      throw new ItemError("This platform account or dashboard branch is already linked to a different store.", 409);
    }
    const preview: PlatformPreview = {
      branch: branch.name, storeName: report.storeName, rows: report.rows.length, skipped: report.skipped,
      orders: new Set(report.rows.map((row) => row.order_id)).size, dates: report.dates, observedDates: report.observedDates,
      sales: report.rows.reduce((total, row) => total + Math.round(row.payout * 100), 0) / 100,
      grossSales: report.rows.reduce((total, row) => total + Math.round(row.reported_sales * 100), 0) / 100,
    };
    if (action === "preview") return Response.json(preview, { headers });
    const { data, error } = await db.rpc("import_platform_payments", {
      p_store: branch.id, p_platform: platform, p_external_id: report.storeId, p_external_name: report.storeName,
      p_dates: report.dates, p_sales: report.rows,
    });
    if (error) {
      const conflict = error.message.includes("already linked") || error.message.includes("previously imported");
      throw new ItemError(conflict ? error.message : "Could not save the platform import.", conflict ? 409 : 503);
    }
    return Response.json({ ...preview, ...data }, { headers });
  } catch (error) {
    return itemErrorResponse(error);
  }
}
