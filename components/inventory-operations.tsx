"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CatalogueToolbar } from "./catalogue-toolbar";
import { DetailHeading } from "./detail-heading";
import { Icon } from "./dashboard-charts";
import { RECEIVING_PHOTOS } from "@/lib/receiving/model";
import { sendAdjustment } from "@/lib/operations/adjustment-client";
import { adjustmentReference, MAX_ADJUSTMENT_NOTE, type AdjustmentResult } from "@/lib/operations/adjustment-model";
import { newSubmissionId } from "@/lib/operations/submission-id";
import { OPERATION_PAGE_SIZE, operationDisplayReference, operationKinds, operationStatuses, type InventoryEntryKind, type Operation, type OperationBranch, type OperationDetail, type OperationKind, type OperationLine, type OperationPage } from "@/lib/operations/inventory-model";
import table from "./items.module.css";
import styles from "./inventory-operations.module.css";
import { AdjustmentReasonBadge } from "./adjustment-reason";

const sortOptions = [["newest", "Date: Newest first"], ["oldest", "Date: Oldest first"]] as const;
const amount = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 9 });
const signedAmount = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 9, signDisplay: "exceptZero" });
const emptyPage: OperationPage = { rows: [], total: 0, page: 1 };
const sourceLineTitles: Record<OperationKind, string> = {
  sale: "Kasirpintar ticket", receiving: "Goods received", stock_opname: "Physical count", adjustment: "Adjusted quantities",
};
const entryColumns: Record<InventoryEntryKind, readonly string[]> = {
  adjustment: ["Adjustment Reference", "Reason", "Branch", "Scheduled", "Status"],
  receiving: ["Receiving Reference", "Branch", "Received", "Received By", "Supplier"],
  stock_opname: ["Stock Opname Reference", "Form", "Branch", "Counted", "Counted By"],
};
const entrySearchLabels: Record<InventoryEntryKind, string> = {
  adjustment: "Search adjustments", receiving: "Search receiving entries", stock_opname: "Search stock opnames",
};

function operationTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value));
}

function operationCode(operation: Operation) {
  if (operation.kind !== "sale") return operation.reference;
  return operation.sourceId.startsWith("S-") ? operation.sourceId : `S-${operation.sourceId}`;
}

function OperationLabel({ operation, displayReference = false }: { operation: Operation; displayReference?: boolean }) {
  const code = displayReference ? operationDisplayReference(operation) : operationCode(operation);
  return <span className={styles.operationLabel}>
    <span aria-hidden="true" className={styles.typeDot} data-kind={operation.kind} />
    <span className={styles.operationCode}>{code}</span>
  </span>;
}

function operationSource(operation: Operation) {
  return operation.kind === "sale" ? `Kasirpintar · ${operation.sourceId}` : operation.sourceReference;
}

