"use client";

import Link from "next/link";
import { useEffect, useState, type ComponentProps } from "react";
import { type DayBasis, type ProductSales } from "@/lib/analytics/dashboard";
import { salesRating } from "@/lib/analytics/benchmarks";
import { defaultShift, onlinePlatforms, type DashboardShift, type OnlinePlatform, type OnlineSales } from "@/lib/analytics/dashboard-extras";
import type { DashboardMode } from "@/lib/analytics/types";
import type { AttendanceQueuePage } from "@/lib/staffing/attendance-queue";
import { Delta, Icon, SalesChart, dateLabel, money, number } from "./dashboard-charts";
import { ArrowIcon } from "./staffing/modal";
import styles from "./dashboard.module.css";
import overview from "./dashboard-overview.module.css";

export function CardTitle({ icon, children }: { icon: ComponentProps<typeof Icon>["name"]; children: React.ReactNode }) {
  return <h2 className={overview.cardTitle}><Icon name={icon} />{children}</h2>;
}

export function DashboardKpi({ title, icon, value, change, label, compact = false }: {
  title: string; icon: ComponentProps<typeof Icon>["name"]; value: string; change: number | null; label: string; compact?: boolean;
}) {
  return <section className={`${styles.panel} ${overview.kpi}`}>
    <CardTitle icon={icon}>{title}</CardTitle>
    <div className={overview.metric}><strong className={compact ? overview.aov : undefined}>{value}</strong><Delta value={change} label={label} /></div>
  </section>;
}

const ratingIcons = { excellent: "star", good: "thumbUp", average: "minus", poor: "thumbDown", dangerous: "warning" } as const;

export function SalesRating({ revenue, peak }: { revenue: number; peak?: { date: string; revenue: number } | null }) {
  if (!peak) return null;
  const grade = salesRating(revenue, peak.revenue);
  if (!grade) return null;
  const detail = `${number.format(revenue / peak.revenue * 100)}% of the record day (${money(peak.revenue)} on ${dateLabel(peak.date, { day: "numeric", month: "short", year: "numeric" })})`;
  return <span className={overview.salesGrade} data-grade={grade} title={detail}>
    <Icon name={ratingIcons[grade]} />{grade}<span className="sr-only"> · {detail}</span>
  </span>;
}

function useDashboardResource<T>(url: string | null, refresh: number, pollMs = 0) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!url) return;
    const endpoint = url;
    const controller = new AbortController();
    let inFlight = false;
    async function load() {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Could not load this card.");
        if (!controller.signal.aborted) setResult({ url: endpoint, data: payload as T });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ url: endpoint, error: error instanceof Error ? error.message : "Could not load this card." });
      } finally { inFlight = false; }
    }
    void load();
    const timer = pollMs ? window.setInterval(load, pollMs) : undefined;
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [url, refresh, pollMs]);
  return result?.url === url ? result : undefined;
}

export function ActionCard({ storeId, refresh, demo }: { storeId: string; refresh: number; demo: boolean }) {
  const branch = new URLSearchParams({ store: storeId });
  const result = useDashboardResource<Pick<AttendanceQueuePage, "pendingCount">>(
    demo ? null : `/api/staffing/attendance?${branch}&summary=1`, refresh, 30_000,
  );
  const count = result?.data?.pendingCount ?? 0;
  const subject = count === 1 ? "Attendance record" : "Attendance records";
  const status = count === 1 ? "Needs review" : "Need review";
  return count > 0
    ? <Link href={`/staffing/attendance?${branch}`} prefetch={false} className={overview.actionLink} aria-label={`${number.format(count)} ${subject.toLowerCase()} ${status.toLowerCase()}`}>
        <span className={overview.actionIcon}><Icon name="people" /></span>
        <strong className={overview.actionCount}>{number.format(count)}</strong>
        <span className={overview.actionText}>
          <span>{subject}</span>
          <small>{status}</small>
        </span>
        <span className={overview.actionArrow}><ArrowIcon /></span>
      </Link>
    : <p role="status" className={`${styles.panel} ${overview.actionStatus}`}>{demo || result?.error ? "Attendance reviews unavailable." : result ? "All caught up." : "Checking attendance…"}</p>;
}

