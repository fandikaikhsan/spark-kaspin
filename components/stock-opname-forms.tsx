"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type MouseEventHandler } from "react";
import { newSubmissionId } from "@/lib/operations/submission-id";
import {
  addStockCountUnits, parseStockForm, stockQuestionReferenceId, type StockForm, type StockFormInput,
  type StockFormSection, type StockQuestion, type StockReference,
} from "@/lib/stock-opname/forms";
import type { Store } from "@/lib/stores";
import { CatalogueToolbar, compareCatalogueRows, useCataloguePagination } from "./catalogue-toolbar";
import { CatalogueBulkActions, CatalogueCheckbox, useCatalogueBulkActions } from "./catalogue-bulk-actions";
import { Icon } from "./dashboard-charts";
import { DetailBreadcrumb, DetailHeading } from "./detail-heading";
import { ProductIngredientPicker } from "./product-ingredient-picker";
import { StockOpnamePage } from "./stock-opname-entry";
import table from "./items.module.css";
import styles from "./stock-opname-forms.module.css";

const formRoot = "/stock-opname/forms";
const formApi = "/api" + formRoot;
const updatedDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Makassar" });
const referenceKinds = { item: "Item", product: "Product", base: "Base" } as const;

async function jsonRequest<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method, cache: "no-store",
    ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (response.status === 401) window.location.assign("/login?next=" + encodeURIComponent(window.location.pathname + window.location.search));
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Could not update the stock opname form.");
  return data as T;
}

function useStockOpnameHref() {
  const store = useSearchParams().get("store");
  return (path: string) => store ? path + "?" + new URLSearchParams({ store }) : path;
}

function questionCount(form: StockFormInput) {
  return form.sections.reduce((count, section) => count + section.fields.length, 0);
}

