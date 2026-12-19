"use client";
import { useId, useState, type KeyboardEvent } from "react";
import { CatalogueReferenceLink } from "./catalogue-navigation";
import styles from "./product-ingredient-picker.module.css";
export type ProductIngredientOption = { id: string; name: string; typeLabel: string; code: string; unit: string };
export function ProductIngredientPicker({ label, value, options, onChange, placeholder="Search Items or Products…",invalid,error,linkToSelection=false,required=true,keepSelectionWhileSearching=false,inputId }: {
  label: string; value: string; options: ProductIngredientOption[]; onChange(id: string): void; placeholder?:string;
  invalid?:boolean; error?:string; linkToSelection?:boolean; required?:boolean; keepSelectionWhileSearching?:boolean; inputId?:string;
}) {
  const generatedId = useId();
  const id = inputId ?? generatedId;
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = options.find((item) => item.id === value);
  const linked = linkToSelection ? selected : undefined;
  const showStyledSelection = Boolean(selected && query === null && !open);
  const filtered = options.filter((item) => `${item.name} ${item.id} ${item.code} ${item.unit}`.toLowerCase().includes((query || "").toLowerCase())).slice(0, 50);
  function choose(item: ProductIngredientOption) { onChange(item.id); setQuery(null); setOpen(false); }
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault(); setOpen(true);
      setActive((previous) => Math.max(0, Math.min(filtered.length - 1, previous + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && open) { event.preventDefault(); if (filtered[active]) choose(filtered[active]); }
    else if (event.key === "Escape") { setOpen(false); setQuery(null); }
  }
  return <div className={`engineering-combo${linked ? ` ${styles.withLink}` : ""}`} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setOpen(false); setQuery(null); } }}>
    <label className="sr-only" htmlFor={id}>{label}</label>
    <input id={id} role="combobox" required={required} autoComplete="off" aria-label={label} aria-invalid={invalid||undefined} title={error} aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-options`}
      className={showStyledSelection ? styles.selectedInput : undefined}
      aria-activedescendant={open && filtered[active] ? `${id}-option-${active}` : undefined}
      value={query ?? (selected ? `${selected.name} · ${selected.typeLabel}` : "")} placeholder={placeholder}
      onFocus={() => { setOpen(true); setActive(0); }} onClick={() => setOpen(true)} onKeyDown={keyDown}
      onChange={(event) => { setQuery(event.target.value); if (!keepSelectionWhileSearching) onChange(""); setOpen(true); setActive(0); }} />
    {open && <ul className={`engineering-options ${styles.options}`} role="listbox" id={`${id}-options`} aria-label={label}>
      {filtered.map((item, index) => <li id={`${id}-option-${index}`} key={item.id} role="option" aria-selected={value === item.id}
        className={active === index ? "is-active" : ""} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(item)}>
        <span className={styles.optionTitle}><strong title={item.name}>{item.name}</strong><small title={item.code}>{item.code}</small></span>
        <small className={styles.optionDetail}>{item.typeLabel} · {item.unit}</small>
      </li>)}
      {!filtered.length && <li role="presentation">No matching ingredients. Add an Item or Product first.</li>}
    </ul>}
    {showStyledSelection && selected && <span className={styles.selection} aria-hidden="true"><strong>{selected.name}</strong> – {selected.typeLabel}</span>}
    {linked && <CatalogueReferenceLink kind={linked.id.startsWith("item:") ? "item" : "product"} id={linked.code} name={linked.name} className={styles.referenceLink} />}
  </div>;
}
