"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { CatalogueUsage, UsageTarget } from "@/lib/catalogue-usage";
import styles from "./items.module.css";
import usageStyles from "./catalogue-used-in.module.css";

export function CatalogueUsedIn({ kind, id }: UsageTarget) {
  return (
    <section className={styles.panel} aria-label="Used In">
      <div className={styles.sectionHeading}><h2>Used In</h2></div>
      <UsageLinks key={kind + ":" + id} kind={kind} id={id} />
    </section>
  );
}

function UsageLinks({ kind, id }: UsageTarget) {
  const store = useSearchParams().get("store");
  const [usage, setUsage] = useState<CatalogueUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ kind, id });
    async function load() {
      try {
        const response = await fetch("/api/catalogue/used-in?" + query, { signal: controller.signal, cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Could not load usage.");
        if (!controller.signal.aborted) setUsage(body);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load usage.");
      }
    }
    void load();
    return () => controller.abort();
  }, [kind, id]);

  if (error) return <p className={usageStyles.message} role="alert">{error}</p>;
  if (usage === null) return <p className={usageStyles.message} role="status">Loading usage…</p>;
  const rows = [
    ...usage.products.map(entry => ({ ...entry, type: "Product", path: "/products" })),
    ...usage.menus.map(entry => ({ ...entry, type: kind==="menu"?"Menu Variant":"Menu", path: "/menu" })),
  ];
  return <table className={usageStyles.table} aria-label="Catalogue dependencies">
    <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Relationship</th></tr></thead>
    <tbody>{rows.length===0&&<tr><td colSpan={3} className={usageStyles.message}>
      {kind==="menu"?"No Menu variants link to this entry.":`No saved Product recipes or Menu entries use this ${kind}.`}
    </td></tr>}{rows.map(entry => {
      const query = new URLSearchParams({ edit: entry.id });
      if (store) query.set("store", store);
      return <tr key={entry.path + ":" + entry.id}>
        <td><Link href={entry.path + "?" + query}>{entry.name}</Link>{!entry.isActive&&<small>Archived</small>}</td>
        <td>{entry.type}</td>
        <td>{entry.via ? "Via " + entry.via : "Direct"}</td>
      </tr>;
    })}</tbody>
  </table>;
}