export function StockOpnameForms({ initialForms, initialError }: { initialForms: StockForm[]; initialError: string | null }) {
  const router = useRouter();
  const href = useStockOpnameHref();
  const [forms, setForms] = useState(initialForms);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("name-asc");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const working = useRef(false);
  const rows = forms
    .filter(form => (status === "all" || form.active === (status === "active")) && form.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => compareCatalogueRows(a, b, sort));
  const queryKey = JSON.stringify([search, status, sort]);
  const { pageRows, pagination } = useCataloguePagination(rows, queryKey);
  const bulk = useCatalogueBulkActions({
    rows, pageRows, queryKey, endpoint: formApi, allowArchive: false,
    onStart: () => setError(null),
    onApplied: ids => setForms(previous => previous.filter(form => !ids.has(form.id))),
    refresh: async () => setForms((await jsonRequest<{ forms: StockForm[] }>(formApi)).forms),
    responseError: async response => (await response.json().catch(() => null))?.error || "Could not delete the form.",
    deleteOptions: row => ({
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({revision: forms.find(form => form.id === row.id)?.revision}),
    }),
  });

  useEffect(() => {
    if (creating) dialog.current?.showModal();
    else dialog.current?.close();
  }, [creating]);

  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update forms."); }
    finally { working.current = false; setBusy(false); }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const { form } = await jsonRequest<{ form: StockForm }>(formApi, "POST", { name });
      setForms(previous => [...previous, form]);
      setCreating(false);
      router.push(href(formRoot + "/" + form.id));
    });
  }

  function toggle(form: StockForm) {
    void run(async () => {
      const { form: updated } = await jsonRequest<{ form: StockForm }>(formApi + "/" + form.id, "PATCH", {
        revision: form.revision, active: !form.active,
      });
      setForms(previous => previous.map(row => row.id === updated.id ? updated : row));
    });
  }

  const parent = { label: "Stock Opname", destination: { href: href("/stock-opname") } };
  const formsParent = { label: "Forms", destination: { onBack: () => setCreating(false) } };
  return <main className={table.shell}>
    <CatalogueToolbar section="Inventory" title="Stock Opname Forms" label="Search forms"
      breadcrumb={<DetailBreadcrumb section="Inventory" parents={[parent]} back={parent} />}
      search={search} onSearch={setSearch} sort={sort} onSort={setSort} pagination={pagination}
      filtered={status !== "all"} onClearFilters={() => setStatus("all")}
      filters={<label>Status<select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="all">All forms</option><option value="active">Active</option><option value="inactive">Inactive</option>
      </select></label>}
      actions={<>
        <button className={table.secondary} type="button" disabled={busy || bulk.busy} aria-label="Refresh forms" title="Refresh forms"
          onClick={() => void run(async () => setForms((await jsonRequest<{ forms: StockForm[] }>(formApi)).forms))}><Icon name="refresh" /></button>
        <button className={table.primary} type="button" disabled={busy || bulk.busy} onClick={() => { setError(null); setName(""); setCreating(true); }}>
          <Icon name="plus" /> Create Form
        </button>
      </>} />
    {error && !creating && <p className="error" role="alert">{error}</p>}
    <CatalogueBulkActions selection={bulk} disabled={busy || bulk.busy} deleteDescription="Past Stock Opname submissions will be kept." />
    <section className={table.listWrap} aria-label="Stock Opname forms" aria-busy={busy || bulk.busy}>
      <table className={table.table + " " + styles.formList}>
        <thead><tr><th scope="col"><CatalogueCheckbox {...bulk.pageCheckbox} label="Select all forms on this page" disabled={busy || bulk.busy || bulk.pageCheckbox.disabled}>Form name</CatalogueCheckbox></th><th scope="col">Status</th><th scope="col">Last updated</th></tr></thead>
        <tbody>
          {pageRows.map(form => <tr key={form.id} data-selected={bulk.rowCheckbox(form).checked}>
            <td><CatalogueCheckbox {...bulk.rowCheckbox(form)} disabled={busy || bulk.busy}><Link className={table.itemName} href={href(formRoot + "/" + form.id)}>{form.name}</Link>
              <small className={table.id}>{form.sections.length} {form.sections.length === 1 ? "section" : "sections"} · {questionCount(form)} items</small>
            </CatalogueCheckbox></td>
            <td><button type="button" className={styles.toggle} role="switch" aria-checked={form.active}
              aria-label={form.name + ": active"} disabled={busy || bulk.busy} onClick={() => toggle(form)}>
              <span className={styles.toggleTrack} aria-hidden="true" />{form.active ? "Active" : "Inactive"}
            </button></td>
            <td><time dateTime={form.updatedAt}>{updatedDate.format(new Date(form.updatedAt))}</time></td>
          </tr>)}
          {!pageRows.length && <tr><td colSpan={3} className={table.empty}>
            {busy ? "Loading forms…" : error ? "Forms unavailable." : forms.length ? "No matching forms." : "No forms yet."}
          </td></tr>}
        </tbody>
      </table>
    </section>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="stock-form-create-heading" onCancel={event => { event.preventDefault(); if (!busy) setCreating(false); }}>
      <form onSubmit={create}>
        <DetailBreadcrumb section="Inventory" parents={[{ label: parent.label }, formsParent]} back={formsParent} disabled={busy} />
        <h2 id="stock-form-create-heading">Create Form</h2>
        <label className={table.field}><span>Form name</span><input autoFocus required maxLength={100} value={name}
          onChange={event => setName(event.target.value)} placeholder="e.g. Beef Shortplate" disabled={busy} /></label>
        {error && creating && <p className="error" role="alert">{error}</p>}
        <div className={table.buttons}>
          <button className={table.secondary} type="button" disabled={busy} onClick={() => setCreating(false)}>Cancel</button>
          <button className={table.primary} disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create & edit"}</button>
        </div>
      </form>
    </dialog>
  </main>;
}

function refKey(reference: StockReference) {
  return reference.kind + ":" + reference.id;
}

function linkedReference(field: StockQuestion, references: StockReference[]) {
  return references.find(ref => stockQuestionReferenceId(field, ref.kind) === ref.id);
}

function withReference(field: StockQuestion, reference?: StockReference): StockQuestion {
  return {
    ...field,
    name: reference && !field.name.trim() ? reference.name : field.name,
    uom: field.type === "quantity" && reference ? reference.unit : field.uom,
    itemId: reference?.kind === "item" ? reference.id : null,
    baseId: reference?.kind === "base" ? reference.id : null,
    productId: reference?.kind === "product" ? reference.id : undefined,
    unitMode: field.type === "quantity" && reference && reference.kind !== "base" ? "choice" : undefined,
  };
}

