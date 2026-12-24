"use client";
import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DetailHeading } from "./detail-heading";
import { ReceivingItemPicker } from "@/components/receiving-item-picker";
import { EMPLOYEE_NAMES } from "@/lib/operations/employees";
import { newSubmissionId as newReceivingId } from "@/lib/operations/submission-id";
import { MAX_RECEIVING_NOTE_LENGTH, MAX_RECEIVING_PHOTO_BYTES, RECEIVING_PHOTOS, parseReceiving, parseReceivingRupiah, receivingUnits, type Receiving, type ReceivingItem, type ReceivingPhoto, type ReceivingResult } from "@/lib/receiving/model";
import type { Store } from "@/lib/stores";
import table from "./items.module.css";
import common from "./stock-opname.module.css";
import styles from "./receiving.module.css";

type DraftLine = { key: number; itemId: string; quantity: string; uom: string; lineTotal: string };
const blankLine = (key: number): DraftLine => ({ key, itemId: "", quantity: "", uom: "", lineTotal: "" });
const photoKinds = Object.keys(RECEIVING_PHOTOS) as ReceivingPhoto[];
const displayMoney = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const rupiah = (value: number) => `Rp ${displayMoney.format(value)}`;
function previewRupiah(value: string): number | null {
  try { return parseReceivingRupiah(value, "Harga"); } catch { return null; }
}

