"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { TransactionReceipt } from "@/lib/analytics/types";
import { addDays, BUSINESS_HOURS } from "@/lib/analytics/dashboard";
import type { ProductSales } from "@/lib/analytics/dashboard";
import { ChartTooltip } from "./chart-tooltip";
import styles from "./dashboard.module.css";
import { receiptDiscount } from "@/lib/analytics/pricing";

export const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export const money = (value: number) => currency.format(value);
export const shortMoney = (value: number) => value >= 1_000_000 ? `Rp${number.format(value / 1_000_000)} jt` : value >= 1000 ? `Rp${number.format(value / 1000)} rb` : money(value);
export const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
export const hours = BUSINESS_HOURS;
export const dateLabel = (date: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

type IconName = "chart" | "boxes" | "cart" | "book" | "people" | "settings" | "logout" | "bell" | "pin" | "refresh" | "package" | "receipt" | "wallet" | "plus" | "chevronLeft" | "chevronRight" | "chevronDown" | "filter" | "sort" | "upload" | "check" | "search" | "calendar" | "dollar" | "globe" | "warning" | "star" | "thumbUp" | "thumbDown" | "minus";
const thumb = "M7 10H4v9h3m0-9 4-7h.7a2 2 0 0 1 2 2.4L13 9h5a2 2 0 0 1 2 2.4l-1.2 6a2 2 0 0 1-2 1.6H7z";
export function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    chart: <path d="M4 4v16h16M7 14l4-5 4 3 5-7" />,
    boxes: <path d="m12 3 9 5v9l-9 5-9-5V8l9-5ZM3 8l9 5 9-5M12 13v9M7.5 5.5l9 5" />,
    cart: <><path d="M3 4h2l2.5 11H19l2-8H6" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
    book: <path d="M12 6v15M3 4c4-1 6 0 9 2 3-2 5-3 9-2v15c-4-1-6 0-9 2-3-2-5-3-9-2V4Z" />,
    people: <path d="M12 5a3.2 3.2 0 0 1 2.1 5.6c-.5.5-.4.8.2 1.1 2.5 1 3.7 2.7 3.7 5.3v2.2c-2 1.6-10 1.6-12 0V17c0-2.6 1.2-4.3 3.7-5.3.6-.3.7-.6.2-1.1A3.2 3.2 0 0 1 12 5Zm-5.5.3A2.8 2.8 0 0 0 3 9.7c.5.5.4.8-.2 1.1C1.4 11.7 1 13 1 15v2.1c.8.5 1.6.7 2.5.7m14-12.5A2.8 2.8 0 0 1 21 9.7c-.5.5-.4.8.2 1.1 1.4.9 1.8 2.2 1.8 4.2v2.1c-.8.5-1.6.7-2.5.7" />,
    settings: <><path d="m9.5 3-.6 2.2-1.5.9-2.2-.6-2.5 4.3 1.6 1.6v1.8l-1.6 1.6 2.5 4.3 2.2-.6 1.5.9.6 2.2h5l.6-2.2 1.5-.9 2.2.6 2.5-4.3-1.6-1.6v-1.8l1.6-1.6-2.5-4.3-2.2.6-1.5-.9-.6-2.2h-5Z" /><circle cx="12" cy="12" r="3" /></>,
    logout: <><path d="M9 4H4v16h5M14 8l4 4-4 4M8 12h10" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    chevronLeft: <path d="m14 6-6 6 6 6" />,
    chevronRight: <path d="m10 6 6 6-6 6" />,
    chevronDown: <path d="m6 9 6 6 6-6" />,
    check: <path d="m5 12 4 4L19 6" />,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" /></>,
    filter: <path d="M4 5h16l-6 7v5l-4 2v-7Z" />,
    sort: <path d="M7 19V5m-3 3 3-3 3 3m5-3v14m-3-3 3 3 3-3" />,
    upload: <path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4" />,
    pin: <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2" /></>,
    refresh: <><path d="M20.2 8.2a8.5 8.5 0 1 0 .1 7.3" strokeWidth="2.6"/><path d="m21 3-7 7 7 1V3Z" fill="currentColor" stroke="none"/></>,
    package: <path d="m12 2 9 5-9 5-9-5 9-5ZM3 7v10l9 5 9-5V7M12 12v10M7 5l9 5" />,
    receipt: <path d="m5 3 2 2 2-2 3 2 3-2 2 2 2-2v18l-2-2-2 2-3-2-3 2-2-2-2 2V3Zm4 5h6m-6 4h6m-6 4h4" />,
    wallet: <><path d="M20 7H4V4h14v3M4 7v13h16V7m0 4h-6v5h6" /><circle cx="17" cy="13.5" r=".5" /></>,
    dollar: <path d="M12 2v20m5-15H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 1 1 0 7H6" transform="translate(0 -2)" />,
    globe: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>,
    warning: <path d="M12 3 2 21h20L12 3Zm0 6v5m0 3h.01" />,
    star: <path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9L12 3Z" />,
    thumbUp: <path d={thumb} />,
    thumbDown: <path d={thumb} transform="rotate(180 12 12)" />,
    minus: <path d="M5 12h14" />,
  };
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export function Delta({ value, label }: { value: number | null; label: string }) {
  return <div className={styles.delta}><span className={styles.deltaValue}>
    {value !== null && value !== 0 && <i className={value > 0 ? styles.up : styles.down} aria-hidden="true" />}
    {value === null ? "—" : `${number.format(Math.abs(value))}%`}
    <span className="sr-only">{value === null ? "Comparison unavailable" : value > 0 ? " increase" : value < 0 ? " decrease" : " change"}</span>
  </span><span>{value === null ? "No prior-period data" : label}</span></div>;
}