async function load<T>(endpoint: string, params: URLSearchParams, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${endpoint}?${params}`, { cache: "no-store", signal });
  if (response.status === 401) window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? "Could not load inventory entries.");
  }
  return response.json();
}

function InventoryEntriesTable({ kind, rows, loading, error, open }: {
  kind: InventoryEntryKind; rows: Operation[]; loading: boolean; error: string | null; open(row: Operation): void;
}) {
  return <div className={table.listWrap}><table className={`${table.table} ${styles.list} ${styles.entryList}`}>
    <thead><tr>{entryColumns[kind].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>
      {rows.map((row) => {
        const date = <time dateTime={row.effectiveAt}>{operationTime(row.effectiveAt, row.timeZone)}</time>;
        const reference = row.reference;
        return <tr key={row.sourceId} onClick={() => { if (!loading) open(row); }}>
          <td><button className={table.itemName} type="button" disabled={loading} aria-label={`Open ${reference}`}
            onClick={(event) => { event.stopPropagation(); open(row); }}>{reference}</button></td>
          {kind === "adjustment" && <>
            <td>{row.entryReason && <AdjustmentReasonBadge reason={row.entryReason} reversalDirection={row.entryDirection} />}</td>
            <td>{row.storeName}</td><td>{date}</td><td><span className={styles.status} data-status={row.status}>{operationStatuses[row.status]}</span></td>
          </>}
          {kind === "receiving" && <><td>{row.storeName}</td><td>{date}</td><td>{row.actor}</td><td>{row.sourceReference || "—"}</td></>}
          {kind === "stock_opname" && <><td>{row.sourceReference}</td><td>{row.storeName}</td><td>{date}</td><td>{row.actor}</td></>}
        </tr>;
      })}
      {!rows.length && <tr><td colSpan={5} className={table.empty}>{loading ? "Loading entries…" : error ? "Entries unavailable." : "No entries found."}</td></tr>}
    </tbody>
  </table></div>;
}

function OperationLines({ title, lines, signed = false }: { title: string; lines: OperationLine[]; signed?: boolean }) {
  return <section className={styles.detailSection}>
    <h2>{title}</h2>
    <div className={table.listWrap}><table className={`${table.table} ${styles.lines}`}>
      <thead><tr><th scope="col">Item / field</th><th scope="col">Quantity</th><th scope="col">Unit</th></tr></thead>
      <tbody>{lines.map((line) => <tr key={line.key}>
        <td><strong>{line.name}</strong>{line.context && <small className={table.id}>{line.context}</small>}</td>
        <td>{line.quantity === null ? "—" : (signed ? signedAmount : amount).format(line.quantity)}</td>
        <td>{line.unit || "—"}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}

function AdjustmentReversal({ original, onReversed }: { original: string; onReversed(): void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useRef<string | null>(null);
  const posting = useRef(false);

  async function reverse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (posting.current || !note.trim()) return;
    id.current ??= newSubmissionId();
    posting.current = true;
    setBusy(true);
    setError("");
    try {
      await sendAdjustment<AdjustmentResult>({ action: "reverse", id: id.current, original, note });
      onReversed();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reverse the adjustment.");
    } finally {
      posting.current = false;
      setBusy(false);
    }
  }

  return <details className={styles.reversal}>
    <summary>Reverse adjustment</summary>
    <form onSubmit={reverse}>
      <p>This posts a linked entry that offsets each stock change.</p>
      <label>Reason for reversal<textarea required rows={2} maxLength={MAX_ADJUSTMENT_NOTE} value={note} disabled={busy}
        onChange={(event) => setNote(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className={table.secondary} disabled={busy || !note.trim()}>{busy ? "Posting…" : "Post reversal"}</button>
    </form>
  </details>;
}

export function InventoryOperations({ branches, initialStore, branchError, title, path, fixedKind }: {
  branches: OperationBranch[]; initialStore: string; branchError: string | null;
  title: string; path: string; fixedKind?: InventoryEntryKind;
}) {
  const [store, setStore] = useState(initialStore);
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(emptyPage);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Operation | null>(null);
  const [detail, setDetail] = useState<OperationDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [postingSale, setPostingSale] = useState(false);
  const postedAt = detail?.adjustment?.postedAt ?? detail?.sale?.postedAt;
  const requestKind = fixedKind ?? kind;
  const endpoint = fixedKind ? "/api/inventory-entries" : "/api/operations";
  const pending = selected?.kind === "adjustment" && (detail?.operation.status ?? selected.status) === "pending";
  const hasPendingRows = result.rows.some((row) => row.kind === "adjustment" && row.status === "pending");
  const formHref = (destination: string) => initialStore ? `${destination}?store=${encodeURIComponent(initialStore)}` : destination;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ store, kind: requestKind, status, from, through, q: search, sort, page: String(page) });
    const timer = window.setTimeout(() => {
      load<OperationPage>(endpoint, params, controller.signal).then((next) => {
        if (!controller.signal.aborted) { setResult(next); setError(null); }
      }).catch((cause: Error) => {
        if (!controller.signal.aborted) { setResult(emptyPage); setError(cause.message); }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [endpoint, store, requestKind, status, from, through, search, sort, page, refresh]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ kind: selected.kind, store: selected.storeId, source: selected.sourceId });
    load<OperationDetail>("/api/operations", params, controller.signal).then((next) => {
      if (!controller.signal.aborted) { setDetail(next); setDetailError(null); }
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setDetailError(cause.message);
    });
    return () => controller.abort();
  }, [selected, detailRefresh]);

  useEffect(() => {
    if (!hasPendingRows && !pending) return;
    const timer = window.setInterval(() => {
      setRefresh((previous) => previous + 1);
      if (pending) setDetailRefresh((previous) => previous + 1);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [hasPendingRows, pending]);

  function changeFilter(change: () => void) {
    change();
    setPage(1);
    setError(null);
    setLoading(true);
    setRefresh((previous) => previous + 1);
  }

  function open(row: Operation) {
    setDetail(null);
    setDetailError(null);
    setSelected(row);
  }

  async function postSale(row: Operation) {
    setPostingSale(true);
    setDetailError(null);
    try {
      const params = new URLSearchParams({ kind: "sale", store: row.storeId, source: row.sourceId });
      const response = await fetch(`/api/operations?${params}`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not post sale deductions.");
      setDetail(data as OperationDetail);
      setRefresh((previous) => previous + 1);
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "Could not post sale deductions.");
    } finally {
      setPostingSale(false);
    }
  }

  if (selected) {
    const parent = { label: title, destination: { onBack: () => setSelected(null) } };
    return <main className={table.shell}>
    <article className={table.editor}>
      <DetailHeading section="Inventory" parents={[parent]} back={parent} disabled={postingSale} className={styles.detailHeading}>
        <h1 aria-label={`${operationKinds[selected.kind]} ${fixedKind ? selected.reference : operationCode(selected)}`}>
          {fixedKind ? selected.reference : <OperationLabel operation={selected} displayReference={selected.kind === "adjustment"} />}
          {!fixedKind && selected.kind !== "adjustment" && <> <span className={styles.detailReference}>{operationDisplayReference(selected)}</span></>}
        </h1>
      </DetailHeading>
      <dl className={styles.metadata}>
        <div><dt>Branch</dt><dd>{selected.storeName}{selected.locationCode && ` · ${selected.locationCode}`}</dd></div>
        <div><dt>{selected.kind === "adjustment" ? "Scheduled" : "Date"}</dt><dd>{operationTime(selected.effectiveAt, selected.timeZone)}</dd></div>
        {selected.recordedAt && selected.recordedAt !== selected.effectiveAt &&
          <div><dt>Recorded at</dt><dd>{operationTime(selected.recordedAt, selected.timeZone)}</dd></div>}
        <div><dt>{selected.kind === "adjustment" ? "Reason" : "Source"}</dt><dd>{detail?.adjustment ? <AdjustmentReasonBadge reason={detail.adjustment.reason}
          reversalDirection={detail.operation.entryDirection} /> : operationSource(selected)}</dd></div>
        <div><dt>Recorded by</dt><dd>{selected.actor}</dd></div>
        <div><dt>Status</dt><dd>{operationStatuses[detail?.operation.status ?? selected.status]}</dd></div>
        {postedAt && <div><dt>Posted at</dt><dd>{operationTime(postedAt, selected.timeZone)}</dd></div>}
      </dl>
      {detailError && <p className="error" role="alert">{detailError}</p>}
      {!detail && !detailError && <p role="status">Loading operation…</p>}
      {detail && <>
        {detail.operation.kind === "sale" && detail.operation.status !== "posted" &&
          <button type="button" className={table.secondary} disabled={postingSale} onClick={() => void postSale(selected)}>
            {postingSale ? "Posting…" : detail.operation.status === "pending" ? "Retry deductions" : "Post deductions"}
          </button>}
        {detail.issues.length > 0 && <ul className={styles.issues}>{detail.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
        {detail.receiving && <div className={styles.receiptDetails}>
          {detail.receiving.supplier && <p>Pemasok {detail.receiving.supplier}</p>}
          {detail.receiving.note && <p>Catatan {detail.receiving.note}</p>}
          {detail.receiving.shipping !== undefined && detail.receiving.shipping > 0 && <p>Ongkir Rp {amount.format(detail.receiving.shipping)}</p>}
          {detail.receiving.tax !== undefined && <p>Pajak Rp {amount.format(detail.receiving.tax)}</p>}
          {detail.receiving.photos.map((kind) => <a className={table.secondary} key={kind}
            href={`/api/receiving?${new URLSearchParams({ id: selected.sourceId, photo: kind })}`} target="_blank" rel="noreferrer">Foto {RECEIVING_PHOTOS[kind].toLowerCase()}</a>)}
        </div>}
        {detail.adjustment && <div className={styles.receiptDetails}>
          {detail.adjustment.note && <p><strong>Note</strong> {detail.adjustment.note}</p>}
          {detail.adjustment.reverses && <p><strong>Reverses</strong> {adjustmentReference(detail.adjustment.reverses.referenceNumber)}</p>}
          {detail.adjustment.reversedBy && <p role="status"><strong>Reversed by</strong> {adjustmentReference(detail.adjustment.reversedBy.referenceNumber)}</p>}
        </div>}
        {detail.lines.length > 0 && <OperationLines title={detail.adjustment?.reverses ? "Original quantities" : sourceLineTitles[detail.operation.kind]} lines={detail.lines} />}
        {detail.movements.length > 0 && <OperationLines title={detail.operation.kind === "sale" && !detail.sale?.postedAt
          ? "Raw-material deduction preview" : "Inventory movements"} lines={detail.movements} signed />}
        {!!detail.adjustment?.planned?.length && <OperationLines title="Scheduled stock changes" lines={detail.adjustment.planned} signed />}
        {fixedKind === "adjustment" && detail.operation.status === "posted" && detail.adjustment && !detail.adjustment.reverses && !detail.adjustment.reversedBy &&
          <AdjustmentReversal key={selected.sourceId} original={selected.sourceId} onReversed={() => {
            setDetail(null);
            setDetailRefresh((previous) => previous + 1);
            setRefresh((previous) => previous + 1);
          }} />}
      </>}
    </article>
  </main>;
  }

  const currentPage = result.page;
  const offset = (currentPage - 1) * OPERATION_PAGE_SIZE;
  return <main className={table.shell}>
    <CatalogueToolbar section="Inventory" title={title} wideActions={Boolean(fixedKind)}
      label={fixedKind ? entrySearchLabels[fixedKind] : "Search operations"}
      search={search} onSearch={(next) => changeFilter(() => setSearch(next))}
      sort={sort} defaultSort="newest" sortOptions={sortOptions} onSort={(next) => changeFilter(() => setSort(next))}
      pagination={{ page: currentPage, pageCount: Math.max(1, Math.ceil(result.total / OPERATION_PAGE_SIZE)),
        first: result.total ? offset + 1 : 0, last: offset + result.rows.length, total: result.total,
        onPage: (next) => { if (!loading) { setError(null); setLoading(true); setPage(next); } },
      }}
      filtered={Boolean(store || kind || status || from || through)}
      onClearFilters={() => changeFilter(() => { setStore(""); setKind(""); setStatus(""); setFrom(""); setThrough(""); })}
      filters={<>
        <label>Branch<select value={store} onChange={(event) => changeFilter(() => setStore(event.target.value))}>
          <option value="">All branches</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.locationCode ? `${branch.name} · ${branch.locationCode}` : branch.name}</option>)}
        </select></label>
        {!fixedKind && <label>Type<select value={kind} onChange={(event) => changeFilter(() => setKind(event.target.value))}>
          <option value="">All types</option>{Object.entries(operationKinds).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select></label>}
        {fixedKind === "adjustment" && <label>Status<select value={status} onChange={(event) => changeFilter(() => setStatus(event.target.value))}>
          <option value="">All statuses</option><option value="pending">Pending</option><option value="posted">Posted</option>
        </select></label>}
        <label>From<input type="date" value={from} onChange={(event) => changeFilter(() => setFrom(event.target.value))} /></label>
        <label>Through<input type="date" value={through} onChange={(event) => changeFilter(() => setThrough(event.target.value))} /></label>
      </>}
      actions={<>
        <button type="button" className={table.secondary} aria-label={fixedKind ? `Refresh ${title} entries` : "Refresh operations"} title="Refresh" disabled={loading}
          onClick={() => { setError(null); setLoading(true); setRefresh((previous) => previous + 1); }}><Icon name="refresh" /></button>
        {fixedKind === "adjustment" && <Link className={table.primary} href={formHref(`${path}/new`)}>Create Adjustment</Link>}
        {fixedKind === "receiving" && <Link className={table.primary} href={formHref(`${path}/new`)}>New Receiving</Link>}
        {fixedKind === "stock_opname" && <>
          <Link className={table.secondary} href={formHref(`${path}/forms`)}>Edit Forms</Link>
          <Link className={table.primary} href={formHref(`${path}/new`)}>New Stock Opname</Link>
        </>}
      </>}
    />
    {(error || branchError) && <p className="error" role="alert">{error ?? branchError}</p>}
    <section aria-label={fixedKind ? `${title} entries` : "Inventory operations"} aria-busy={loading}>
      {fixedKind ? <InventoryEntriesTable kind={fixedKind} rows={result.rows} loading={loading} error={error} open={open} /> :
      <div className={table.listWrap}><table className={`${table.table} ${styles.list}`}>
        <thead><tr><th scope="col">Operation</th><th scope="col">Reference</th><th scope="col">Branch</th><th scope="col">Date</th><th scope="col">Status</th></tr></thead>
        <tbody>
          {result.rows.map((row) => <tr key={`${row.storeId}/${row.kind}/${row.sourceId}`} onClick={() => { if (!loading) open(row); }}>
            <td><button type="button" className={table.itemName} disabled={loading} title={operationCode(row)}
              aria-label={`Open ${operationKinds[row.kind]} ${operationCode(row)}`}
              onClick={(event) => { event.stopPropagation(); open(row); }}><OperationLabel operation={row} /></button></td>
            <td className={styles.reference}>{operationDisplayReference(row)}</td>
            <td>{row.storeName}</td>
            <td><time dateTime={row.effectiveAt}>{operationTime(row.effectiveAt, row.timeZone)}</time></td>
            <td><span className={styles.status} data-status={row.status}>{operationStatuses[row.status]}</span></td>
          </tr>)}
          {!result.rows.length && <tr><td colSpan={5} className={table.empty}>{loading ? "Loading operations…" : error ? "Operations unavailable." : "No operations found."}</td></tr>}
        </tbody>
      </table></div>}
    </section>
  </main>;
}