function swap<T>(rows: T[], index: number, offset: number): T[] {
  const target = index + offset;
  if (target < 0 || index < 0 || target >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function formValue({ name, active, sections }: StockForm) {
  return JSON.stringify({ name, active, sections });
}

type RowProps = {
  field: StockQuestion;
  savedField?: StockQuestion;
  references: StockReference[];
  inputId: string;
  expanded: boolean;
  index: number;
  total: number;
  onToggle: () => void;
  onChange: (field: StockQuestion) => void;
  onMove: (offset: number) => void;
  onDrop: (sourceId: string, targetId: string) => void;
  onRemove: () => void;
};

function FormQuestionRow({ field, savedField, references, inputId, expanded, index, total, onToggle, onChange, onMove, onDrop, onRemove }: RowProps) {
  const linked = linkedReference(field, references);
  const [dropTarget, setDropTarget] = useState(false);
  const canChooseUnit = field.type === "quantity" && linked && linked.kind !== "base";
  const options = references.filter(ref => (ref.kind !== "product" || field.type === "quantity") &&
    ((ref.kind !== "base" && ref.isActive !== false) || Boolean(savedField && stockQuestionReferenceId(savedField, ref.kind) === ref.id)))
    .map(ref => ({id: refKey(ref), name: ref.name, typeLabel: referenceKinds[ref.kind], code: ref.id, unit: ref.unit}));
  const label = field.name || "count " + (index + 1);

  function selectReference(id: string) {
    const reference = references.find(ref => refKey(ref) === id);
    const next = withReference(field, reference);
    onChange(reference && field.name === linked?.name ? { ...next, name: reference.name } : next);
  }

  function changeType(type: StockQuestion["type"]) {
    const next = { ...field, type, uom: type === "quantity" ? field.uom || linked?.unit || "" : null, unitMode: undefined };
    onChange(type === "boolean" && field.productId ? withReference(next) : next);
  }

  return <div className={styles.questionRow} data-stock-count={field.id} data-drop-target={dropTarget}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("application/x-stock-count")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDropTarget(true);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(false); }}
    onDrop={event => {
      event.preventDefault();
      setDropTarget(false);
      const source = event.dataTransfer.getData("application/x-stock-count");
      if (source) onDrop(source, field.id);
    }}>
    <div className={styles.questionLine}>
      <div className={styles.questionOrder}>
        <button type="button" className={styles.dragHandle} draggable aria-label={"Reorder " + label}
          title="Drag to reorder or use the up and down arrow keys"
          onDragStart={event => {
            event.dataTransfer.setData("application/x-stock-count", field.id);
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setDragImage(event.currentTarget.closest("[data-stock-count]") ?? event.currentTarget, 15, 15);
          }}
          onKeyDown={event => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              onMove(event.key === "ArrowUp" ? -1 : 1);
            }
          }}
          onPointerDown={event => { if (event.pointerType !== "mouse") event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerUp={event => {
            if (event.pointerType === "mouse") return;
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-stock-count]");
            if (target?.dataset.stockCount) onDrop(field.id, target.dataset.stockCount);
          }}>
          <svg viewBox="0 0 16 20" aria-hidden="true"><path d="M5 4h0m6 0h0M5 10h0m6 0h0M5 16h0m6 0h0" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>
        </button>
        <span aria-hidden="true">{index + 1}</span>
      </div>
      <div className={styles.questionPicker}>
        <ProductIngredientPicker inputId={inputId} label={"Catalogue reference for " + label}
          placeholder="Select item or product" options={options} value={linked ? refKey(linked) : ""}
          onChange={selectReference} required={false} keepSelectionWhileSearching />
      </div>
      <input className={styles.displayName} aria-label={"Display name " + (index + 1)} required maxLength={200}
        value={field.name} placeholder="Display name" onChange={event => onChange({ ...field, name: event.target.value })} />
      <div className={styles.rowActions}>
        <button className={styles.iconButton} type="button" aria-label={"Options for " + label} title="Count options"
          aria-expanded={expanded} aria-controls={inputId + "-options"} onClick={onToggle}>⋯</button>
        <button type="button" className={table.removeButton} aria-label={"Remove " + label} title="Remove count" onClick={onRemove}>×</button>
      </div>
      <div className={styles.questionDetails}>
        <input className={styles.inlineNote} aria-label={"Notes for " + label} maxLength={300} value={field.note}
          placeholder="Notes or additional info (optional)" onChange={event => onChange({ ...field, note: event.target.value })} />
        {canChooseUnit ? <label className={table.checkbox}>
          <input type="checkbox" checked={field.unitMode === "main" || (!field.unitMode && field.uom === linked.unit)}
            onChange={event => onChange({ ...field, uom: linked.unit, unitMode: event.target.checked ? "main" : "choice" })} />
          Lock to Main Unit ({linked.unit})
        </label> : field.type === "quantity" && <input className={styles.manualUnit} aria-label={"Counting unit for " + label}
          value={field.uom || ""} maxLength={40} required placeholder="Counting unit"
          onChange={event => onChange({ ...field, uom: event.target.value })} />}
        {canChooseUnit && !field.unitMode && field.uom !== linked.unit && <small>Fixed unit: {field.uom}</small>}
        {expanded && <div className={styles.rowOptions} id={inputId + "-options"}>
          <label>Answer type<select aria-label={"Answer type for " + label} value={field.type}
            onChange={event => changeType(event.target.value as StockQuestion["type"])}>
            <option value="quantity">Quantity</option><option value="boolean">Ya / Tidak</option>
          </select></label>
          <label className={table.checkbox}><input type="checkbox" checked={field.required}
            onChange={event => onChange({ ...field, required: event.target.checked })} /> Required answer</label>
          {linked && <button type="button" className={table.secondary} onClick={() => selectReference("")}>Clear reference</button>}
          <div className={styles.rowActions}>
            <button className={styles.iconButton} type="button" aria-label={"Move " + label + " up"} disabled={index === 0} onClick={() => onMove(-1)}>↑</button>
            <button className={styles.iconButton} type="button" aria-label={"Move " + label + " down"} disabled={index === total - 1} onClick={() => onMove(1)}>↓</button>
          </div>
        </div>}
      </div>
    </div>
  </div>;
}

