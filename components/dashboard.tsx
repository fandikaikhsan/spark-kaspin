"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "./app-shell";
import { addDays, averageOrderValue, hourlyRevenue, businessClock, dashboardDayBasis, hoursForBasis, localClock, percentageChange, productSales, type DayBasis } from "@/lib/analytics/dashboard";
import type { DailyAnalytics, DashboardMode, DashboardReport, DashboardTotals } from "@/lib/analytics/types";
import type { NavigationAccount } from "@/lib/navigation";
import { Delta, Icon, ReceiptCard, SalesChart, dateLabel, money, number, sum } from "./dashboard-charts";
import { ItemHeatmap, ReportDetails } from "./dashboard-details";
import { DashboardMenuHeader } from "./dashboard-page-heading";
import styles from "./dashboard.module.css";
import overview from "./dashboard-overview.module.css";
import { ActionCard, ActiveShiftCard, CardTitle, CategoryPerformance, DashboardKpi, OnlineSalesCard, ProductPerformance, SalesRating, StockAtRiskCard, categorySales } from "./dashboard-overview";
import { DashboardUpload } from "./dashboard-upload";

export function Dashboard({ initialData, initialMode = "live", initialNow, user }: {
  initialData: DailyAnalytics; initialMode?: DashboardMode; initialNow: number; user?: NavigationAccount;
}) {
  const [data, setData] = useState(initialData);
  const [mode, setMode] = useState<DashboardMode>(initialMode);
  const [dailyBasis, setDailyBasis] = useState<DayBasis>(initialMode === "daily" ? initialData.basis ?? "calendar" : "calendar");
  const [date, setDate] = useState(initialData.date);
  const [storeId, setStoreId] = useState(initialData.store.id);
  const [report, setReport] = useState<DashboardReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(initialNow);
  const [newReceipts, setNewReceipts] = useState<Set<string>>(new Set());
  const [navigationOffset, setNavigationOffset] = useState(72);
  const heading = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null), currentData = useRef(data);
  const store = data.stores.find((store) => store.id === storeId) || initialData.store;
  const basis = dashboardDayBasis(mode, dailyBasis);
  const clock = businessClock(store.timeZone, new Date(now), basis);
  const today = localClock(store.timeZone, new Date(now)).date;
  const slots = hoursForBasis(basis);
  const selectedDate = mode === "live" ? clock.date : date;
  const currentReport = report?.date === selectedDate && report.mode === mode && report.basis === basis && report.storeId === storeId ? report : null;
  const ready = mode === "monthly" ? currentReport !== null : data.date === selectedDate && data.store.id === storeId && data.basis === basis;
  const items = useMemo(() => mode === "monthly" ? currentReport?.hourlyItems || [] : data.hourlyItems, [mode, currentReport, data.hourlyItems]);
  const products = useMemo(() => productSales(items), [items]);
  const categories = useMemo(() => categorySales(products), [products]);
  const totals: DashboardTotals = mode === "monthly" ? {
    revenue: sum(currentReport?.daily.map((day) => day.revenue) || []), units: sum(currentReport?.daily.map((day) => day.units) || []), transactions: sum(currentReport?.daily.map((day) => day.transactions) || []),
  } : { revenue: data.totalRevenue, units: data.totalUnits, transactions: data.transactionCount };
  const comparison = currentReport?.comparison, aov = averageOrderValue(totals);
  const comparisonAov = comparison ? averageOrderValue(comparison) : null;
  const comparisonLabel = currentReport ? mode === "monthly"
    ? `vs previous month${currentReport.comparisonThrough ? ", same elapsed period" : ""}`
    : `vs 7-day avg.${currentReport.comparisonThrough ? ", same time" : ""}` : "";
  const hoursRevenue = useMemo(() => hourlyRevenue(items), [items]);
  const saleValues = mode === "monthly" ? currentReport?.daily.map((day) => day.revenue) || [] : slots.map((hour) => hoursRevenue[hour]);
  const saleLabels = mode === "monthly" ? currentReport?.daily.map((day) => String(Number(day.date.slice(8)))) || [] : slots.map((hour) => `${String(hour).padStart(2, "0")}:00`);
  const isToday = mode !== "monthly" && selectedDate === clock.date;
  const feedMatches = data.store.id === storeId && data.date === selectedDate && data.basis === basis;
  const hasImportedReceipts = feedMatches && data.recentTransactions.some(receipt => receipt.receiptNumber === null);
  const syncAge = feedMatches && data.lastSyncedAt ? Math.max(0, (now - Date.parse(data.lastSyncedAt)) / 1000) : null;
  const syncText = mode !== "live" ? "Historical view" : !feedMatches ? "Loading…" : data.source === "demo" ? "Sample data" : hasImportedReceipts ? "Includes Excel imports" : syncAge === null ? "No successful sync yet" : syncAge < 60 ? `Synced ${Math.floor(syncAge)}s ago` : syncAge < 3600 ? `Synced ${Math.floor(syncAge / 60)}m ago` : `Synced ${Math.floor(syncAge / 3600)}h ago`;

  useEffect(() => {
    const element = heading.current;
    if (!element) return;
    const alignNavigation = () => setNavigationOffset(element.getBoundingClientRect().height + parseFloat(getComputedStyle(element).marginBottom));
    const observer = new ResizeObserver(alignNavigation);
    observer.observe(element); alignNavigation();
    return () => observer.disconnect();
  }, []);
  useEffect(() => { currentData.current = data; }, [data]);
  useEffect(() => { setNow(Date.now()); const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id); }, []);
  useEffect(() => { window.history.replaceState(null, "", `/?${new URLSearchParams({ store: storeId, view: mode, date: selectedDate, day: basis })}`); }, [mode, selectedDate, storeId, basis]);
  useEffect(() => {
    if (mode === "monthly") { setLoading(false); return; }
    const controller = new AbortController();
    let active = true, inFlight = false;
    async function load(quiet: boolean) {
      if (inFlight) return;
      inFlight = true;
      if (!quiet) setLoading(true);
      try {
        const response = await fetch(`/api/analytics?${new URLSearchParams({ store: storeId, date: selectedDate, day: basis })}`, { cache: "no-store", signal: controller.signal });
        if (response.status === 401) { window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); return; }
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Could not refresh dashboard");
        if (!active) return;
        const next = payload as DailyAnalytics, previous = currentData.current;
        const sameFeed = previous.date === next.date && previous.store.id === next.store.id && previous.basis === next.basis;
        const previousIds = new Set(previous.recentTransactions.map((receipt) => receipt.transactionCode));
        const arrivals = sameFeed ? next.recentTransactions.filter((receipt) => !previousIds.has(receipt.transactionCode)).map((receipt) => receipt.transactionCode) : [];
        currentData.current = next; setData(next); setError(null);
        if (arrivals.length) setNewReceipts(new Set(arrivals));
      } catch (reason) {
        if (active && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not refresh dashboard");
      } finally { inFlight = false; if (active) setLoading(false); }
    }
    void load(false);
    const timer = mode === "live" ? window.setInterval(() => void load(true), Math.max(3, data.refreshSeconds) * 1000) : null;
    return () => { active = false; controller.abort(); if (timer !== null) window.clearInterval(timer); };
  }, [selectedDate, storeId, mode, basis, refreshKey, data.refreshSeconds]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true, inFlight = false;
    async function load() {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`/api/analytics/report?${new URLSearchParams({ store: storeId, date: selectedDate, mode, day: basis })}`, { cache: "no-store", signal: controller.signal });
        if (response.status === 401) { window.location.assign("/login"); return; }
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Could not load period details");
        if (active) { setReport(payload as DashboardReport); setReportError(null); }
      } catch (reason) {
        if (active && !controller.signal.aborted) setReportError(reason instanceof Error ? reason.message : "Could not load period details");
      } finally { inFlight = false; }
    }
    void load();
    const timer = mode === "live" ? window.setInterval(() => void load(), 60_000) : null;
    return () => { active = false; controller.abort(); if (timer !== null) window.clearInterval(timer); };
  }, [selectedDate, storeId, mode, basis, refreshKey]);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => rail.current?.scrollTo({ left: 0, behavior: "auto" }));
    setNewReceipts(new Set());
    return () => window.cancelAnimationFrame(id);
  }, [selectedDate, storeId, mode, basis, ready]);
  useEffect(() => {
    if (!newReceipts.size) return;
    rail.current?.scrollTo({ left: 0, behavior: "smooth" });
    const id = window.setTimeout(() => setNewReceipts(new Set()), 4000);
    return () => window.clearTimeout(id);
  }, [newReceipts]);

  function changeMode(next: DashboardMode) {
    if (next === mode) return;
    const nextToday = businessClock(store.timeZone, new Date(now), dashboardDayBasis(next, dailyBasis)).date;
    if (next === "live") setDate(nextToday);
    else if (next === "daily" && mode === "live") setDate(addDays(nextToday, -1));
    else if (date > nextToday) setDate(nextToday);
    setMode(next); setError(null); setReportError(null);
  }

  function movePeriod(amount: -1 | 1) {
    if (mode === "live") return;
    let next: string;
    if (mode === "monthly") {
      const month = new Date(`${selectedDate.slice(0, 7)}-01T12:00:00Z`);
      month.setUTCMonth(month.getUTCMonth() + amount);
      next = month.toISOString().slice(0, 10);
    } else next = addDays(selectedDate, amount);
    if (next > clock.date) return;
    setDate(next); setError(null); setReportError(null);
  }

  return <AppShell stores={data.stores} storeId={storeId} user={user} navigationOffset={navigationOffset} onStoreChange={(id) => {
    const next = data.stores.find((store) => store.id === id);
    if (next) { const today = businessClock(next.timeZone, new Date(), basis).date; setStoreId(next.id); setDate(mode === "live" || date > today ? today : date); setError(null); setReportError(null); }
  }} status={<span className={styles.sync}><i className={mode === "live" && (syncAge === null || syncAge > 60) && data.source !== "demo" ? styles.staleDot : ""} />{syncText}</span>}>
    <main><DashboardMenuHeader className={styles.heading} headingClassName={styles.dashboardTitle} ref={heading}
      section="Dashboard" title={store.name.replace(/^Sarkop\s+/i, "")}>
      <div className={styles.headingControls}><div className={styles.periodControls}><div className={styles.tabs} role="tablist" aria-label="Dashboard view">{(["live", "daily", "monthly"] as const).map((view) => <button type="button" key={view} id={`view-${view}`} role="tab" aria-selected={mode === view} aria-controls="dashboard-view" onClick={() => changeMode(view)}>{view === "live" && <i className={styles.liveDot} aria-hidden="true" />}{view[0].toUpperCase() + view.slice(1)}</button>)}</div>
      <div className={styles.calendar}>
        {mode !== "live" && <button className={styles.periodArrow} type="button" aria-label={mode === "monthly" ? "Previous month" : "Previous day"} title={mode === "monthly" ? "Previous month" : "Previous day"} onClick={() => movePeriod(-1)}><Icon name="chevronLeft" /></button>}
        <label><span className="sr-only">{mode === "monthly" ? "Month" : basis === "operating" ? "Operating date" : "Calendar date"}</span><input type={mode === "monthly" ? "month" : "date"} value={mode === "monthly" ? selectedDate.slice(0, 7) : selectedDate} max={mode === "monthly" ? clock.date.slice(0, 7) : clock.date} onChange={(event) => { if (!event.target.value) return; const next = mode === "monthly" ? `${event.target.value}-01` : event.target.value; if (mode === "live" && next !== clock.date) setMode("daily"); setDate(next); setError(null); setReportError(null); }} /></label>
        {mode !== "live" && <button className={styles.periodArrow} type="button" aria-label={mode === "monthly" ? "Next month" : "Next day"} title={mode === "monthly" ? "Next month" : "Next day"} disabled={mode === "monthly" ? selectedDate.slice(0, 7) >= clock.date.slice(0, 7) : selectedDate >= clock.date} onClick={() => movePeriod(1)}><Icon name="chevronRight" /></button>}
      </div><button className={styles.refresh} type="button" aria-label="Refresh dashboard" title="Refresh dashboard" disabled={loading} onClick={() => setRefreshKey((key) => key + 1)}><Icon name="refresh" /></button></div>
      {mode === "daily" && <select className={overview.control} aria-label="Day basis" value={dailyBasis} onChange={(event) => {
        const next = event.target.value as DayBasis;
        const last = businessClock(store.timeZone, new Date(now), next).date;
        setDailyBasis(next); if (date > last) setDate(last); setError(null); setReportError(null);
      }}><option value="calendar">Calendar day</option><option value="operating">Operating day</option></select>}
      {(user?.role === "admin" || user?.role === "super_admin") && data.source !== "demo" && <button type="button" className={styles.uploadLink}
        aria-label="Upload sales reports" title="Upload sales reports" onClick={() => setUploadOpen(true)}><Icon name="upload" /></button>}
    </div></DashboardMenuHeader>
      {data.source === "demo" && <div className={styles.notice}>Sample data · connect Supabase and sync transactions to see live sales.</div>}
      {error && <div className={styles.error} role="alert">{error}</div>}
      {reportError && <div className={styles.notice} role="status">Period details unavailable: {reportError} <button type="button" onClick={() => setRefreshKey((key) => key + 1)}>Retry</button></div>}
      <div id="dashboard-view" role="tabpanel" aria-labelledby={`view-${mode}`} aria-busy={loading || !ready} className={styles.view}>
        <div className={overview.top}>
          {ready ? <>
            <section className={`${styles.panel} ${overview.hero}`}>
              <div className={overview.cardLine}>
                <CardTitle icon="dollar">Net sales{mode === "monthly" && selectedDate.slice(0, 7) === clock.date.slice(0, 7) ? " · MTD" : ""}</CardTitle>
                {mode !== "monthly" && <SalesRating revenue={totals.revenue} peak={currentReport?.benchmarks.dailyPeak} />}
              </div>
              <div className={overview.metric}><strong>{money(totals.revenue)}</strong><Delta value={percentageChange(totals.revenue, comparison?.revenue)} label={comparisonLabel} /></div>
              <SalesChart fill operatingHours={basis === "operating"} values={saleValues} labels={saleLabels} lineAverage={currentReport?.benchmarks.average} peakValues={currentReport?.benchmarks.peak} peakDates={currentReport?.benchmarks.peakDates} seriesLabel={mode === "live" ? "Today" : mode === "monthly" ? "Selected month" : dateLabel(selectedDate)} tooltipLabels={mode === "monthly" ? currentReport?.daily.map((day) => dateLabel(day.date, { day: "numeric", month: "short", year: "numeric" })) : undefined} averageLabel={currentReport?.benchmarks.averageLabel} partialIndex={isToday ? clock.hourIndex : mode === "monthly" && currentReport?.endDate === clock.date ? saleValues.length - 1 : undefined} futureAfter={isToday ? clock.hourIndex : undefined} /><div className={styles.chartLegend}><span><i />{mode === "monthly" ? dateLabel(`${selectedDate.slice(0, 7)}-01`, { month: "long" }) : dateLabel(selectedDate)}</span>{currentReport?.benchmarks.peak?.some((value) => value !== null) && <span title="All-time maximum for each interval, drawn from different dates"><i className={styles.peakSwatch} />Peak</span>}{!!currentReport?.benchmarks.average.length && <span><i className={styles.averageSwatch} />{currentReport.benchmarks.averageLabel}</span>}{(isToday || mode === "monthly" && currentReport?.endDate === clock.date) && <span>Current {mode === "monthly" ? "day" : "hour"} is partial · {store.timeZone === "Asia/Makassar" ? "WITA" : "WIB"}</span>}</div>
            </section>
            <div className={overview.kpis}>
              <DashboardKpi icon="package" title="Items sold" value={number.format(totals.units)} change={percentageChange(totals.units, comparison?.units)} label={comparisonLabel} />
              <DashboardKpi icon="receipt" title="Transactions" value={number.format(totals.transactions)} change={percentageChange(totals.transactions, comparison?.transactions)} label={comparisonLabel} />
              <DashboardKpi icon="wallet" title="Avg order value" value={aov === null ? "—" : money(aov)} change={aov === null ? null : percentageChange(aov, comparisonAov)} label={comparisonLabel} compact />
            </div>
          </> : <section className={`${styles.panel} ${styles.loading} ${overview.topLoading}`} role="status">{reportError || error ? "Unable to load this period. Use Refresh to try again." : "Loading sales for this period…"}</section>}
          <div className={overview.rightStack} key={storeId}>
            <ActiveShiftCard storeId={storeId} today={today} now={now} timeZone={store.timeZone} refresh={refreshKey} demo={data.source === "demo"} />
            <ActionCard storeId={storeId} refresh={refreshKey} demo={data.source === "demo"} />
          </div>
        </div>
        {ready && <>
          <div className={overview.bottom}>
            <OnlineSalesCard key={storeId} storeId={storeId} date={selectedDate} mode={mode} basis={basis} refresh={refreshKey} demo={data.source === "demo"} />
            <CategoryPerformance categories={categories} />
            <ProductPerformance products={products} />
          </div>
          {mode === "live" ? <>
            <div className={overview.activity}><ItemHeatmap key={`${selectedDate}-${storeId}`} products={products} categories={categories} basis={basis} date={selectedDate} today={clock.date} currentHour={clock.hour} timeZone={store.timeZone} /><StockAtRiskCard /></div>
            <section className={`${styles.panel} ${styles.railPanel}`} aria-labelledby="receipts-title">
              <div className={styles.panelHeading}><h2 id="receipts-title">Live Transactions</h2></div>
              {data.recentTransactions.length
                ? <div className={`receipt-rail ${styles.receiptRail}`} ref={rail} aria-label="Live transactions, newest first">
                    {[...data.recentTransactions].reverse().map((receipt) => <ReceiptCard key={receipt.transactionCode} transaction={receipt} timeZone={store.timeZone} isNew={newReceipts.has(receipt.transactionCode)} />)}
                  </div>
                : <div className={styles.empty}>No receipts have arrived for this date yet.</div>}
            </section>
          </> : currentReport ? <ReportDetails report={currentReport} products={products} /> : <section className={styles.panel}><p className={styles.caption}>Loading period details…</p></section>}
        </>}
        <Link className={overview.transactionsLink} prefetch={false} href={`/transactions?${new URLSearchParams({ store: storeId, date: selectedDate, day: basis })}`}>
          <Icon name="receipt" /><span>See all transactions</span>
        </Link>
      </div>
      {uploadOpen && <DashboardUpload storeId={storeId} storeName={store.name} onClose={() => setUploadOpen(false)} onSaved={() => setRefreshKey((key) => key + 1)} />}
    </main>
  </AppShell>;
}