export function SalesChart({ values, labels, amount = true, lineAverage, peakValues, peakDates, averageLabel = "7-day average", seriesLabel = "Selected period", tooltipLabels, partialIndex, futureAfter, compact = false, fill = false, quantityLabel = "units", color = "#bf3e1c", missing, operatingHours = true, stacked }: {
  values: number[]; labels: string[]; amount?: boolean; lineAverage?: (number | null)[]; peakValues?: (number | null)[]; peakDates?: (string | null)[]; averageLabel?: string; seriesLabel?: string; tooltipLabels?: string[];
  partialIndex?: number; futureAfter?: number; compact?: boolean; fill?: boolean; quantityLabel?: string;
  color?: string; missing?: boolean[]; operatingHours?: boolean;
  stacked?: { label: string; color: string; values: (number | null)[] }[];
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 500, height: 250 });
  const width = size.width;
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.max(240, Math.floor(entry.contentRect.width)), height: Math.max(180, Math.floor(entry.contentRect.height)) }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const height = compact ? 156 : fill ? size.height : 250;
  const left = amount ? 58 : 36, right = 12, top = 16, bottom = 27;
  const pw = width - left - right, ph = height - top - bottom;
  const slotWidth = pw / Math.max(1, values.length);
  const positive = values.map(() => 0), negative = values.map(() => 0);
  const layers = (stacked ?? [{ label: seriesLabel, color, values: values.map((value, index) => missing?.[index] ? null : value) }])
    .map((series) => ({ ...series, points: series.values.map((value, index) => {
      if (value === null) return null;
      const baseline = value < 0 ? negative : positive;
      const from = baseline[index], to = from + value;
      baseline[index] = to;
      return { from, to };
    }) }));
  const references = [...(lineAverage ?? []), ...(peakValues ?? [])].filter((value): value is number => value !== null);
  const max = Math.max(1, ...positive, ...references);
  const min = Math.min(0, ...negative, ...references);
  const power = 10 ** Math.floor(Math.log10(max));
  const ceiling = Math.ceil(max / (power / 2)) * (power / 2);
  const x = (index: number) => left + (index + .5) * slotWidth;
  const y = (value: number) => top + ph - ((value - min) / (ceiling - min)) * ph;
  const last = futureAfter === undefined ? values.length - 1 : Math.min(futureAfter, values.length - 1);
  const curve = (points: (number | null)[]) => points.map((value, index, all) => value === null ? "" : `${index === 0 || all[index - 1] === null ? "M" : "L"}${x(index)},${y(value)}`).filter(Boolean).join(" ");
  const averagePath = curve(lineAverage || []), peakPath = curve(peakValues || []);
  const ticks = labels[0]?.includes(":") && width >= 500 ? [0,3,6,9,12,15,18,21,23] : width < 400 ? [0, Math.floor((values.length - 1) / 2), values.length - 1] : [0, Math.floor((values.length - 1) / 3), Math.floor((values.length - 1) * 2 / 3), values.length - 1];
  const gradientId = useId();
  const tooltipId = `${gradientId}-tooltip`;
  const hovering = hover !== null && hover < values.length ? hover : null;
  const formatValue = (value: number) => amount ? money(value) : `${number.format(value)} ${quantityLabel}`;
  const sourceDate = hovering !== null ? peakDates?.[hovering] : null;
  const sourceCalendarDate = sourceDate && operatingHours && hovering !== null && labels[hovering]?.includes(":") && Number(labels[hovering].slice(0, 2)) < 6 ? addDays(sourceDate, 1) : sourceDate;
  return <div ref={holder} className={`${styles.chart} ${fill ? styles.chartFill : ""}`}>
    {hovering !== null && <ChartTooltip id={tooltipId} anchor={holder} point={{ x: x(hovering) / width, y: y(Math.max(futureAfter === undefined || hovering <= futureAfter ? positive[hovering] : 0, lineAverage?.[hovering] ?? 0, peakValues?.[hovering] ?? 0)) / height }}>
      <b>{tooltipLabels?.[hovering] || labels[hovering]}{labels[hovering]?.includes(":") ? `–${labels[hovering].slice(0, 2)}:59` : ""}</b>
      <div className={styles.tooltipRow}><span>{!stacked && <i style={{ background: color }} />}{seriesLabel}</span><strong>{futureAfter !== undefined && hovering > futureAfter ? "Not yet occurred" : missing?.[hovering] ? "Unavailable" : formatValue(values[hovering])}</strong></div>
      {stacked && layers.map((series) => <div key={series.label} className={styles.tooltipRow}><span><i style={{ background: series.color }} />{series.label}</span><strong>{series.values[hovering] === null ? "Unavailable" : formatValue(series.values[hovering]!)}</strong></div>)}
      {partialIndex === hovering && <small>Partial interval</small>}
      {lineAverage?.[hovering] != null && <div className={styles.tooltipRow}><span><i style={{ background: "#4b92df" }} />{averageLabel === "Previous 7 days avg." ? "7-day avg." : averageLabel}</span><strong>{formatValue(lineAverage[hovering]!)}</strong></div>}
      {peakValues?.[hovering] != null && <><div className={styles.tooltipRow}><span><i style={{ background: "#dba520" }} />Peak</span><strong>{formatValue(peakValues[hovering]!)}</strong></div>{sourceCalendarDate && <small>Peak recorded: {dateLabel(sourceCalendarDate, { day: "numeric", month: "short", year: "numeric" })}</small>}</>}
    </ChartTooltip>}
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" tabIndex={0} aria-describedby={hovering !== null ? tooltipId : undefined} aria-label={`${stacked ? "Online revenue after platform fees" : amount ? "Net sales" : quantityLabel} by ${labels[0]?.includes(":") ? "hour" : "day"}. Hover or use arrow keys for details${partialIndex !== undefined ? "; current interval is partial" : ""}`}
      onPointerMove={(event) => { const rect = event.currentTarget.getBoundingClientRect(); const point = (event.clientX - rect.left) * width / rect.width; setHover(point >= left && point <= width - right ? Math.min(values.length - 1, Math.floor((point - left) / pw * values.length)) : null); }}
      onPointerLeave={(event) => { if (event.pointerType !== "touch") setHover(null); }} onFocus={() => setHover(0)} onBlur={() => setHover(null)}
      onKeyDown={(event) => { if (event.key === "Escape") setHover(null); else if (event.key === "ArrowRight" || event.key === "ArrowLeft") { event.preventDefault(); setHover((previous) => Math.max(0, Math.min(values.length - 1, (previous ?? 0) + (event.key === "ArrowRight" ? 1 : -1)))); } }}>
      <defs>{layers.map((series, index) => <linearGradient key={series.label} id={`${gradientId}-${index}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={series.color} stopOpacity=".20" /><stop offset="100%" stopColor={series.color} stopOpacity=".015" /></linearGradient>)}</defs>
      {(min < 0 ? [min, 0, ceiling] : [0, ceiling / 2, ceiling]).map((tick) => <g key={tick}><line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className={styles.chartGrid} /><text x={left - 8} y={y(tick) + 4} textAnchor="end">{amount ? shortMoney(tick) : number.format(tick)}</text></g>)}
      {futureAfter !== undefined && futureAfter < values.length - 1 && <rect x={x(futureAfter + 1) - pw / values.length / 2} y={top} width={(values.length - futureAfter - 1) * pw / values.length} height={ph} fill="#ede6df" opacity=".5" />}
      {values.length > 0 && <>{layers.map((series, index) => {
        const runs: number[][] = [];
        for (let slot = 0; slot <= last; slot++) {
          if (!series.points[slot]) continue;
          if (slot === 0 || !series.points[slot - 1]) runs.push([]);
          runs.at(-1)?.push(slot);
        }
        return <g key={series.label}>{runs.map((run) => {
          const first = run[0];
          if (run.length === 1) {
            const point = series.points[first]!;
            const edge = y(point.to);
            if (!stacked) return <circle key={first} cx={x(first)} cy={edge} r="3" fill={series.color} />;
            const base = y(point.from);
            const half = slotWidth * .34;
            return <g key={first}>
              <rect x={x(first) - half} y={Math.min(base, edge)} width={half * 2} height={Math.abs(base - edge)} fill={`url(#${gradientId}-${index})`} />
              <line x1={x(first) - half} x2={x(first) + half} y1={edge} y2={edge} className={styles.salesLine} style={{ stroke: series.color }} />
            </g>;
          }
          const path = run.map((slot, position) => `${position ? "L" : "M"}${x(slot)},${y(series.points[slot]!.to)}`).join(" ");
          const base = [...run].reverse().map((slot) => `L${x(slot)},${y(series.points[slot]!.from)}`).join(" ");
          return <g key={first}><path d={`${path} ${base} Z`} fill={`url(#${gradientId}-${index})`} /><path d={path} className={styles.salesLine} style={{ stroke: series.color }} /></g>;
        })}</g>;
      })}
        {peakPath && <path d={peakPath} className={styles.peakLine} />}
        {averagePath && <path d={averagePath} className={styles.averageLine} />}
        {partialIndex !== undefined && partialIndex <= last && <><line x1={x(partialIndex)} x2={x(partialIndex)} y1={top} y2={y(0)} className={styles.partialLine} /><circle cx={x(partialIndex)} cy={y(values[partialIndex])} r="3.5" fill="#b64b20" /></>}
      </>}
      {hovering !== null && <g pointerEvents="none"><line x1={x(hovering)} x2={x(hovering)} y1={top} y2={y(min)} className={styles.hoverLine} />{(futureAfter === undefined || hovering <= futureAfter) && layers.map((series) => series.points[hovering] && <circle key={series.label} cx={x(hovering)} cy={y(series.points[hovering]!.to)} r="4" fill={series.color} stroke="white" strokeWidth="1.5" />)}{lineAverage?.[hovering] != null && <circle cx={x(hovering)} cy={y(lineAverage[hovering]!)} r="3.5" fill="#4b92df" stroke="white" strokeWidth="1.5" />}{peakValues?.[hovering] != null && <circle cx={x(hovering)} cy={y(peakValues[hovering]!)} r="3.5" fill="#dba520" stroke="white" strokeWidth="1.5" />}</g>}
      {[...new Set(ticks)].filter((index) => index >= 0).map((index) => <text key={index} x={x(index)} y={height - 6} textAnchor={index === 0 ? "start" : index === values.length - 1 ? "end" : "middle"}>{labels[index]}</text>)}
      {values.map((_, index) => <rect key={index} x={x(index) - pw / values.length / 2} y={top} width={pw / values.length} height={ph} fill="transparent" pointerEvents="all" onClick={() => setHover(index)} />)}
    </svg>
  </div>;
}

