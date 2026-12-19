"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { KasirpintarImportPreview } from "@/lib/pos/kasirpintar-import";
import styles from "./kasirpintar-import.module.css";

type Preview = KasirpintarImportPreview & { storeId: string };
type ImportResult = { insertedReceipts: number; insertedLines: number; existingReceipts: number };
const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const amount = new Intl.NumberFormat("id-ID");

export function KasirpintarImport() {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function upload(action: "preview" | "import") {
    if (!form.current || busy) return;
    setError("");
    setBusy(true);
    const body = new FormData(form.current);
    body.set("action", action);
    try {
      const response = await fetch("/api/transactions/kasirpintar-import", { method: "POST", body });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Upload failed.");
      setPreview(data);
      if (action === "import") setResult(data);
    } catch (error) { setError(error instanceof Error ? error.message : "Upload failed."); }
    finally { setBusy(false); }
  }

  const transactionsUrl = preview ? `/transactions?store=${encodeURIComponent(preview.storeId)}&date=${preview.latestBusinessDate}` : "/transactions";

  return <main className="shell transactions-shell">
    <header className="subpage-header">
      <div><h1>Import Kasirpintar</h1><p>Palu / Tanjung Satu</p></div>
      <Link href={transactionsUrl}>Transactions</Link>
    </header>
    <form ref={form} className={styles.panel} onSubmit={event => { event.preventDefault(); void upload("preview"); }}
      onChange={() => { setPreview(null); setResult(null); setError(""); }}>
      <fieldset className={styles.files} disabled={busy}>
        <label>Laporan Transaksi Penjualan<input name="transactions" type="file" accept=".xlsx" required /></label>
        <label>Laporan Penjualan Barang<input name="items" type="file" accept=".xlsx" required /></label>
      </fieldset>
      <p className={styles.note}>Use the original exports. The import includes receipts with matching detail in the Transaksi_Barang tab.</p>
      {preview && <section aria-label="Import summary">
        <h2>{preview.storeName}</h2>
        <p>{preview.firstAt} – {preview.lastAt} WITA</p>
        <dl className={styles.summary}>
          <div><dt>Receipts</dt><dd>{amount.format(preview.receipts)}</dd></div>
          <div><dt>Items sold</dt><dd>{amount.format(preview.units)}</dd></div>
          <div><dt>Net sales</dt><dd>{currency.format(preview.netSales)}</dd></div>
          <div><dt>Receipt total</dt><dd>{currency.format(preview.payable)}</dd></div>
        </dl>
        {preview.skippedOutsideDetail > 0 && <p className={styles.note}>{amount.format(preview.skippedOutsideDetail)} receipts fall outside the item report’s dates and will be skipped.</p>}
      </section>}
      {error && <p role="alert" className="error">{error}</p>}
      {result && <p role="status">{amount.format(result.insertedReceipts)} receipts imported. {amount.format(result.existingReceipts)} existing receipts kept.</p>}
      <div className={styles.actions}>
        <button type="submit" disabled={busy || Boolean(preview)}>{busy && !preview ? "Checking…" : "Preview files"}</button>
        {preview && !result && <button type="button" disabled={busy} onClick={() => void upload("import")}>{busy ? "Importing…" : "Confirm import"}</button>}
        {result && <Link href={transactionsUrl}>View transactions</Link>}
      </div>
    </form>
  </main>;
}
