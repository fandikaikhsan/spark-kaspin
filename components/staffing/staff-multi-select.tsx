"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Staff } from "@/lib/staffing/model";

type Person = Pick<Staff, "id" | "full_name" | "active">;
export function StaffMultiSelect({ label, staff, value, onChange, disabled = false, maxChips = 6, required = false }: {
  label: string; staff: Person[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean; maxChips?: number; required?: boolean;
}) {
  const id = useId(), root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [active, setActive] = useState(0);
  const filtered = staff.filter(person => person.full_name.toLocaleLowerCase("id-ID").includes(query.trim().toLocaleLowerCase("id-ID")));
  const index = Math.min(active, Math.max(0, filtered.length - 1));
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside); return () => document.removeEventListener("pointerdown", outside);
  }, []);
  useEffect(() => { if (open) root.current?.querySelector(`[data-option-index="${index}"]`)?.scrollIntoView({ block: "nearest" }); }, [open, index]);
  function choose(personId: string) {
    if (disabled || input.current?.matches(":disabled")) return;
    onChange(value.includes(personId) ? value.filter(v => v !== personId) : [...value, personId]);
    setQuery(""); setActive(0); input.current?.focus();
  }
  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); setActive(open ? Math.max(0, Math.min(filtered.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))) : 0); }
    else if (open && (event.key === "Home" || event.key === "End")) { event.preventDefault(); setActive(event.key === "Home" ? 0 : Math.max(0, filtered.length - 1)); }
    else if (event.key === "Enter") { event.preventDefault(); if (open && filtered[index]) choose(filtered[index].id); else setOpen(true); }
    else if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
    else if (event.key === "Backspace" && !query && value.length) { onChange(value.slice(0, -1)); }
  }
  return <div className="staff-multi-select" ref={root} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
    <label htmlFor={id}>{label}</label>
    {!!value.length && <div className="staff-selected-chips" aria-label={`${label} terpilih`}>{value.slice(0, maxChips).map(personId => {
      const person = staff.find(s => s.id === personId), name = person?.full_name || "Staff tidak tersedia";
      return <span key={personId}>{name}<button type="button" disabled={disabled} aria-label={`Hapus ${name}`} onClick={() => onChange(value.filter(v => v !== personId))}>×</button></span>;
    })}{value.length > maxChips && <button className="staff-more-selected" type="button" disabled={disabled} onClick={() => { setQuery(""); setOpen(true); input.current?.focus(); }}>+{value.length - maxChips} lainnya</button>}</div>}
    <div className="staff-search-control"><input ref={input} id={id} type="text" role="combobox" autoComplete="off" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-options`} aria-activedescendant={open && filtered[index] ? `${id}-option-${index}` : undefined} aria-required={required} value={query} disabled={disabled} placeholder="Cari nama staff…" onFocus={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true); }} onKeyDown={keyboard} /><button type="button" tabIndex={-1} aria-label={open ? `Tutup ${label}` : `Pilih ${label}`} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => { const next = !open; input.current?.focus(); setOpen(next); }}><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true"><path d="m5 8 5 5 5-5" /></svg></button></div>
    {open && <div className="staff-select-popup"><div id={`${id}-options`} role="listbox" aria-label={label} aria-multiselectable="true">{filtered.map((person, i) => <div role="option" aria-selected={value.includes(person.id)} id={`${id}-option-${i}`} key={person.id} data-option-index={i} className={i === index ? "is-active" : ""} onMouseDown={event => event.preventDefault()} onMouseMove={() => setActive(i)} onClick={() => choose(person.id)}><span className="staff-option-check" aria-hidden="true">{value.includes(person.id) ? "✓" : ""}</span><span>{person.full_name}{!person.active && <small>Nonaktif</small>}</span></div>)}</div>{!filtered.length && <p role="status">Nama staff tidak ditemukan.</p>}</div>}
    <span className="ops-sr-only" role="status" aria-live="polite">{value.length} staff dipilih.</span>
  </div>;
}
