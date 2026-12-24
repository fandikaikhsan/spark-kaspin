"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { EditableCategoryScope } from "@/lib/catalogue-categories";
import type { Category } from "@/lib/products/model";
import { CatalogueToolbar, useCataloguePagination } from "./catalogue-toolbar";
import { DetailBreadcrumb } from "./detail-heading";
import { Icon } from "./dashboard-charts";
import table from "./items.module.css";
import styles from "./catalogue-categories.module.css";

const tabs = [["item", "Items"], ["product", "Products"], ["menu", "Menu"]] as const;
const sorts = [["name-asc", "Name: A–Z"], ["name-desc", "Name: Z–A"]] as const;

export function CatalogueCategories({scope, store, initialCategories, initialError}: {
  scope: EditableCategoryScope; store?: string; initialCategories: Category[]; initialError: string;
}) {
  const [categories, setCategories] = useState(initialCategories);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("name-asc");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [name, setName] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const endpoint = `/api/categories?scope=${scope}`;
  const visible = categories.filter(category => category.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b) => a.name.localeCompare(b.name, undefined, {numeric:true, sensitivity:"base"}) * (sort === "name-desc" ? -1 : 1));
  const {pageRows, pagination} = useCataloguePagination(visible, JSON.stringify([search, sort]));

  useEffect(() => {
    if (editing) dialog.current?.showModal();
    else dialog.current?.close();
  }, [editing]);

  function open(category: Category | "new") {
    setName(category === "new" ? "" : category.name);
    setError("");
    setEditing(category);
  }

  async function request(method: string, body?: object, id?: string) {
    const url = id ? endpoint + "&" + new URLSearchParams({id}) : endpoint;
    const response = await fetch(url, {
      method, cache: "no-store",
      ...(body ? {headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)} : {}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || "Could not update the category.");
    return data;
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update categories."); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    void run(async () => {
      const {category}: {category: Category} = editing === "new"
        ? await request("POST", {name}) : await request("PATCH", {id: editing.id, name});
      setCategories(previous => [...previous.filter(row => row.id !== category.id), category]);
      setEditing(null);
    });
  }

  function remove() {
    if (!editing || editing === "new" || !window.confirm(`Delete “${editing.name}”?`)) return;
    void run(async () => {
      await request("DELETE", undefined, editing.id);
      setCategories(previous => previous.filter(row => row.id !== editing.id));
      setEditing(null);
    });
  }

  const close = () => { setEditing(null); setError(""); };
  const parent = { label: "Categories", destination: { onBack: close } };
  return <main className={table.shell}>
    <CatalogueToolbar title="Categories" label="Search categories" search={search} onSearch={setSearch}
      sort={sort} onSort={setSort} sortOptions={sorts} pagination={pagination}
      actions={<>
        <button className={table.secondary} type="button" aria-label="Refresh categories" title="Refresh categories" disabled={busy}
          onClick={() => void run(async () => setCategories((await request("GET")).categories))}><Icon name="refresh" /></button>
        <button className={table.primary} type="button" disabled={busy} onClick={() => open("new")}><Icon name="plus" /> New Category</button>
      </>} />
    <nav className={styles.tabs} aria-label="Category lists">
      {tabs.map(([key,label]) => <Link key={key} aria-current={scope === key ? "page" : undefined}
        href={`/categories?${new URLSearchParams({scope:key, ...(store ? {store} : {})})}`}>{label}</Link>)}
    </nav>
    {error && !editing && <p className="error" role="alert">{error}</p>}
    <section className={table.listWrap} aria-label="Categories" aria-busy={busy}>
      <table className={table.table}>
        <thead><tr><th scope="col">Name</th></tr></thead>
        <tbody>
          {pageRows.map(category => <tr key={category.id} onClick={() => { if (!busy) open(category); }}>
            <td><button type="button" className={table.itemName} disabled={busy}
              onClick={event => { event.stopPropagation(); open(category); }}>{category.name}</button></td>
          </tr>)}
          {!pageRows.length && <tr><td className={table.empty}>{busy ? "Loading categories…" : "No categories found."}</td></tr>}
        </tbody>
      </table>
    </section>
    <dialog ref={dialog} className={table.dialog} aria-labelledby="category-editor-title"
      onCancel={event => { event.preventDefault(); if (!busy) setEditing(null); }}>
      {editing && <form onSubmit={save} className={styles.editor}>
        <DetailBreadcrumb section="Catalogue" parents={[parent, { label: tabs.find(([value]) => value === scope)![1] }]} back={parent} disabled={busy} />
        <h2 id="category-editor-title">{editing === "new" ? "New Category" : "Edit Category"}</h2>
        <label className={table.field}><span>Name</span><input autoFocus required maxLength={200} value={name}
          disabled={busy} onChange={event => setName(event.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className={table.buttons}>
          {editing !== "new" && <button type="button" className={table.deleteButton} disabled={busy} onClick={remove}>Delete</button>}
          <button type="button" className={table.secondary} disabled={busy} onClick={close}>Cancel</button>
          <button className={table.primary} disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>}
    </dialog>
  </main>;
}