export function StockOpnameFormEditor({ initialForm, references, stores }: { initialForm: StockForm; references: StockReference[]; stores: Store[] }) {
  const href = useStockOpnameHref();
  const editorId = useId();
  const [form, setForm] = useState(initialForm);
  const [savedForm, setSavedForm] = useState(initialForm);
  const [preview, setPreview] = useState<StockForm | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [focusId, setFocusId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const formElement = useRef<HTMLFormElement>(null);
  const saving = useRef(false);
  const dirty = formValue(form) !== formValue(savedForm);
  const items = questionCount(form);
  const savedFields = new Map(savedForm.sections.flatMap(section => section.fields.map(field => [field.id, field] as const)));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (focusId) document.getElementById(focusId)?.focus();
  }, [focusId]);

  function changeForm(update: (form: StockForm) => StockForm) {
    setForm(update);
    setNotice("");
  }

  function changeSection(id: string, update: (section: StockFormSection) => StockFormSection) {
    changeForm(previous => ({ ...previous, sections: previous.sections.map(section => section.id === id ? update(section) : section) }));
  }

  function addSection() {
    const id = newSubmissionId();
    changeForm(previous => ({ ...previous, sections: [...previous.sections, { id, name: "", note: "", fields: [] }] }));
    setFocusId(editorId + "-" + id);
  }

  function addQuestion(sectionId: string) {
    const id = newSubmissionId();
    changeSection(sectionId, section => ({ ...section, fields: [...section.fields, {
      id, name: "", type: "quantity", uom: "", note: "", required: true, itemId: null, baseId: null,
    }] }));
    setFocusId(editorId + "-" + id);
  }

  function removeSection(section: StockFormSection) {
    if (form.sections.length <= 1 || (section.fields.length && !window.confirm("Remove “" + (section.name || "Untitled section") + "” and its items?"))) return;
    changeForm(previous => ({ ...previous, sections: previous.sections.filter(row => row.id !== section.id) }));
  }

  function removeQuestion(sectionId: string, field: StockQuestion) {
    if (field.name && !window.confirm("Remove “" + field.name + "” from this form?")) return;
    changeSection(sectionId, section => ({ ...section, fields: section.fields.filter(row => row.id !== field.id) }));
  }

  function showPreview() {
    if (!formElement.current?.reportValidity()) return;
    setError("");
    try {
      const clean = parseStockForm({ ...form, active: false });
      setPreview(addStockCountUnits({ ...form, ...clean, active: form.active }, references));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Check the form before previewing."); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !dirty) return;
    setError("");
    setNotice("");
    try {
      const input = parseStockForm(form);
      saving.current = true;
      setBusy(true);
      const { form: updated } = await jsonRequest<{ form: StockForm }>(formApi + "/" + form.id, "PUT", { ...input, revision: form.revision });
      setForm(updated);
      setSavedForm(updated);
      setNotice("Changes saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the form."); }
    finally { saving.current = false; setBusy(false); }
  }

  const confirmLeave: MouseEventHandler<HTMLAnchorElement> = event => {
    if (dirty && !window.confirm("Leave without saving your changes?")) event.preventDefault();
  };
  const parents = [
    { label: "Stock Opname", destination: { href: href("/stock-opname"), onClick: confirmLeave } },
    { label: "Forms", destination: { href: href(formRoot), onClick: confirmLeave } },
  ];
  return <div className={table.shell}>
    {preview ? <div className={styles.preview}>
      <DetailHeading section="Inventory" parents={parents} back={{ label: "editor", destination: { onBack: () => setPreview(null) } }}
        className={table.detailTitleCard}><h1>{preview.name}</h1></DetailHeading>
      <StockOpnamePage preview stores={stores} initialForms={[preview]} initialFormId={preview.id} initialError={null} />
    </div> : <form className={table.editor + " " + styles.editor} ref={formElement} onSubmit={event => void save(event)}>
      <fieldset disabled={busy}>
        <DetailHeading section="Inventory" parents={parents} back={parents[1]} disabled={busy} sticky className={styles.editorHeading}
          actions={<>
            <button type="button" role="switch" aria-checked={form.active} aria-label="Form active" className={styles.toggle}
              onClick={() => changeForm(previous => ({ ...previous, active: !previous.active }))}>
              <span className={styles.toggleTrack} aria-hidden="true" />{form.active ? "Active" : "Inactive"}
            </button>
            <button type="button" className={table.secondary} disabled={!items} onClick={showPreview}>Employee Preview</button>
            <button className={table.primary} disabled={!dirty}>{busy ? "Saving…" : "Save changes"}</button>
          </>}>
          <h1 className="sr-only">Edit Stock Opname form</h1>
          <input className={table.titleInput} aria-label="Form name" required maxLength={100} value={form.name}
            onChange={event => changeForm(previous => ({ ...previous, name: event.target.value }))} placeholder="Form name" />
        </DetailHeading>
        {dirty && <p className={styles.formState}>Unsaved changes</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        {form.sections.map((section, index) => <section key={section.id} className={table.panel + " " + styles.section}
          aria-label={section.name || "Untitled section"}>
          <div className={styles.sectionHeading}>
            <input id={editorId + "-" + section.id} required maxLength={100} aria-label={"Section name " + (index + 1)} value={section.name} placeholder="Section name"
              onChange={event => changeSection(section.id, row => ({ ...row, name: event.target.value }))} />
            <div className={styles.rowActions}>
              {form.sections.length > 1 && <>
                <button className={styles.iconButton} type="button" aria-label={"Move section " + (index + 1) + " up"} disabled={!index}
                  onClick={() => changeForm(previous => ({ ...previous, sections: swap(previous.sections, index, -1) }))}>↑</button>
                <button className={styles.iconButton} type="button" aria-label={"Move section " + (index + 1) + " down"} disabled={index === form.sections.length - 1}
                  onClick={() => changeForm(previous => ({ ...previous, sections: swap(previous.sections, index, 1) }))}>↓</button>
              </>}
              <button type="button" className={table.removeButton} aria-label={"Remove section " + (index + 1)} title="Remove section"
                disabled={form.sections.length <= 1} onClick={() => removeSection(section)}>×</button>
            </div>
          </div>
          <textarea className={styles.instructions} rows={1} maxLength={1000} aria-label={"Instructions for section " + (index + 1)} value={section.note}
            placeholder="Instructions" onChange={event => changeSection(section.id, row => ({ ...row, note: event.target.value }))} />
          <div className={styles.sectionRows}>
            {section.fields.map((field, fieldIndex) => <FormQuestionRow key={field.id} field={field} savedField={savedFields.get(field.id)}
              references={references} inputId={editorId + "-" + field.id} expanded={expanded === field.id}
              index={fieldIndex} total={section.fields.length} onToggle={() => setExpanded(current => current === field.id ? null : field.id)}
              onChange={updated => changeSection(section.id, row => ({ ...row, fields: row.fields.map(value => value.id === field.id ? updated : value) }))}
              onMove={offset => changeSection(section.id, row => ({ ...row, fields: swap(row.fields, fieldIndex, offset) }))}
              onDrop={(source, target) => changeSection(section.id, row => {
                const from = row.fields.findIndex(value => value.id === source);
                const to = row.fields.findIndex(value => value.id === target);
                if (from < 0 || to < 0 || from === to) return row;
                const fields = [...row.fields];
                fields.splice(to, 0, fields.splice(from, 1)[0]);
                return { ...row, fields };
              })}
              onRemove={() => removeQuestion(section.id, field)} />)}
            <button type="button" className={table.addRow} disabled={items >= 200} onClick={() => addQuestion(section.id)}>+ Add new count</button>
          </div>
        </section>)}
        <button type="button" className={table.addRow + " " + styles.addSection} disabled={form.sections.length >= 20} onClick={addSection}>+ Add new section</button>
      </fieldset>
    </form>}
  </div>;
}
