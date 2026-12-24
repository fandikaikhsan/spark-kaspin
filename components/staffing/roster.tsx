"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { CatalogueToolbar, useCataloguePagination } from "@/components/catalogue-toolbar";
import { Icon } from "@/components/dashboard-charts";
import table from "@/components/items.module.css";
import { Modal } from "./modal";
import { OperationForm } from "./operation-form";
import { rupiah, type RosterStaff } from "@/lib/staffing/operations-model";
import type { StaffingStore } from "@/lib/staffing/model";
import styles from "./roster.module.css";

const sortOptions = [["name-asc", "Name: A–Z"], ["name-desc", "Name: Z–A"], ["store-asc", "Store: A–Z"]] as const;
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function StaffRoster({ staff, stores }: { staff: RosterStaff[]; stores: StaffingStore[] }) {
  const router = useRouter();
  const dashboardStore = useSearchParams().get("store");
  const [query, setQuery] = useState("");
  const [store, setStore] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("name-asc");
  const [creating, setCreating] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const search = query.trim().toLowerCase();
  const rows = staff.filter(person => (!store || person.home_store_id === store)
    && (status === "all" || person.active === (status === "active"))
    && `${person.full_name} ${person.code}`.toLowerCase().includes(search)).sort((a, b) => {
    const byName = collator.compare(a.full_name, b.full_name) || collator.compare(a.code, b.code);
    if (sort === "store-asc") return collator.compare(a.store_name, b.store_name) || byName;
    return sort === "name-desc" ? -byName : byName;
  });
  const { pageRows, pagination } = useCataloguePagination(rows, JSON.stringify([search, store, status, sort]));
  const eligibleStores = stores.filter(s => s.active && s.region_id);
  return <main className={table.shell}>
    <CatalogueToolbar section="Staffing" title="Staff Management" label="Search staff" search={query} onSearch={setQuery}
      pagination={pagination} sort={sort} onSort={setSort} sortOptions={sortOptions}
      filtered={Boolean(store) || status !== "all"} onClearFilters={() => { setStore(""); setStatus("all"); }}
      filters={<>
        <label>Store<select value={store} onChange={event => setStore(event.target.value)}>
          <option value="">All stores</option>{stores.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select></label>
        <label>Status<select value={status} onChange={event => setStatus(event.target.value)}>
          <option value="all">All staff</option><option value="active">Active</option><option value="inactive">Inactive</option>
        </select></label>
      </>}
      actions={<>
        <button className={table.secondary} type="button" aria-label="Refresh staff" title="Refresh staff" disabled={refreshing}
          onClick={() => startRefresh(() => router.refresh())}><Icon name="refresh" /></button>
        <button className={table.primary} type="button" onClick={() => setCreating(true)} disabled={!eligibleStores.length}><Icon name="plus" /> Create staff</button>
      </>} />
    <section className={table.listWrap} aria-label="Staff roster" aria-busy={refreshing}>
      <table className={`${table.table} ${styles.rosterTable}`}>
        <thead><tr>{["Name / ID", "Gender", "Store", "Saldo izin", "Kasbon tersedia", "Payroll terakhir", "Status"].map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{pageRows.map(person => {
          const href = `/staffing/staff/${person.id}${dashboardStore ? "?" + new URLSearchParams({ store: dashboardStore }) : ""}`;
          return <tr key={person.id} onClick={event => {
            if (event.target instanceof Element && !event.target.closest("a")) router.push(href);
          }}>
            <td><Link className={`${table.itemName} ${styles.name}`} href={href}>{person.full_name}</Link>
              <small className={table.id}>{person.code} · {person.telegram_linked ? "Telegram tertaut" : "Belum tertaut"}</small></td>
            <td>{person.gender === "pria" ? "Pria" : person.gender === "wanita" ? "Wanita" : "—"}</td>
            <td>{person.store_name}</td>
            <td>{person.money.leave_balance === null ? "Belum dicatat" : `${person.money.leave_balance} hari`}</td>
            <td>{rupiah(person.money.available)}<small className={table.id}>Utang {rupiah(person.money.outstanding)}</small></td>
            <td>{person.last_payroll === null ? "Belum ada payroll" : rupiah(person.last_payroll)}</td>
            <td><span className={`ops-badge ${person.active ? "is-confirmed" : "is-cancelled"}`}>{person.active ? "Aktif" : "Nonaktif"}</span></td>
          </tr>;
        })}
        {!pageRows.length && <tr><td className={table.empty} colSpan={7}>No staff found.</td></tr>}</tbody>
      </table>
    </section>
    {creating && <Modal className="ops-shell" title="Create staff" location={{ section: "Staffing", parent: "Staff Management" }} description="Lengkapi profil dan saldo awal. Kode staff dibuat otomatis." onClose={() => setCreating(false)}>
      <OperationForm action="create_staff" label="Buat staff" onSaved={() => setCreating(false)}>
        <label>Nama lengkap<input name="full_name" required maxLength={120} autoComplete="off" placeholder="Nama lengkap staff" autoFocus /></label>
        <label>Gender<select name="gender" required defaultValue=""><option value="" disabled>Pilih gender</option><option value="pria">Pria</option><option value="wanita">Wanita</option></select></label>
        <label>Home store<select name="home_store_id" required defaultValue={store && eligibleStores.some(s => s.id === store) ? store : ""}><option value="" disabled>Pilih home store</option>{eligibleStores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <div className="ops-field-pair"><label>Saldo izin awal (hari)<input name="initial_leave" type="number" min={0} max={1000} step={0.5} placeholder="0" /><small>Kosong = 0 hari. Isi saldo awal yang disepakati.</small></label>
          <label>Plafon kasbon (Rp)<input name="ceiling" type="number" min={0} max={1000000000000} step={1} placeholder="0" /><small>Kosong = Rp0. Dapat diubah pada profil staff.</small></label></div>
      </OperationForm>
    </Modal>}
  </main>;
}