function PhotoTile({ kind, file, onSelect }: { kind: ReceivingPhoto; file?: File; onSelect(file: File): void }) {
  const [url, setUrl] = useState<string>();
  const label = RECEIVING_PHOTOS[kind];
  useEffect(() => {
    if (!file) { setUrl(undefined); return; }
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  return <label className={styles.photoTile}>
    <input type="file" accept="image/*" aria-label={`Pilih foto ${label.toLowerCase()}`}
      onChange={(event) => {
        const selected = event.target.files?.[0];
        if (selected) onSelect(selected);
        event.target.value = "";
      }} />
      {url ? <Image className={styles.thumbnail} src={url} alt="" width={64} height={40} unoptimized /> :
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9" r="1.4" /><path d="m4 17 4-4 3 3 4-5 5 5" />
        </svg>}
      <strong>{label}</strong>
      <span aria-live="polite">{file ? "Ganti foto" : "Pilih foto"}</span>
  </label>;
}

async function preparePhoto(file: File, label: string) {
  try {
    const source = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) throw new Error();
      for (const maxSide of [1600, 1280, 960]) {
        const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.83));
        if (image && image.size <= MAX_RECEIVING_PHOTO_BYTES) return image;
      }
    } finally {
      source.close();
    }
  } catch {
    // Keep the submitted form available so staff can choose a replacement.
  }
  throw new Error(`Foto ${label.toLowerCase()} tidak dapat diproses. Pilih foto JPG atau PNG lain.`);
}
async function responseError(response: Response, employeeMode = false) {
  if (response.status === 401 && !employeeMode) window.location.assign("/login?next=/receiving/new");
  const data = await response.json().catch(() => ({}));
  return data.error || "Gagal menghubungi server. Coba lagi; isian tetap ada di formulir ini.";
}
export function ReceivingPage({ stores, items, initialReceivings, initialError, employeeMode = false, managerName }: {
  stores: Store[]; items: ReceivingItem[]; initialReceivings: Receiving[]; initialError: string | null; employeeMode?: boolean; managerName?: string;
}) {
  const [storeId, setStoreId] = useState(employeeMode ? "" : stores[0]?.id || "");
  const [employeeName, setEmployeeName] = useState("");
  const receivedBy = managerName ?? employeeName;
  const showHistory = !employeeMode && managerName === undefined;
  const [lines, setLines] = useState<DraftLine[]>([blankLine(0)]);
  const [note, setNote] = useState("");
  const [shipping, setShipping] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Partial<Record<ReceivingPhoto, File>>>({});
  const amounts = lines.map((line) => previewRupiah(line.lineTotal));
  const enteredTotal = amounts.includes(null) ? null : amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const nextKey = useRef(1);
  const [receivings, setReceivings] = useState(initialReceivings);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError); const [historyError, setHistoryError] = useState<string | null>(null);
  const [saved, setSaved] = useState<ReceivingResult | null>(null);
  const token = useRef<string | null>(null); const inFlight = useRef(false); const historyRequest = useRef(0);
  function update(key: number, patch: Partial<DraftLine>) { setLines((previous) => previous.map((row) => row.key === key ? { ...row, ...patch } : row)); }
  function timestamp(value: string) { return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: stores.find((store) => store.id === storeId)?.timeZone || "Asia/Makassar" }).format(new Date(value)); }
  async function refreshHistory(id: string) {
    const request = ++historyRequest.current; setLoading(true); setHistoryError(null);
    try {
      const response = await fetch(`/api/receiving?store=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response));
      const data = await response.json();
      if (request === historyRequest.current) setReceivings(data.receivings);
    } catch (error) { if (request === historyRequest.current) setHistoryError(error instanceof Error ? error.message : "Riwayat gagal dimuat"); }
    finally { if (request === historyRequest.current) setLoading(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (inFlight.current || saved) return; setError(null);
    try {
      token.current ??= newReceivingId();
      const input = parseReceiving({ id: token.current, storeId, receivedBy, lines: lines.map((line) => ({ itemId: line.itemId,
        uom: line.uom, quantity: line.quantity.trim() ? Number(line.quantity) : null, itemUpdatedAt: items.find((item) => item.id === line.itemId)?.updatedAt })) }, managerName);
      if (shipping !== null) parseReceivingRupiah(shipping, "Ongkir");
      lines.forEach((line, index) => parseReceivingRupiah(line.lineTotal, `Total harga baris ${index + 1}`));
      inFlight.current = true; setBusy(true);
      const payload = new FormData();
      payload.set("receiving", JSON.stringify({
        ...input, note, shipping,
        lines: input.lines.map((line, index) => ({ ...line, lineTotal: lines[index].lineTotal })),
      }));
      for (const kind of photoKinds) {
        const photo = photos[kind];
        const label = RECEIVING_PHOTOS[kind];
        if (!photo) throw new Error(`Tambahkan foto ${label.toLowerCase()}.`);
        payload.set(kind, await preparePhoto(photo, label), `${kind}.jpg`);
      }
      const response = await fetch(employeeMode ? "/api/staff/receiving" : "/api/receiving", { method: "POST", body: payload });
      if (!response.ok) throw new Error(await responseError(response, employeeMode));
      setSaved(await response.json());
      // A history refresh failure must not turn a successful save into a failed receipt.
      if (showHistory) await refreshHistory(storeId);
    } catch (error) { setError(error instanceof Error ? error.message : "Receiving gagal disimpan"); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function reset() {
    if (employeeMode) setStoreId("");
    setEmployeeName(""); setLines([blankLine(nextKey.current++)]); setNote(""); setShipping(null); setPhotos({});
    token.current = null; setSaved(null); setError(null);
  }
  const parent = { label: "Receiving", destination: { href: `/receiving?store=${encodeURIComponent(storeId)}` } };
  return <div className={`${common.backdrop} ${employeeMode ? "" : common.management}`}><main className={`shell ${common.shell} ${styles.page} ${employeeMode || managerName !== undefined ? common.employee : ""}`}>
    {managerName !== undefined
      ? <DetailHeading section="Inventory" parents={[parent]} back={parent} disabled={busy} className={table.detailTitleCard}><h1>New Receiving</h1></DetailHeading>
      : <header className={`subpage-header ${common.header} ${styles.header}`}><h1>Receiving</h1></header>}
    {!stores.length && <p className="error" role="alert">Toko belum tersedia. Hubungi pengelola toko atau muat ulang halaman.</p>}
    {!items.length && <p className="notice">Barang belum tersedia. Hubungi pengelola toko, lalu muat ulang halaman ini.</p>}
    <form onSubmit={(event) => void submit(event)} aria-label="Form receiving">
      <fieldset className={`${common.fieldset} ${styles.form}`} disabled={busy || Boolean(saved) || !stores.length || !items.length}>
        <div className={styles.meta}>
          <label className={styles.metaField}>{!storeId && <span aria-hidden="true">Pilih Cabang</span>}
          <select className={storeId ? undefined : styles.unselected} aria-label="Pilih Cabang" required value={storeId} onChange={(event) => {
            const id = event.target.value;
            setStoreId(id);
            if (employeeMode) return;
            const url = new URL(window.location.href);
            url.searchParams.set("store", id);
            window.history.replaceState(null, "", url);
            if (showHistory) { setReceivings([]); void refreshHistory(id); }
          }}><option value="" disabled>Pilih Cabang</option>{stores.map((store) => <option value={store.id} key={store.id}>{store.name}</option>)}</select></label>
          <label className={styles.metaField}>{!receivedBy && <span aria-hidden="true">Siapa yang menerima?</span>}
            {managerName !== undefined ? <input aria-label="Siapa yang menerima?" value={managerName} readOnly /> :
              <select className={receivedBy ? undefined : styles.unselected} aria-label="Siapa yang menerima?" required value={receivedBy} onChange={(event) => setEmployeeName(event.target.value)}><option value="" disabled>Siapa yang menerima?</option>{EMPLOYEE_NAMES.map((name) => <option key={name} value={name}>{name}</option>)}</select>}
          </label>
        </div>
        <section className={styles.panel} aria-labelledby="receiving-photo-heading">
          <div className={styles.panelHeading}><h2 id="receiving-photo-heading">Foto penerimaan</h2></div>
          <div className={styles.photos}>{photoKinds.map((kind) =>
            <PhotoTile key={kind} kind={kind} file={photos[kind]} onSelect={(file) => setPhotos((previous) => ({ ...previous, [kind]: file }))} />
          )}</div>
        </section>
        <section className={styles.panel} aria-labelledby="receiving-items-heading">
          <div className={styles.panelHeading}><h2 id="receiving-items-heading">Barang diterima</h2></div>
          <div className={styles.rows}>
            <div className={styles.columns} aria-hidden="true"><span>Barang</span><span>Jumlah</span><span>Satuan</span><span>Total harga (Rp)</span><span /></div>
            {lines.map((line, index) => {
            const item = items.find((item) => item.id === line.itemId);
            return <div className={styles.row} key={line.key}>
              <div className={styles.item}><ReceivingItemPicker label={`Barang ${index + 1}`} value={line.itemId} items={items} onChange={(itemId) => update(line.key, { itemId, uom: items.find((entry) => entry.id === itemId)?.purchaseUnitName || "" })} /></div>
              <label className={styles.quantity}>{line.quantity && <span aria-hidden="true">Jumlah</span>}
                <input aria-label={`Jumlah barang ${index + 1}`} type="number" inputMode="decimal" required min="0.000000001" max="1000000000000" step="any" placeholder="Jumlah" value={line.quantity} onChange={(event) => update(line.key, { quantity: event.target.value })} />
              </label>
              <label className={styles.unit}>{line.uom && <span aria-hidden="true">Satuan</span>}
                <select aria-label={`Satuan barang ${index + 1}`} required disabled={!item} value={line.uom} onChange={(event) => update(line.key, { uom: event.target.value })}>
                  <option value="" disabled>Satuan</option>{item && receivingUnits(item).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                </select>
              </label>
              <label className={styles.price}>{line.lineTotal && <span aria-hidden="true">Total harga (Rp)</span>}
                <input aria-label={`Total harga barang ${index + 1} dalam rupiah`} inputMode="numeric" required maxLength={23} placeholder="Total harga (Rp)" value={line.lineTotal} onChange={(event) => update(line.key, { lineTotal: event.target.value })} />
              </label>
              <button className={styles.remove} type="button" disabled={lines.length === 1} aria-label={`Hapus barang ${index + 1}`} onClick={() => setLines((previous) => previous.filter((row) => row.key !== line.key))}>×</button>
            </div>;
          })}</div>
          <button className={styles.add} type="button" disabled={lines.length >= 100} onClick={() => { const key = nextKey.current++; setLines((previous) => [...previous, blankLine(key)]); }}>+ Tambahkan barang</button>
          <div className={styles.totals}>
            <span>Total barang</span><strong>{enteredTotal === null ? "—" : rupiah(enteredTotal)}</strong>
          </div>
        </section>
        <section className={styles.panel} aria-labelledby="receiving-shipping-heading">
          <div className={styles.panelHeading}>
            <h2 id="receiving-shipping-heading" className={styles.shippingTitle}>
              <label className={styles.chargeToggle}>
                <input type="checkbox" checked={shipping !== null} onChange={(event) => setShipping(event.target.checked ? "" : null)} />
                Ongkir
              </label>
            </h2>
          </div>
          {shipping !== null && <div className={styles.chargeField}>
            <span aria-hidden="true">Rp</span>
            <input className={styles.chargeAmount} aria-label="Ongkir (Rp)" inputMode="numeric" required maxLength={23}
              value={shipping} onChange={(event) => setShipping(event.target.value)} />
          </div>}
        </section>
        <section className={styles.panel} aria-labelledby="receiving-note-heading">
          <div className={styles.panelHeading}><h2 id="receiving-note-heading">Catatan</h2></div>
          <textarea className={styles.notes} aria-labelledby="receiving-note-heading" maxLength={MAX_RECEIVING_NOTE_LENGTH} rows={2} placeholder="Tulis catatan (opsional)" value={note} onChange={(event) => setNote(event.target.value)} />
        </section>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      {saved ? <div className={common.receipt} role="status"><div><strong>Receiving tersimpan{saved.reference ? ` · ${saved.reference}` : "."}</strong><p>{receivedBy} · {lines.length} barang · {stores.find((store) => store.id === storeId)?.name}</p></div><button type="button" onClick={reset}>Catat penerimaan baru</button></div> : <div className={common.actions}><button type="submit" disabled={busy || !stores.length || !items.length}>{busy ? "Menyimpan…" : "Selesai"}</button></div>}
    </form>
    {showHistory && <details className={common.history}><summary>Riwayat penerimaan <span>10 terakhir · toko terpilih</span></summary><div className={common.historyBody}>
      <button className={common.refresh} type="button" disabled={busy || loading || !storeId} onClick={() => void refreshHistory(storeId)}>{loading ? "Memuat…" : "Muat ulang riwayat"}</button>
      {historyError && <p className="error" role="alert">{historyError}</p>}
      {!receivings.length && !loading && !historyError && <p className={common.empty}>Belum ada penerimaan tersimpan.</p>}
      {receivings.map((receiving) => <details className={common.submission} key={receiving.id}><summary><strong>{receiving.reference}</strong> · {timestamp(receiving.receivedAt)} · {receiving.receivedBy}<small>{receiving.lines.length} barang</small></summary>
        {receiving.supplier && <p>Pemasok {receiving.supplier}</p>}
        {receiving.shipping !== undefined && receiving.shipping > 0 && <p>Ongkir {rupiah(receiving.shipping)}</p>}
        {receiving.tax !== undefined && <p>Pajak {rupiah(receiving.tax)}</p>}
        {receiving.note && <p className={styles.savedNote}><strong>Catatan</strong><br />{receiving.note}</p>}
        {Boolean(receiving.photos?.length) && <div className={styles.photoLinks}>{receiving.photos?.map((kind) =>
          <a key={kind} href={`/api/receiving?id=${receiving.id}&photo=${kind}`} target="_blank" rel="noreferrer">Foto {RECEIVING_PHOTOS[kind].toLowerCase()}</a>)}</div>}
        <div className={styles.savedRows}>{receiving.lines.map((line) => <div className={styles.savedRow} key={line.itemId}>
          <span>{line.name}</span>
          <span>{new Intl.NumberFormat("id-ID", { maximumFractionDigits: 9 }).format(line.quantity)} {line.uom}</span>
          {line.total !== undefined && <span><strong>{rupiah(line.total)}</strong><small>{rupiah(line.mainUnitCost ?? 0)} / {line.mainUnit}</small></span>}
        </div>)}</div>
      </details>)}
    </div></details>}
  </main></div>;
}
