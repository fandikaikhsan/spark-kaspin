"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { SALES_REPORT_ACCEPT } from "@/lib/sales-report-formats";
import type { KasirpintarImportPreview } from "@/lib/pos/kasirpintar-import";
import { DetailHeading } from "./detail-heading";
import table from "./items.module.css";
import styles from "./kasirpintar-import.module.css";

type Preview = KasirpintarImportPreview & { storeId: string };
type ImportResult = { insertedReceipts: number; insertedLines: number; existingReceipts: number; pendingDeductions: number };
const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const amount = new Intl.NumberFormat("id-ID");

export function KasirpintarImportForm({ onSaved }: { onSaved?: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"preview" | "import">();
  const [filesReady, setFilesReady] = useState(false);

  async function upload(action: "preview" | "import") {
    if (!form.current || busy) return;
    const body = new FormData(form.current);
    if (!["transactions", "items"].every((name) => {
      const file = body.get(name);
      return file instanceof File && file.size > 0;
    })) return;
    setError("");
    setBusy(action);
    body.set("action", action);
    try {
      const response = await fetch("/api/transactions/kasirpintar-import", { method: "POST", body });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Upload failed.");
      setPreview(data);
      if (action === "import") { setResult(data); onSaved?.(); }
    } catch (error) { setError(error instanceof Error ? error.message : "Upload failed."); }
    finally { setBusy(undefined); }
  }

  const transactionsUrl = preview ? `/transactions?store=${encodeURIComponent(preview.storeId)}&date=${preview.latestBusinessDate}` : "/transactions";

  return <form ref={form} className={styles.panel} onSubmit={event => { event.preventDefault(); if (!result) void upload(preview ? "import" : "preview"); }}
      onChange={(event) => {
        setPreview(null);
        setResult(null);
        setError("");
        const ready = event.currentTarget.checkValidity();
        setFilesReady(ready);
        if (ready) void upload("preview");
      }}>
      <fieldset className={styles.files} disabled={busy !== undefined}>
        <label>Laporan Transaksi Penjualan<input name="transactions" type="file" accept={SALES_REPORT_ACCEPT} required /></label>
        <label>Laporan Penjualan Barang<input name="items" type="file" accept={SALES_REPORT_ACCEPT} required /></label>
      </fieldset>
      <p className={styles.note}>Add both Kasirpintar reports as CSV, XLS, or XLSX. Use the transaction details worksheet for the item report. The preview shows the branch where the reports will be saved.</p>
      {preview && <section aria-label="Import summary">
        <h2>{preview.storeName}</h2>
        <p>{preview.firstAt} – {preview.lastAt} {preview.timeZoneLabel}</p>
        <dl className={styles.summary}>
          <div><dt>Receipts</dt><dd>{amount.format(preview.receipts)}</dd></div>
          <div><dt>Items sold</dt><dd>{amount.format(preview.units)}</dd></div>
          <div><dt>Net sales</dt><dd>{currency.format(preview.netSales)}</dd></div>
          <div><dt>Receipt total</dt><dd>{currency.format(preview.payable)}</dd></div>
        </dl>
        {preview.skippedOutsideDetail > 0 && <p className={styles.note}>{amount.format(preview.skippedOutsideDetail)} receipts fall outside the item report’s dates and will be skipped.</p>}
      </section>}
      {error && <p role="alert" className="error">{error}</p>}
      {result && <p role="status">Saved to {preview?.storeName}. {amount.format(result.insertedReceipts)} receipts imported. {amount.format(result.existingReceipts)} already on file.
        {result.pendingDeductions > 0 && ` ${amount.format(result.pendingDeductions)} receipts have pending deductions in Inventory Operations.`}</p>}
      <div className={styles.actions}>
        {!result && <p className={styles.note} role="status">{busy === "preview" ? "Checking your reports…" : preview ? "Ready to save to the dashboard." : !filesReady ? "Choose both reports to continue." : ""}</p>}
        {!result && (preview ? <button type="submit" className={styles.save} disabled={busy !== undefined}>{busy === "import" ? "Saving…" : "Save import"}</button>
          : <button type="submit" className={styles.save} disabled={!filesReady || busy !== undefined}>{busy === "preview" ? "Checking…" : "Check reports"}</button>)}
        {result && <Link href={transactionsUrl}>View transactions</Link>}
      </div>
    </form>;
}

export function KasirpintarImport() {
  const parent = { label: "Transactions", destination: { href: "/transactions" } };
  return <main className="shell transactions-shell">
    <DetailHeading section="Dashboard" parents={[parent]} back={parent} className={table.detailTitleCard}><h1>Import Kasirpintar</h1></DetailHeading>
    <KasirpintarImportForm />
  </main>;
}