export function ProductMix({ products }: { products: ProductSales[] }) {
  const [active, setActive] = useState<number | null>(null);
  const tooltipId = useId();
  const pie = useRef<SVGSVGElement>(null);
  const palette = ["#bf3e1c", "#e8ae28", "#174f3c", "#edb498", "#d9dcdf"];
  const positive = products.filter((product) => product.revenue > 0);
  const total = sum(positive.map((product) => product.revenue));
  const top = positive.slice(0, 4).map((product) => ({ name: product.name, revenue: product.revenue, units: product.units }));
  const other = total - sum(top.map((product) => product.revenue));
  const slices = other > 0 ? [...top, { name: "Other products", revenue: other, units: sum(positive.slice(4).map((product) => product.units)) }] : top;
  let offset = 0;
  const segments = slices.map((slice) => {
    const start = offset; offset += slice.revenue / total * Math.PI * 2;
    const point = (angle: number) => `${50 + 48 * Math.sin(angle)},${50 - 48 * Math.cos(angle)}`;
    const path = offset - start >= Math.PI * 2 - 1e-9 ? "M50 2 A48 48 0 1 1 50 98 A48 48 0 1 1 50 2 Z"
      : `M50 50 L${point(start)} A48 48 0 ${offset - start > Math.PI ? 1 : 0} 1 ${point(offset)} Z`;
    return { ...slice, path, middle: (start + offset) / 2 };
  });
  const selected = active !== null ? segments[active] : null;
  const description = (index: number) => `${slices[index].name}: ${money(slices[index].revenue)}, ${number.format(slices[index].revenue / total * 100)}% of sales, ${number.format(slices[index].units)} units`;
  return <section className={`${styles.panel} ${styles.mix}`} aria-labelledby="mix-title"><div><h2 id="mix-title">Product sales mix</h2><p className={styles.caption}>{products.some((product) => product.revenue < 0) ? "Share of positive item sales" : "Top 4 products + other · net sales"}</p></div>
    {total > 0 ? <><div className={styles.pieContainer} onPointerLeave={(event) => { if (event.pointerType !== "touch") setActive(null); }}>
      <svg ref={pie} className={styles.pie} viewBox="0 0 100 100" role="group" aria-label="Product sales mix. Hover, tap or focus a slice for details.">
        {segments.map((slice, index) => <path key={`${index}-${slice.name}`} d={slice.path} fill={palette[index]} stroke={active === index ? "#30363b" : "white"} strokeWidth={active === index ? 1 : .4} role="button" tabIndex={0} aria-label={description(index)} aria-describedby={active === index ? tooltipId : undefined}
          onPointerEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)} onClick={() => setActive(index)} onKeyDown={(event) => { if (event.key === "Escape") setActive(null); else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setActive(index); } }} />)}
      </svg>
      {selected && <ChartTooltip id={tooltipId} anchor={pie} outside point={{ x: .5 + .48 * Math.sin(selected.middle), y: .5 - .48 * Math.cos(selected.middle) }}><b>{selected.name}</b><div className={styles.tooltipRow}><span>Net sales</span><strong>{money(selected.revenue)}</strong></div><small>{number.format(selected.revenue / total * 100)}% of sales / {number.format(selected.units)} units sold</small>{active === 4 && <small>{positive.length - 4} other products combined</small>}</ChartTooltip>}
    </div>
      <div className={styles.mixLegend}>{slices.map((slice, index) => <button type="button" className={styles.mixRow} key={`${index}-${slice.name}`} aria-label={description(index)} aria-describedby={active === index ? tooltipId : undefined} onPointerEnter={() => setActive(index)} onPointerLeave={(event) => { if (event.pointerType !== "touch") setActive(null); }} onFocus={() => setActive(index)} onBlur={() => setActive(null)} onClick={() => setActive(index)} onKeyDown={(event) => { if (event.key === "Escape") setActive(null); }}><i style={{ background: palette[index] }} aria-hidden="true" /><span>{slice.name}<small>{money(slice.revenue)}</small></span><b>{number.format(slice.revenue / total * 100)}%</b></button>)}</div>
    </> : <div className={styles.empty}>No product sales in this period.</div>}
  </section>;
}

