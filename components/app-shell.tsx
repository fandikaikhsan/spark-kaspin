"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { AnalyticsStore } from "@/lib/analytics/types";
import { Icon } from "./dashboard-charts";
import { LogoutButton } from "./logout-button";
import { canLeaveCatalogueEditor } from "./catalogue-checkpoint";
import styles from "./dashboard.module.css";

export function AppShell({ children, stores, storeId, onStoreChange, user, status, navigationOffset }: {
  children: ReactNode; stores: AnalyticsStore[]; storeId?: string; onStoreChange?: (id: string) => void;
  user?: { username: string; role: "admin" | "super_admin" }; status?: ReactNode; navigationOffset?: number;
}) {
  const pathname = usePathname(), search = useSearchParams(), router = useRouter();
  const [open, setOpen] = useState<"inventory" | "catalogue" | "staffing" | "account" | "notifications" | null>(null);
  const nav = useRef<HTMLElement>(null);
  const selected = storeId || search.get("store") || stores[0]?.id || "";
  const catalogue = ["/items", "/bases", "/products", "/menu", "/categories"].some(path => pathname === path || pathname.startsWith(path + "/"));
  const inventory = ["/operations", "/adjustments", "/receiving", "/stock-opname"]
    .some((path) => pathname === path || pathname.startsWith(path + "/"));
  useEffect(() => { setOpen(null); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!nav.current?.contains(event.target as Node)) setOpen(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { nav.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus(); setOpen(null); } };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  function switchStore(id: string) {
    if (!canLeaveCatalogueEditor()) return;
    if (onStoreChange) onStoreChange(id);
    else { const params = new URLSearchParams(search.toString()); params.set("store", id); router.push(`${pathname}?${params}`); }
  }
  const href = (path: string) => selected ? `${path}?store=${encodeURIComponent(selected)}` : path;
  return <div className={styles.root} style={navigationOffset===undefined?undefined:{"--navigation-offset":`${navigationOffset}px`} as CSSProperties}><div className={styles.app}>
    <div className={styles.body}>
      <nav className={styles.sidebar} aria-label="Main navigation" ref={nav}>
        <Link href={href("/")} className={`${styles.navButton} ${pathname === "/" || pathname === "/transactions" ? styles.activeNav : ""}`} aria-label="Dashboard" aria-current={pathname === "/" ? "page" : undefined} title="Dashboard"><Icon name="chart" /></Link>
        <div className={styles.navGroup}>
          <button className={`${styles.navButton} ${inventory ? styles.activeNav : ""}`} aria-label="Inventory" title="Inventory" aria-expanded={open === "inventory"} aria-controls="inventory-navigation" onClick={() => setOpen(open === "inventory" ? null : "inventory")}><Icon name="boxes" /></button>
          {open === "inventory" && <div className={styles.flyout} id="inventory-navigation">
            <strong>Inventory</strong>
            <div className={styles.submenu}>
              <span className={styles.futureNav} aria-disabled="true">Overview <small>Coming later</small></span>
              {[
                ["/operations", "Operations"], ["/adjustments", "Adjustments"], ["/receiving", "Receiving"], ["/stock-opname", "Stock Opname"],
              ].map(([path, label]) => <Link key={path} href={href(path)} aria-current={pathname === path || pathname.startsWith(path + "/") ? "page" : undefined}
                onClick={() => setOpen(null)}>{label}</Link>)}
            </div>
          </div>}
        </div>
        <button className={styles.navButton} disabled aria-label="Purchasing, coming later" title="Purchasing · coming later"><Icon name="cart" /></button>
        <div className={styles.navGroup}><button className={`${styles.navButton} ${catalogue ? styles.activeNav : ""}`} aria-label="Catalogue" title="Catalogue" aria-expanded={open === "catalogue"} aria-controls="catalogue-navigation" onClick={() => setOpen(open === "catalogue" ? null : "catalogue")}><Icon name="book" /></button>{open === "catalogue" && <div className={styles.flyout} id="catalogue-navigation"><strong>Catalogue</strong><div className={styles.submenu}>{["Items", "Products", "Menu", "Categories"].map((label) => <Link key={label} href={href(`/${label.toLowerCase()}`)} aria-current={pathname === `/${label.toLowerCase()}` ? "page" : undefined} onClick={event=>{setOpen(null);const path="/"+label.toLowerCase();if(pathname===path&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey)window.dispatchEvent(new CustomEvent("catalogue:show-list",{detail:{path}}));}}>{label}</Link>)}</div></div>}</div>
        <div className={`${styles.navGroup} ${styles.staffingGroup}`}><button className={`${styles.navButton} ${styles.placeholderNav}`} aria-label="Staffing" title="Staffing · coming later" aria-expanded={open === "staffing"} aria-controls="staffing-navigation" onClick={() => setOpen(open === "staffing" ? null : "staffing")}><Icon name="people" /></button>{open === "staffing" && <div className={styles.flyout} id="staffing-navigation"><strong>Staffing</strong><div className={styles.submenu}>{["Overview", "Staff Management", "Scheduling", "Activities", "Pengaturan"].map((label) => <span key={label} className={styles.futureNav} aria-disabled="true">{label}</span>)}</div></div>}</div>
        <button className={styles.navButton} disabled aria-label="Finance, coming later" title="Finance · coming later"><span className={styles.financeIcon} aria-hidden="true">Rp</span></button>
        <Link href="/settings" className={`${styles.navButton} ${pathname === "/settings" ? styles.activeNav : ""}`} aria-label="Settings" title="Settings"><Icon name="settings" /></Link>
        <div className={styles.sidebarSpace} />
        <div className={`${styles.navGroup} ${styles.bottomGroup}`}><button className={styles.navButton} type="button" aria-label="Notifications" title="Notifications" aria-expanded={open === "notifications"} aria-controls="user-notifications" onClick={()=>setOpen(open === "notifications" ? null : "notifications")}><Icon name="bell" /></button>{open === "notifications" && <section className={`${styles.flyout} ${styles.notifications}`} id="user-notifications" aria-label="Notifications"><h2>Notifications</h2><p>No notifications yet.</p></section>}</div>
        <div className={`${styles.navGroup} ${styles.bottomGroup}`}><button className={`${styles.navButton} ${styles.userButton}`} type="button" aria-label="User menu" title="User menu" aria-expanded={open === "account"} aria-controls="user-menu" onClick={()=>setOpen(open === "account" ? null : "account")}><span aria-hidden="true">{(user?.username || "Account").slice(0, 2).toUpperCase()}</span></button>{open === "account" && <section className={`${styles.flyout} ${styles.userMenu}`} id="user-menu" aria-label="Account settings">
          <div className={styles.accountHeading}><span className={styles.avatar} aria-hidden="true">{(user?.username || "Account").slice(0, 2).toUpperCase()}</span><div className={styles.accountName}>{user?.username || "Account"}<small>{user?.role === "super_admin" ? "Owner" : "Manager"}</small></div><LogoutButton className={styles.accountLogout} ariaLabel="Sign out"><Icon name="logout" /></LogoutButton></div>
          <div className={styles.accountFields}><label><span>Brand</span><select aria-label="Brand" disabled title="Sarkop is the current brand"><option>Sarkop</option></select></label><label><span>Store</span><select aria-label="Store" disabled={!stores.length} value={stores.some(store=>store.id === selected) ? selected : stores[0]?.id || ""} onChange={event=>switchStore(event.target.value)}>{!stores.length && <option value="">No stores available</option>}{stores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</select></label></div>
          {status && <div className={styles.accountStatus}>{status}</div>}
        </section>}</div>
      </nav>
      <div className={styles.content}>{children}</div>
    </div>
  </div></div>;
}
