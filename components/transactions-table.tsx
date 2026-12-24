"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { businessClock, type DayBasis } from "@/lib/analytics/dashboard";
import { receiptDiscount } from "@/lib/analytics/pricing";
import type { LedgerTransaction, TransactionPage } from "@/lib/analytics/types";
import { transactionParams, transactionSources, type TransactionFilters } from "@/lib/transactions-model";
import { CatalogueToolbar } from "./catalogue-toolbar";
import { Icon, money, number } from "./dashboard-charts";
import table from "./items.module.css";
import styles from "./transactions-table.module.css";

const sortOptions = [["newest", "Date: Newest first"], ["oldest", "Date: Oldest first"]] as const;

function TransactionRow({ row, ordered }: { row: LedgerTransaction; ordered: Intl.DateTimeFormat }) {
  const online = row.source !== "pos";
  const reference = online ? row.orderId : row.receiptNumber === null ? row.transactionCode : "#" + row.receiptNumber;
  const total = online ? row.reportedSales : row.grandTotal;
  const discount = online ? 0 : receiptDiscount(row.subtotal, row.grandTotal, row.discountAmount);
  return <tr className={discount > 0 ? "transaction-discounted" : undefined}>
    <td><strong>{reference}</strong>
      {discount > 0 && row.source === "pos" && <span className="discount-badge">{row.subtotal > 0 && discount >= row.subtotal ? "100% discount" : "Discount applied"}</span>}
      {row.transactionCode !== reference && <small className={table.id}>{row.transactionCode}</small>}
    </td>
    <td><time dateTime={row.occurredAt}>{ordered.format(new Date(row.occurredAt))}</time></td>
    <td><span className={styles.source} data-source={row.source}>{transactionSources[row.source]}</span></td>
    <td>{online ? <span className={styles.muted}>No item details</span> : row.items.length
      ? <ul className={styles.items}>{row.items.map(item => <li key={item.lineNumber}>
          <span>{item.itemName}</span><span>× {number.format(item.quantity)}</span>
        </li>)}</ul> : "—"}</td>
    <td>{online ? "—" : row.paymentType || "—"}</td>
    <td className={styles.amount}><strong>{money(total)}</strong>
      {discount > 0 && row.source === "pos" && <small className={table.id}>Discount −{money(discount)}{row.discountName && " · " + row.discountName}</small>}
    </td>
    <td className={styles.amount}>{online && row.payout !== null ? money(row.payout) : "—"}</td>
  </tr>;
}

export function TransactionsTable({ initialData }: { initialData: TransactionPage }) {
  const router = useRouter();
  const { store, stores, filters, transactions, totalCount, totalPages } = initialData;
  const [query, setQuery] = useState(filters.search);
  const [loading, startTransition] = useTransition();
  const search = query.trim();

  useEffect(() => {
    if (search === filters.search) return;
    const timer = window.setTimeout(() => {
      const params = transactionParams(store.id, { ...filters, search, page: 1 });
      startTransition(() => router.replace("/transactions?" + params, { scroll: false }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filters, router, search, store.id]);

  function update(change: Partial<TransactionFilters>, storeId = store.id) {
    const params = transactionParams(storeId, { ...filters, search, page: 1, ...change });
    startTransition(() => router.replace("/transactions?" + params, { scroll: false }));
  }

  const first = totalCount > 0 ? (filters.page - 1) * filters.pageSize + 1 : 0;
  const last = first ? first + transactions.length - 1 : 0;
  const ordered = new Intl.DateTimeFormat("id-ID", { timeZone: store.timeZone, dateStyle: "medium", timeStyle: "short" });
  return <main className={table.shell}>
    <CatalogueToolbar section="Dashboard" title="Transactions" label="Search receipt or order ID" search={query} onSearch={setQuery}
      wideActions sort={filters.sort} defaultSort="newest" sortOptions={sortOptions}
      onSort={sort => update({ sort: sort === "oldest" ? "oldest" : "newest" })}
      pagination={{ page: filters.page, pageCount: totalPages, first, last, total: totalCount, onPage: page => update({ page }) }}
      filtered={filters.source !== "all" || filters.basis !== "operating" || filters.date !== store.businessDate}
      onClearFilters={() => update({ source: "all", basis: "operating", date: businessClock(store.timeZone).date })}
      filters={<>
        <label>Source<select value={filters.source} onChange={event => update({ source: event.target.value as TransactionFilters["source"] })}>
          <option value="all">All sources</option>
          {Object.entries(transactionSources).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Branch<select value={store.id} onChange={event => {
          const next = stores.find(branch => branch.id === event.target.value);
          if (next) update({ date: next.businessDate }, next.id);
        }}>
          {stores.map(branch => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
        </select></label>
        <label>Date<input type="date" value={filters.date} onChange={event => { if (event.target.value) update({ date: event.target.value }); }} /></label>
        <label>Day basis<select value={filters.basis} onChange={event => update({ basis: event.target.value as DayBasis })}>
          <option value="operating">Operating day</option><option value="calendar">Calendar day</option>
        </select></label>
      </>}
      actions={<>
        <button className={table.secondary} type="button" aria-label="Refresh transactions" title="Refresh transactions"
          disabled={loading} onClick={() => startTransition(() => router.refresh())}><Icon name="refresh" /></button>
        <Link className={table.primary} href="/transactions/import"><Icon name="upload" /> Import Kasirpintar</Link>
      </>} />

    <section className={table.listWrap} aria-label="Transactions" aria-busy={loading}>
      <table className={table.table + " " + styles.ledger}>
        <thead><tr>
          <th scope="col">Receipt / Order</th><th scope="col">Ordered</th><th scope="col">Source</th>
          <th scope="col">Items</th><th scope="col">Payment</th><th scope="col" className={styles.amount}>Total</th>
          <th scope="col" className={styles.amount}>Net payout</th>
        </tr></thead>
        <tbody>
          {transactions.map(row => <TransactionRow key={row.source + "/" + row.transactionCode} row={row} ordered={ordered} />)}
          {!transactions.length && <tr><td colSpan={7} className={table.empty}>{loading ? "Loading transactions…" : "No transactions found."}</td></tr>}
        </tbody>
      </table>
    </section>
  </main>;
}
