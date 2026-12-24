"use client";

import { useRef, useState } from "react";
import { onlinePlatforms, type OnlinePlatform, type PlatformPreview } from "@/lib/analytics/dashboard-extras";
import { SALES_REPORT_ACCEPT } from "@/lib/sales-report-formats";
import { dateLabel, Icon, money, number } from "./dashboard-charts";
import { KasirpintarImportForm } from "./kasirpintar-import";
import { Modal } from "./staffing/modal";
import styles from "./dashboard-upload.module.css";

const sources = [
  { id: "pos", title: "POS", detail: "Kasirpintar", icon: "receipt", color: "#655649" },
  { id: "grabfood", title: "GrabFood", detail: "Finance report", icon: "wallet", color: onlinePlatforms.grabfood.color },
  { id: "gofood", title: "GoFood", detail: "Transaction report", icon: "wallet", color: onlinePlatforms.gofood.color },
  { id: "shopeefood", title: "ShopeeFood", detail: "Format pending", icon: "wallet", color: "#a8581d" },
] as const;
type Source = typeof sources[number]["id"];

function dateSpan(dates: string[]) {
  return dates.length ? `${dateLabel(dates[0])}${dates.length > 1 ? ` – ${dateLabel(dates.at(-1)!)}` : ""}` : "—";
}

function PlatformImport({ platform, storeId, storeName, onSaved }: {
  platform: OnlinePlatform; storeId: string; storeName: string; onSaved: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const goFood = platform === "gofood";
  const label = onlinePlatforms[platform].label;
  const [preview, setPreview] = useState<PlatformPreview>();
  const [busy, setBusy] = useState<"preview" | "import">();
  const [error, setError] = useState("");
  const [hasFile, setHasFile] = useState(false);
  const saved = preview?.inserted !== undefined;
  async function upload(action: "preview" | "import") {
    if (!form.current || busy) return;
    const body = new FormData(form.current);
    const file = body.get("report");
    if (!(file instanceof File) || !file.size) return;
    body.set("store", storeId); body.set("platform", platform); body.set("action", action);
    setError(""); setBusy(action);
    try {
      const response = await fetch("/api/analytics/platform-sales", { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not read the report.");
      setPreview(result);
      if (action === "import") onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : "Could not process the report."); }
    finally { setBusy(undefined); }
  }
  return <form className={styles.form} ref={form} onSubmit={(event) => { event.preventDefault(); if (!saved) void upload(preview ? "import" : "preview"); }}
    onChange={(event) => {
      setPreview(undefined);
      setError("");
      if (event.target instanceof HTMLInputElement && event.target.name === "report") {
        const selected = !!event.target.files?.length;
        setHasFile(selected);
        if (selected) void upload("preview");
      }
    }}>
    <div className={styles.context}><strong>{storeName}</strong><span>{goFood ? "GoFood transaction report" : "Grab Merchant Finance Transactions"}</span></div>
    <fieldset disabled={busy !== undefined}>
      <label>{label} report (CSV, XLS, or XLSX)<input name="report" type="file" accept={SALES_REPORT_ACCEPT} required /></label>
      {goFood && <div className={styles.dates}>
        <span>Dates covered by the export (optional, branch time)</span>
        <label>From<input name="start" type="date" /></label>
        <label>Through<input name="end" type="date" /></label>
      </div>}
    </fieldset>
    {preview && <section aria-label="Import summary">
      <dl className={styles.summary}>
        <div><dt>{goFood ? "Merchant ID" : "Grab store"}</dt><dd>{preview.storeName}</dd></div>
        <div><dt>{preview.dates.length ? "Report dates" : "Dates with transactions"}</dt><dd>{dateSpan(preview.dates.length ? preview.dates : preview.observedDates)}</dd></div>
        <div><dt>Orders</dt><dd>{number.format(preview.orders)}</dd></div>
        <div><dt>Revenue after platform fees</dt><dd>{money(preview.sales)}</dd></div>
      </dl>
      {!preview.dates.length && <p className={styles.note}>The chart will show recorded sales. Full-day coverage is unverified.</p>}
      {preview.skipped > 0 && <p className={styles.note}>{number.format(preview.skipped)} rows skipped {goFood ? "because they repeat in the file." : "because they repeat in the file or fall outside transferred GrabFood payments."}</p>}
    </section>}
    {saved && <p role="status" className={styles.saved}>Saved to {storeName}. {preview.inserted} new transactions, {preview.updated ?? 0} updated, and {preview.rows - preview.inserted! - (preview.updated ?? 0)} already on file.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!saved && <div className={styles.actions}>
      <p className={styles.note} role="status">{busy === "preview" ? "Checking your report…" : preview ? "Ready to save to the dashboard." : !hasFile ? "Choose a report to continue." : ""}</p>
      {preview ? <button type="submit" disabled={busy !== undefined}>{busy === "import" ? "Saving…" : "Save import"}</button>
        : <button type="submit" disabled={!hasFile || busy !== undefined}>{busy === "preview" ? "Checking…" : "Check report"}</button>}
    </div>}
  </form>;
}

export function DashboardUpload({ storeId, storeName, onClose, onSaved }: {
  storeId: string; storeName: string; onClose: () => void; onSaved: () => void;
}) {
  const [source, setSource] = useState<Source>();

  return <Modal title="Upload sales reports" description="Choose where your report came from." className={styles.dialog} onClose={onClose} closeOnDismiss={false}>
    <div className={styles.tiles} role="group" aria-label="Report source">
      {sources.map((item) => <button type="button" key={item.id} className={styles.tile} aria-label={item.title}
        aria-pressed={item.id === source} disabled={item.id === "shopeefood"} onClick={() => setSource(item.id)}>
        <span className={styles.tileIcon} style={{ color: item.color }}><Icon name={item.icon} /></span>
        <strong>{item.title}</strong><small>{item.detail}</small>
      </button>)}
    </div>
    {source === "pos" && <div className={styles.pos}><KasirpintarImportForm onSaved={onSaved} /></div>}
    {(source === "grabfood" || source === "gofood") && <PlatformImport key={source} platform={source} storeId={storeId} storeName={storeName} onSaved={onSaved} />}
  </Modal>;
}