export function ReceiptCard({ transaction, timeZone, isNew }: { transaction: TransactionReceipt; timeZone: string; isNew: boolean }) {
  const discount = receiptDiscount(transaction.subtotal, transaction.grandTotal, transaction.discountAmount);
  const percent = transaction.subtotal > 0 ? discount / transaction.subtotal * 100 : 0;
  return <article className={`receipt-card ${discount > 0 ? "receipt-discounted" : ""} ${isNew ? "is-new" : ""}`}><div className="receipt-pin" aria-hidden="true" />{isNew && <span className="new-receipt-label">New order</span>}
    <div className="receipt-heading"><div><span>{transaction.receiptNumber === null ? "Imported receipt" : "Receipt"}</span><strong>{transaction.receiptNumber === null ? transaction.transactionCode : `#${transaction.receiptNumber}`}</strong></div><time dateTime={transaction.occurredAt}>{new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(transaction.occurredAt))}</time></div>
    {discount > 0 && <span className="discount-badge">{percent >= 99.995 ? "100% discount" : "Discount applied"}</span>}
    <div className="receipt-rule" /><ul className="receipt-items">{transaction.items.map((item) => <li key={item.lineNumber}><span><b>{number.format(item.quantity)}×</b> {item.itemName}</span><strong>{money(item.grossSales)}</strong></li>)}</ul>
    <div className="receipt-rule" />{discount > 0 && <div className="receipt-breakdown"><div><span>Subtotal</span><strong>{money(transaction.subtotal)}</strong></div><div className="receipt-discount"><span>Discount ({number.format(percent)}%)<small>{transaction.discountName || "POS discount / reduction"}</small></span><strong>−{money(discount)}</strong></div>{transaction.taxAmount != null && transaction.taxAmount !== 0 && <div><span>Tax</span><strong>{money(transaction.taxAmount)}</strong></div>}</div>}<div className="receipt-total"><span>Total</span><strong>{money(transaction.grandTotal)}</strong></div><p className="receipt-payment">{transaction.paymentType}</p>
  </article>;
}