function Avatar({ name }: { name: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase();
  const hue = name.charCodeAt(0) % 4;
  return <span className={overview.avatar} data-hue={hue} aria-hidden="true">{initials}</span>;
}

export function ActiveShiftCard({ storeId, today, now, timeZone, refresh, demo }: {
  storeId: string; today: string; now: number; timeZone: string; refresh: number; demo: boolean;
}) {
  const result = useDashboardResource<{ date: string; shifts: DashboardShift[] }>(demo ? null : `/api/analytics/shifts?${new URLSearchParams({ store: storeId, day: today })}`, refresh, 30_000);
  const [selection, setSelection] = useState<{ day: string; id: string }>();
  const shifts = result?.data?.shifts ?? [];
  const shift = (selection?.day === today && shifts.find((option) => option.id === selection.id)) || defaultShift(shifts, now);
  const index = shift ? shifts.indexOf(shift) : -1;
  const onDuty = shift?.people.filter((person) => person.onDuty).length ?? 0;
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const zone = timeZone === "Asia/Makassar" ? "WITA" : "WIB";
  return <section className={`${styles.panel} ${overview.shift}`}>
    <div className={overview.shiftTop}><CardTitle icon="people">Active shift</CardTitle>
      {shift && <div className={overview.shiftArrows}>
        <button type="button" aria-label="Previous shift" disabled={index <= 0} onClick={() => setSelection({ day: today, id: shifts[index - 1].id })}><Icon name="chevronLeft" /></button>
        <button type="button" aria-label="Next shift" disabled={index >= shifts.length - 1} onClick={() => setSelection({ day: today, id: shifts[index + 1].id })}><Icon name="chevronRight" /></button>
      </div>}
    </div>
    {shift ? <>
      <div className={overview.shiftSummary}>
        <div className={overview.shiftTiming}><strong title={shift.label}>{shift.label}</strong><small>{formatter.format(new Date(shift.startsAt))}–{formatter.format(new Date(shift.endsAt))} {zone}</small></div>
        <div className={overview.shiftPresence}>
          <span className={overview.dutyKey}><i />{onDuty} on duty</span>
          <div className={overview.avatarStack} aria-label={`${shift.people.length} staff scheduled`}>{shift.people.slice(0, 4).map((person) => <Avatar key={person.id} name={person.name} />)}{shift.people.length > 4 && <span className={overview.avatar}>+{shift.people.length - 4}</span>}</div>
        </div>
      </div>
      <ul key={shift.id} className={overview.roster} aria-label="Scheduled staff" tabIndex={0}>{shift.people.map((person) => <li key={person.id}>
        <span className={overview.personAvatar}><Avatar name={person.name} />{person.onDuty && <i className={overview.dutyDot}><span className="sr-only">On duty</span></i>}</span>
        <span className={overview.personName} title={person.name}>{person.name}</span>
        {person.roles.length > 0 && <span className={overview.roles} title={person.roles.join(", ")}>{person.roles.map((role) => <span key={role}>{role}</span>)}</span>}
      </li>)}</ul>
    </> : <p className={overview.empty} role="status">{demo ? "Scheduled staff appear when staffing is connected." : result?.error || (result ? "No shifts scheduled today." : "Loading today’s shifts…")}</p>}
  </section>;
}

const pieColors = ["#b83b20", "#e5a824", "#205743", "#e8a98a", "#6d839f", "#d5d8dc"];

export function categorySales(products: ProductSales[]) {
  const groups = new Map<string, ProductSales>();
  for (const product of products) {
    const name = product.category?.trim() || "Uncategorized";
    const key = name.toLocaleLowerCase("id-ID");
    let group = groups.get(key);
    if (!group) { group = { code: key, name, category: name, revenue: 0, units: 0, hours: Array(24).fill(0) }; groups.set(key, group); }
    group.units += product.units;
    group.revenue += product.revenue;
    for (let hour = 0; hour < 24; hour++) group.hours[hour] += product.hours[hour];
  }
  return [...groups.values()].filter((group) => group.units > 0).sort((a, b) => b.units - a.units || a.name.localeCompare(b.name));
}

export function CategoryPerformance({ categories }: { categories: ProductSales[] }) {
  const total = categories.reduce((sum, category) => sum + category.units, 0);
  const groups = categories.slice(0, 5).map(({ name, units }) => ({ name, units }));
  if (categories.length > 5) groups.push({ name: "Other categories", units: categories.slice(5).reduce((sum, category) => sum + category.units, 0) });
  let start = 0;
  const slices = groups.map((group, index) => {
    const end = start + group.units / total * 100;
    const slice = `${pieColors[index]} ${start}% ${end}%`;
    start = end;
    return slice;
  });
  return <section className={`${styles.panel} ${overview.category}`}>
    <CardTitle icon="chart">Category performance</CardTitle>
    {groups.length ? <div className={overview.categoryBody}>
      <div className={overview.pie} aria-hidden="true" style={{ background: `conic-gradient(${slices.join(",")})` }} />
      <ul>{groups.map((group, index) => <li key={index}><i style={{ background: pieColors[index] }} /><div><b>{group.name}</b><small>{number.format(group.units)} units · {number.format(group.units / total * 100)}%</small></div></li>)}</ul>
    </div> : <p className={overview.empty}>No category sales for this period.</p>}
  </section>;
}

export function ProductPerformance({ products }: { products: ProductSales[] }) {
  const ranked = products.filter((product) => product.units > 0).sort((a, b) => b.units - a.units || b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, 10);
  const revenue = products.reduce((sum, product) => sum + product.revenue, 0);
  return <section className={`${styles.panel} ${overview.products}`}>
    <CardTitle icon="chart">Product performance</CardTitle>
    {ranked.length ? <ol tabIndex={0} aria-label="Top products by units sold">{ranked.map((product, index) => <li key={product.code}>
      <span className={overview.rank}>{index + 1}</span><div><b>{product.name}</b><small>{number.format(product.units)} units · {money(product.revenue)}</small></div>
      <strong aria-label={revenue > 0 ? `${number.format(product.revenue / revenue * 100)}% of net sales` : undefined}>{revenue > 0 ? `${number.format(product.revenue / revenue * 100)}%` : "—"}</strong>
    </li>)}</ol> : <p className={overview.empty}>No product sales for this period.</p>}
  </section>;
}

export function StockAtRiskCard() {
  return <section className={styles.panel}>
    <CardTitle icon="warning">Stock at risk</CardTitle>
    <p className={overview.empty}>Low-stock alerts require branch stock balances and minimum stock levels.</p>
  </section>;
}

export function OnlineSalesCard({ storeId, date, mode, basis, refresh, demo }: {
  storeId: string; date: string; mode: DashboardMode; basis: DayBasis; refresh: number; demo: boolean;
}) {
  const [platform, setPlatform] = useState<"all" | OnlinePlatform>("all");
  const query = new URLSearchParams({ store: storeId, date, mode, day: basis, platform });
  const result = useDashboardResource<OnlineSales | null>(demo ? null : `/api/analytics/platform-sales?${query}`, refresh, mode === "live" ? 60_000 : 0);
  const sales = result?.data;
  const chartSeries = sales?.breakdown.map((series) => ({ ...onlinePlatforms[series.platform], values: series.values })) ?? [];
  const coverageNote = sales?.uncovered.map((channel) => onlinePlatforms[channel].label).join(", ");
  return <section className={`${styles.panel} ${overview.online}`}>
    <div className={overview.cardLine}><CardTitle icon="globe">Online platform sales</CardTitle>
      <select className={overview.control} aria-label="Online platform" value={platform} onChange={(event) => setPlatform(event.target.value as "all" | OnlinePlatform)}>
        <option value="all">All platforms</option><option value="grabfood">GrabFood</option><option value="gofood">GoFood</option><option disabled>ShopeeFood</option>
      </select>
    </div>
    {sales && chartSeries.length > 0 ? <>
      <div className={`${overview.metric} ${overview.onlineValue}`}><strong>{money(sales.sales)}</strong><Delta value={sales.comparison} label={sales.comparisonLabel} /></div>
      <SalesChart fill values={sales.values.map((value) => value ?? 0)} missing={sales.values.map((value) => value === null)} stacked={chartSeries}
        labels={sales.labels} seriesLabel="After platform fees" operatingHours={basis === "operating"} />
      <div className={overview.onlineLegend}>{sales.breakdown.map((series) => <span key={series.platform}><i style={{ backgroundColor: onlinePlatforms[series.platform].color }} />{onlinePlatforms[series.platform].label} <b>{money(series.sales)}</b></span>)}</div>
      {sales.incomplete && <p className={overview.coverage}>Full report coverage is unverified for {coverageNote}. Gaps indicate unverified data.</p>}
      <dl className={overview.onlineTotals}><div><dt>Transactions</dt><dd>{number.format(sales.orders)}</dd></div><div><dt>Avg order value</dt><dd>{sales.orders ? money(sales.sales / sales.orders) : "—"}</dd></div></dl>
    </> : <p className={overview.empty} role="status">{demo ? "Online sales appear after an import." : result?.error || (sales?.legacyGrab ? "Re-upload the GrabFood report to include its after-fee revenue." : result ? "No platform report for this period." : "Loading online sales…")}</p>}
    {!!chartSeries.length && sales?.legacyGrab && <p className={overview.coverage}>Re-upload older GrabFood reports to include their after-fee revenue.</p>}
  </section>;
}
