"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { DetailHeading } from "./detail-heading";
import type { Store } from "@/lib/stores";
import { newSubmissionId } from "@/lib/operations/submission-id";
import { COUNTERS } from "@/lib/stock-opname/template";
import { parseFormEntry, type StockForm, type StockQuestion } from "@/lib/stock-opname/forms";
import table from "./items.module.css";
import styles from "./stock-opname.module.css";

type Answers = Record<string, string | boolean>;
type CountDraft = { id: string; formId: string; revision: number; storeId: string; countedBy: string; answers: Answers; units?: Record<string,string> };

function writeCountDraft(key: string, draft: CountDraft | null) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch { /* The current tab can still submit if browser storage is unavailable. */ }
}

const sameQuestion = (a: StockQuestion, b: StockQuestion) => a.id===b.id && a.name===b.name && a.type===b.type && a.uom===b.uom && a.itemId===b.itemId && a.baseId===b.baseId && a.productId===b.productId && a.unitMode===b.unitMode;
const hasCountingUnit = (field: StockQuestion, unit: string) => field.uom === unit || Boolean(field.countUnits?.includes(unit));
export function StockOpnamePage({stores, initialForms, initialError, preview=false, initialFormId, managerName}: {
  stores: Store[]; initialForms: StockForm[]; initialError: string | null; preview?: boolean; initialFormId?: string; managerName?: string;
}) {
  const [forms,setForms]=useState(initialForms);
  const [form,setForm]=useState<StockForm|null>(initialForms.find(f=>f.id===initialFormId)||null);
  const [storeId,setStoreId]=useState(stores[0]?.id||"");
  const [employeeName,setEmployeeName]=useState("");
  const countedBy=managerName ?? employeeName;
  const [answers,setAnswers]=useState<Answers>({});
  const [units,setUnits]=useState<Record<string,string>>({});
  const [error,setError]=useState(initialError);
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false), [refreshing,setRefreshing]=useState(false), [stale,setStale]=useState(false);
  const [savedId,setSavedId]=useState<string|null>(null);
  const [claim,setClaim]=useState<string|null>(null);
  const [blockedSession,setBlockedSession]=useState<string|null>(null);
  const token=useRef<string|null>(null), inFlight=useRef(false);
  const endpoint = managerName === undefined ? "/api/staff/stock-opname" : "/api/stock-opname";
  const draftKey = `stock-opname-draft:${managerName === undefined ? "employee" : `manager:${managerName}`}`;
  const counting = preview || claim !== null || savedId !== null;
  const fields=form?.sections.flatMap(s=>s.fields)||[];
  const required=fields.filter(f=>f.required), progressFields=required.length?required:fields;
  const completed=progressFields.filter(field=>field.type==="boolean"?typeof answers[field.id]==="boolean":typeof answers[field.id]==="string" && String(answers[field.id]).trim()!=="" && Number.isFinite(Number(answers[field.id])) && Number(answers[field.id])>=0 && Number(answers[field.id])<=1e12).length;
  const hasAnswers=Object.values(answers).some(value=>typeof value==="boolean" || value.trim()!=="");
  useEffect(() => {
    if (preview) return;
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null") as CountDraft | null;
      const initialForm = initialForms.find(candidate => candidate.id === draft?.formId);
      if (!draft || !initialForm || !stores.some(store => store.id === draft.storeId)) return;
      setForm(initialForm);
      setStoreId(draft.storeId);
      setEmployeeName(draft.countedBy);
      setClaim(draft.id);
      token.current = draft.id;
      if (draft.revision === initialForm.revision) {
        const oldUnits = draft.units ?? {};
        const available = new Set(initialForm.sections.flatMap(section => section.fields)
          .filter(field => !oldUnits[field.id] || hasCountingUnit(field, oldUnits[field.id])).map(field => field.id));
        setAnswers(Object.fromEntries(Object.entries(draft.answers).filter(([id]) => available.has(id))));
        setUnits(Object.fromEntries(Object.entries(oldUnits).filter(([id]) => available.has(id))));
      }
      else setNotice("Formulir telah berubah. Periksa pertanyaan dan hitung kembali sebelum mengirim.");
    } catch { /* A draft is optional. */ }
  }, [draftKey, initialForms, preview, stores]);

  useEffect(() => {
    if (!preview && claim && form && !savedId) {
      writeCountDraft(draftKey, { id: claim, formId: form.id, revision: form.revision, storeId, countedBy, answers, units });
    }
  }, [answers, claim, countedBy, draftKey, form, preview, savedId, storeId, units]);

  useEffect(() => {
    if (!claim || savedId) return;
    const controller = new AbortController();
    let checking = false;
    async function checkClaim() {
      if (checking || inFlight.current) return;
      checking = true;
      try {
        const response = await fetch(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "status", id: claim }), signal: controller.signal,
        });
        if (!response.ok) return;
        const { state } = await response.json();
        if (controller.signal.aborted || inFlight.current || state === "active") return;
        writeCountDraft(draftKey, null);
        token.current = null;
        setClaim(null);
        if (state === "submitted") setSavedId(claim);
        else {
          setAnswers({});
          setUnits({});
          setError("Sesi hitung sudah ditutup. Mulai hitung baru.");
        }
      } catch { /* Keep the draft available through a network interruption. */ }
      finally { checking = false; }
    }
    void checkClaim();
    const interval = window.setInterval(() => void checkClaim(), 30_000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, [claim, draftKey, endpoint, savedId]);

  function clearClaim() {
    writeCountDraft(draftKey, null);
    setClaim(null);
    setBlockedSession(null);
    token.current = null;
  }

  function clearSelectionError() {
    token.current = null;
    setBlockedSession(null);
    setError(null);
  }

  function selectForm(id:string){
    if(hasAnswers && !savedId && !window.confirm("Ganti formulir? Isian yang belum dikirim akan dikosongkan."))return;
    setForm(forms.find(f=>f.id===id)||null);setAnswers({});setUnits({});setSavedId(null);setNotice("");setStale(false);clearSelectionError();
  }

  async function post(body: object) {
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  }

  async function startCount() {
    if (!form || !storeId || !countedBy || inFlight.current || claim) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setBlockedSession(null);
    setNotice("");
    try {
      const id = token.current ??= newSubmissionId();
      const { response, data } = await post({ action: "start", id, storeId, formId: form.id, revision: form.revision, countedBy });
      if (!response.ok) {
        if (response.status === 409 && data.owner) setBlockedSession(data.sessionId ?? null);
        else if (response.status === 409) setStale(true);
        else if (response.status === 410) token.current = null;
        throw new Error(data.error || "Stock opname gagal dimulai.");
      }
      setClaim(id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Stock opname gagal dimulai.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function closeCount(id: string, abandon = false) {
    if (inFlight.current || !window.confirm("Tutup hitungan ini? Isian yang belum dikirim akan dikosongkan.")) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const { response, data } = await post({ action: abandon ? "abandon" : "cancel", id });
      if (!response.ok) throw new Error(data.error || "Sesi hitung gagal ditutup.");
      clearClaim();
      setAnswers({});
      setUnits({});
      setNotice("Hitungan ditutup. Formulir siap digunakan kembali.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sesi hitung gagal ditutup.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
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
        const oldFields=new Map(fields.map(f=>[f.id,f]));
        const valid=new Set(fresh.sections.flatMap(s=>s.fields).filter(f=>oldFields.has(f.id)&&sameQuestion(oldFields.get(f.id)!,f)
          && (!units[f.id] || hasCountingUnit(f, units[f.id]))).map(f=>f.id));
        setAnswers(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>valid.has(id))));
        setUnits(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>valid.has(id))));
        setForm(fresh);setStale(false);
        setNotice("Formulir dimuat ulang. Isian yang masih sesuai dipertahankan; periksa kembali sebelum Selesai.");
      }
    }catch(error){setError(error instanceof Error?error.message:"Formulir gagal dimuat.");}
    finally{setRefreshing(false);}
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!form || inFlight.current || savedId)return;
    if(preview){setNotice("Preview only — no stock opname was submitted.");return;}
    if(!claim)return;
    setError(null);setNotice("");
    try{
      const values=Object.fromEntries(fields.map(field=>{
        const answer=answers[field.id];
        if(field.type==="boolean")return [field.id,typeof answer==="boolean"?answer:null];
        if(typeof answer!=="string"||!answer.trim())return [field.id,null];
        return [field.id,field.unitMode==="choice"
          ? {quantity:Number(answer),unit:units[field.id]||field.uom} : Number(answer)];
      }));
      const input=parseFormEntry({id:claim,storeId,formId:form.id,revision:form.revision,countedBy,answers:values},form,managerName);
      inFlight.current=true;setBusy(true);
      const { response, data } = await post(input);
      if(!response.ok){
        if(response.status===409 || response.status===404)setStale(true);
        if(response.status===410){clearClaim();setAnswers({});setUnits({});}
        throw new Error(data.error||"Gagal menyimpan. Isian tetap tersimpan di formulir ini.");
      }
      setSavedId(data.id);
      clearClaim();
    }catch(error){setError(error instanceof Error?error.message:"Stock opname gagal disimpan.");}
    finally{inFlight.current=false;setBusy(false);}
  }
  function reset(){setForm(null);setAnswers({});setUnits({});setEmployeeName("");setSavedId(null);setError(null);setNotice("");setStale(false);token.current=null;void reloadForms(false);}
  const parent = { label: "Stock Opname", destination: { href: `/stock-opname?store=${encodeURIComponent(storeId)}` } };
  return <div className={styles.backdrop}><main className={`shell ${styles.shell} ${styles.employee} ${preview?styles.previewShell:""}`}>
    {form&&counting&&<div className={styles.progress} role="progressbar" aria-label="Kelengkapan stock opname" aria-valuenow={completed} aria-valuemin={0} aria-valuemax={progressFields.length} aria-valuetext={`${completed} dari ${progressFields.length} pertanyaan terisi`}><span style={{width:`${progressFields.length?completed/progressFields.length*100:0}%`}}/></div>}
    {managerName !== undefined
      ? <DetailHeading section="Inventory" parents={[parent]} back={parent} disabled={busy} className={table.detailTitleCard}><h1>New Stock Opname</h1></DetailHeading>
      : <header className={`subpage-header ${styles.header}`}><h1>Stock Opname</h1></header>}
    <div className={styles.formPicker}><label><span>Formulir</span><select aria-label="Pilih formulir stock opname" required disabled={busy||counting} value={forms.some(f=>f.id===form?.id)?form?.id||"":""} onChange={event=>selectForm(event.target.value)}><option value="" disabled>Pilih formulir</option>{forms.filter(f=>f.active||preview).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>{!preview&&<button type="button" className={styles.refresh} onClick={()=>void reloadForms()} disabled={busy||refreshing||Boolean(savedId)}>{refreshing?"Memuat…":"Muat ulang formulir"}</button>}</div>
    {!forms.length&&!initialError&&<p className={styles.empty}>Belum ada formulir aktif. Hubungi pengelola toko.</p>}
    {!stores.length&&<p className="error" role="alert">Toko belum tersedia. Hubungi pengelola toko.</p>}
    {form&&<form onSubmit={event=>void submit(event)} aria-label={`Form stock opname: ${form.name}`} className={styles.form}>
      <fieldset disabled={busy||Boolean(savedId)||!stores.length||refreshing} className={styles.fieldset}>
        <div className={styles.meta}>
          <label><span>Toko</span><select required disabled={Boolean(claim)} value={storeId} onChange={event=>{setStoreId(event.target.value);clearSelectionError();}}><option value="" disabled>Pilih toko</option>{stores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</select></label>
          <label><span>Nama</span>{managerName !== undefined ? <input value={managerName} readOnly /> : <select required disabled={Boolean(claim)} value={countedBy} onChange={event=>{setEmployeeName(event.target.value);clearSelectionError();}}><option value="" disabled>Pilih nama</option>{COUNTERS.map(name=><option key={name}>{name}</option>)}</select>}</label>
          <div className={styles.dateNote}>
            {claim && <button type="button" className={styles.sessionCancel} onClick={()=>void closeCount(claim)}>Batalkan hitungan</button>}
            {counting && <small>Tanggal dan waktu dicatat otomatis saat Selesai.</small>}
          </div>
        </div>
        {!counting && <div className={styles.actions}>
          {blockedSession && <button className={styles.sessionCancel} type="button" onClick={()=>void closeCount(blockedSession,true)}>Tutup hitungan yang aktif</button>}
          <button type="button" disabled={busy||refreshing||!countedBy||!storeId||stale||!fields.length} onClick={()=>void startCount()}>{busy?"Memproses…":"Mulai Hitung"}</button>
        </div>}
        {counting &&
          <div className={styles.dynamicSections}>
            {form.sections.map((section,index) => <section key={section.id}
              className={`${styles.section} ${section.fields.length>8?styles.manyFields:""}`} aria-labelledby={`section-${section.id}`}>
              <div className={styles.sectionHeading}>
                <span className={styles.number}>{String(index+1).padStart(2,"0")}</span>
                <div><h2 id={`section-${section.id}`}>{section.name}</h2>{section.note&&<p>{section.note}</p>}</div>
              </div>
              <div className={styles.rows}>
                {section.fields.map(field => {
                  const unit=units[field.id]||field.uom;
                  const choices=[...new Set([...(field.uom ? [field.uom] : []), ...(field.countUnits ?? [])])];
                  const chooseUnit=field.unitMode==="choice"&&choices.length>1;
                  return <div className={styles.row} key={field.id} role="group" aria-labelledby={`question-${field.id}`}>
                    <span id={`question-${field.id}`} className={styles.itemName}>{field.name}
                      {(unit || field.note) && <small>{[unit,field.note].filter(Boolean).join(" · ")}</small>}
                    </span>
                    {field.type==="boolean" ? <div className={styles.choices}>
                      {[true,false].map(value => <label key={String(value)}>
                        <input type="radio" name={field.id} required={field.required} checked={answers[field.id]===value}
                          onChange={()=>setAnswers(previous=>({...previous,[field.id]:value}))} aria-label={`${field.name}: ${value?"Ya":"Tidak"}`} />
                        <span>{value?"Ya":"Tidak"}</span>
                      </label>)}
                    </div> : <div className={`${styles.countEntry} ${chooseUnit ? styles.withUnit : ""}`}>
                      <input type="number" inputMode="decimal" required={field.required} min="0" max="1000000000000" step="any"
                        aria-label={`${field.name} (${unit})`} placeholder="—"
                        value={typeof answers[field.id]==="string"?answers[field.id] as string:""}
                        onChange={event=>setAnswers(previous=>({...previous,[field.id]:event.target.value}))} />
                      {chooseUnit && <select aria-label={`Satuan ${field.name}`} value={unit||""} onChange={event=>{
                        const next=event.target.value;
                        setUnits(previous=>({...previous,[field.id]:next}));
                        setAnswers(previous=>({...previous,[field.id]:""}));
                      }}>
                        {choices.map(choice=><option key={choice} value={choice}>{choice}</option>)}
                      </select>}
                    </div>}
                  </div>;
                })}
              </div>
            </section>)}
          </div>
        }
      </fieldset>
      {savedId?<div className={styles.receipt} role="status"><div><strong>Stock opname tersimpan.</strong><p>{form.name} · {countedBy} · {stores.find(s=>s.id===storeId)?.name}</p></div><button type="button" onClick={reset}>Isi stock opname baru</button></div>:counting&&<div className={styles.actions}><button type="submit" disabled={busy||refreshing||!stores.length||stale||!fields.length}>{busy?"Menyimpan…":"Selesai"}</button></div>}
    </form>}
    {error&&<p className={`error ${styles.entryMessage}`} role="alert">{error}</p>}
    {notice&&<p className={styles.entryMessage} role="status">{notice}</p>}
  </main></div>;
}
