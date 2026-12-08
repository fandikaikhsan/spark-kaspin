"use client";

import { useRef, useState, type FormEvent } from "react";
import type { Store } from "@/lib/stores";
import { COUNTERS } from "@/lib/stock-opname/template";
import { parseFormEntry, type StockForm, type StockQuestion } from "@/lib/stock-opname/forms";
import styles from "./stock-opname.module.css";

type Answers = Record<string, string | boolean>;
const sameQuestion = (a: StockQuestion, b: StockQuestion) => a.id===b.id && a.name===b.name && a.type===b.type && a.uom===b.uom && a.itemId===b.itemId && a.baseId===b.baseId;
export function StockOpnamePage({stores, initialForms, initialError, preview=false, initialFormId}: {
  stores: Store[]; initialForms: StockForm[]; initialError: string | null; preview?: boolean; initialFormId?: string;
}) {
  const [forms,setForms]=useState(initialForms);
  const [form,setForm]=useState<StockForm|null>(initialForms.find(f=>f.id===initialFormId)||null);
  const [storeId,setStoreId]=useState(stores[0]?.id||"");
  const [countedBy,setCountedBy]=useState("");
  const [answers,setAnswers]=useState<Answers>({});
  const [error,setError]=useState(initialError);
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false), [refreshing,setRefreshing]=useState(false), [stale,setStale]=useState(false);
  const [savedId,setSavedId]=useState<string|null>(null);
  const token=useRef<string|null>(null), inFlight=useRef(false);
  const fields=form?.sections.flatMap(s=>s.fields)||[];
  const required=fields.filter(f=>f.required), progressFields=required.length?required:fields;
  const completed=progressFields.filter(field=>field.type==="boolean"?typeof answers[field.id]==="boolean":typeof answers[field.id]==="string" && String(answers[field.id]).trim()!=="" && Number.isFinite(Number(answers[field.id])) && Number(answers[field.id])>=0 && Number(answers[field.id])<=1e12).length;
  const hasAnswers=Object.values(answers).some(value=>typeof value==="boolean" || value.trim()!=="");
  function selectForm(id:string){
    if(hasAnswers && !savedId && !window.confirm("Ganti formulir? Isian yang belum dikirim akan dikosongkan."))return;
    setForm(forms.find(f=>f.id===id)||null);setAnswers({});setSavedId(null);setError(null);setNotice("");setStale(false);token.current=null;
  }
  async function reloadForms(preserveSelection=true){
    setRefreshing(true);setError(null);
    try{
      const response=await fetch("/api/staff/stock-opname/forms",{cache:"no-store"});const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Formulir gagal dimuat.");
      const next=data.forms as StockForm[];setForms(next);
      if(form&&preserveSelection){
        const fresh=next.find(f=>f.id===form.id);
        if(!fresh){setForm({...form,active:false});setStale(true);setError("Formulir ini sudah tidak aktif. Isian tetap di layar; pilih formulir aktif untuk melanjutkan.");return;}
        const oldFields=new Map(fields.map(f=>[f.id,f]));const valid=new Set(fresh.sections.flatMap(s=>s.fields).filter(f=>oldFields.has(f.id)&&sameQuestion(oldFields.get(f.id)!,f)).map(f=>f.id));
        setAnswers(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>valid.has(id))));setForm(fresh);setStale(false);
        setNotice("Formulir dimuat ulang. Isian yang masih sesuai dipertahankan; periksa kembali sebelum Selesai.");
      }
    }catch(error){setError(error instanceof Error?error.message:"Formulir gagal dimuat.");}
    finally{setRefreshing(false);}
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!form || inFlight.current || savedId)return;
    if(preview){setNotice("Preview only — no stock opname was submitted.");return;}
    setError(null);setNotice("");
    try{
      token.current??=crypto.randomUUID();
      const values=Object.fromEntries(fields.map(field=>[field.id,field.type==="boolean"?(typeof answers[field.id]==="boolean"?answers[field.id]:null):typeof answers[field.id]==="string"&&String(answers[field.id]).trim()!==""?Number(answers[field.id]):null]));
      const input=parseFormEntry({id:token.current,storeId,formId:form.id,revision:form.revision,countedBy,answers:values},form);
      inFlight.current=true;setBusy(true);
      const response=await fetch("/api/staff/stock-opname",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
      const data=await response.json().catch(()=>({}));
      if(!response.ok){if(response.status===409 || response.status===404)setStale(true);throw new Error(data.error||"Gagal menyimpan. Isian tetap tersimpan di formulir ini.");}
      setSavedId(data.id);
    }catch(error){setError(error instanceof Error?error.message:"Stock opname gagal disimpan.");}
    finally{inFlight.current=false;setBusy(false);}
  }
  function reset(){setForm(null);setAnswers({});setCountedBy("");setSavedId(null);setError(null);setNotice("");setStale(false);token.current=null;void reloadForms(false);}
  return <div className={styles.backdrop}><main className={`shell ${styles.shell} ${styles.employee} ${preview?styles.previewShell:""}`}>
    {form&&<div className={styles.progress} role="progressbar" aria-label="Kelengkapan stock opname" aria-valuenow={completed} aria-valuemin={0} aria-valuemax={progressFields.length} aria-valuetext={`${completed} dari ${progressFields.length} pertanyaan terisi`}><span style={{width:`${progressFields.length?completed/progressFields.length*100:0}%`}}/></div>}
    <header className={`subpage-header ${styles.header}`}><h1>Stock opname</h1></header>
    <div className={styles.formPicker}><label><span>Formulir *</span><select aria-label="Pilih formulir stock opname" required disabled={busy||Boolean(savedId)||preview} value={forms.some(f=>f.id===form?.id)?form?.id||"":""} onChange={event=>selectForm(event.target.value)}><option value="" disabled>Pilih formulir</option>{forms.filter(f=>f.active||preview).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>{!preview&&<button type="button" className={styles.refresh} onClick={()=>void reloadForms()} disabled={busy||refreshing||Boolean(savedId)}>{refreshing?"Memuat…":"Muat ulang formulir"}</button>}</div>
    {!forms.length&&!initialError&&<p className={styles.empty}>Belum ada formulir aktif. Hubungi pengelola toko.</p>}
    {!stores.length&&<p className="error" role="alert">Toko belum tersedia. Hubungi pengelola toko.</p>}
    {form&&<form onSubmit={event=>void submit(event)} aria-label={`Form stock opname: ${form.name}`} className={styles.form}>
      <fieldset disabled={busy||Boolean(savedId)||!stores.length||refreshing} className={styles.fieldset}>
        <div className={styles.meta}><label><span>Toko *</span><select required value={storeId} onChange={event=>{if(hasAnswers && !window.confirm("Ganti toko untuk isian ini? Pastikan stok yang dihitung sesuai toko yang dipilih."))return;setStoreId(event.target.value);}}><option value="" disabled>Pilih toko</option>{stores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</select></label><label><span>Nama *</span><select required value={countedBy} onChange={event=>setCountedBy(event.target.value)}><option value="" disabled>Pilih nama</option>{COUNTERS.map(name=><option key={name}>{name}</option>)}</select></label><div className={styles.dateNote}><small>Tanggal dan waktu dicatat otomatis saat Selesai.</small></div></div>
        <div className={styles.dynamicSections}>{form.sections.map((section,index)=><section key={section.id} className={`${styles.section} ${section.fields.length>8?styles.manyFields:""}`} aria-labelledby={`section-${section.id}`}><div className={styles.sectionHeading}><span className={styles.number}>{String(index+1).padStart(2,"0")}</span><div><h2 id={`section-${section.id}`}>{section.name}</h2>{section.note&&<p>{section.note}</p>}</div></div><div className={styles.rows}>{section.fields.map(field=>field.type==="boolean"?<div className={styles.row} key={field.id} role="group" aria-labelledby={`question-${field.id}`}><span id={`question-${field.id}`} className={styles.itemName}>{field.name}{field.required&&" *"}{field.note&&<small>{field.note}</small>}</span><div className={styles.choices}>{[true,false].map(value=><label key={String(value)}><input type="radio" name={field.id} required={field.required} checked={answers[field.id]===value} onChange={()=>setAnswers(previous=>({...previous,[field.id]:value}))} aria-label={`${field.name}: ${value?"Ya":"Tidak"}`}/><span>{value?"Ya":"Tidak"}</span></label>)}</div></div>:<label className={styles.row} key={field.id}><span className={styles.itemName}>{field.name}{field.required&&" *"}<small>{field.uom}{field.note&&` · ${field.note}`}</small></span><input type="number" inputMode="decimal" required={field.required} min="0" max="1000000000000" step="any" aria-label={`${field.name} (${field.uom})`} placeholder="—" value={typeof answers[field.id]==="string"?answers[field.id] as string:""} onChange={event=>setAnswers(previous=>({...previous,[field.id]:event.target.value}))}/></label>)}</div></section>)}</div>
      </fieldset>
      {savedId?<div className={styles.receipt} role="status"><div><strong>Stock opname tersimpan.</strong><p>{form.name} · {countedBy} · {stores.find(s=>s.id===storeId)?.name}</p></div><button type="button" onClick={reset}>Isi stock opname baru</button></div>:<div className={styles.actions}><button type="submit" disabled={busy||refreshing||!stores.length||stale||!fields.length}>{busy?"Menyimpan…":"Selesai"}</button></div>}
    </form>}
    {error&&<p className={`error ${styles.entryMessage}`} role="alert">{error}</p>}
    {notice&&<p className={styles.entryMessage} role="status">{notice}</p>}
  </main></div>;
}
