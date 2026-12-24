"use client";

import {useEffect,useId,useRef,useState,type ReactNode} from "react";
import styles from "./items.module.css";
import bulkStyles from "./catalogue-bulk-actions.module.css";

type Row = {id:string;name:string;isActive?:boolean};
type Action = "archive"|"delete";

export function applyCatalogueChange<T extends Row>(rows:T[],ids:Set<string>,action:Action):T[] {
  return action==="delete"?rows.filter(row=>!ids.has(row.id)):rows.map(row=>ids.has(row.id)?{...row,isActive:false}:row);
}

export function useCatalogueBulkActions({rows,pageRows,queryKey,endpoint,onStart,onApplied,refresh,responseError,deleteOptions,allowArchive=true}:{
  rows:Row[];pageRows:Row[];queryKey:string;endpoint:string;
  onStart:()=>void;
  onApplied:(ids:Set<string>,action:Action)=>void;
  refresh:()=>Promise<unknown>;
  responseError:(response:Response)=>Promise<string>;
  deleteOptions?:(row:Row)=>RequestInit;
  allowArchive?:boolean;
}) {
  const [selection,setSelection]=useState(()=>({queryKey,ids:new Set<string>()}));
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<{summary:string;failures:string[];refreshWarning:boolean}|null>(null);
  if(selection.queryKey!==queryKey)setSelection({queryKey,ids:new Set()});
  const selectedIds=selection.queryKey===queryKey?selection.ids:new Set<string>();
  const selected=rows.filter(row=>selectedIds.has(row.id));
  const selectedOnPage=pageRows.filter(row=>selectedIds.has(row.id)).length;
  const canArchive=allowArchive&&selected.some(row=>row.isActive!==false);

  function toggle(ids:string[],checked:boolean) {
    setSelection(previous=>{
      const next=new Set(previous.queryKey===queryKey?previous.ids:[]);
      for(const id of ids) {
        if(checked)next.add(id);
        else next.delete(id);
      }
      return {queryKey,ids:next};
    });
  }

  async function run(action:Action) {
    const targets=action==="archive"?selected.filter(row=>row.isActive!==false):selected;
    if(busy||!targets.length)return;
    setBusy(true);
    setResult(null);
    onStart();
    const successful=new Set<string>();
    const failures:string[]=[];
    let refreshWarning=false;
    for(const row of targets) {
      try {
        const response=await fetch(`${endpoint}/${encodeURIComponent(row.id)}`,action==="archive"
          ?{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action})}
          :{method:"DELETE",...deleteOptions?.(row)});
        if(!response.ok)throw new Error(await responseError(response));
        successful.add(row.id);
      } catch(error) {
        failures.push(`${row.name}: ${error instanceof Error?error.message:"Request failed"}`);
      }
    }
    if(successful.size) {
      onApplied(successful,action);
      setSelection(previous=>({queryKey:previous.queryKey,ids:new Set([...previous.ids].filter(id=>!successful.has(id)))}));
      try { refreshWarning=(await refresh())===false; } catch { refreshWarning=true; }
    }
    const verb=action==="archive"?"archived":"deleted";
    setResult({summary:`${successful.size} ${verb}${failures.length?` · ${failures.length} could not be ${verb}`:""}.`,failures,refreshWarning});
    setBusy(false);
  }

  return {
    count:selected.length,canArchive,allowArchive,busy,result,run,
    clear:()=>setSelection({queryKey,ids:new Set()}),
    pageCheckbox:{checked:pageRows.length>0&&selectedOnPage===pageRows.length,mixed:selectedOnPage>0&&selectedOnPage<pageRows.length,
      disabled:!pageRows.length,onChange:(checked:boolean)=>toggle(pageRows.map(row=>row.id),checked)},
    rowCheckbox:(row:Row)=>({label:`Select ${row.name}`,checked:selectedIds.has(row.id),onChange:(checked:boolean)=>toggle([row.id],checked)}),
  };
}

export function CatalogueCheckbox({label,checked,mixed=false,disabled,onChange,children}:{
  label:string;checked:boolean;mixed?:boolean;disabled?:boolean;onChange:(checked:boolean)=>void;children:ReactNode;
}) {
  return <div className={bulkStyles.nameCell}>
    <input type="checkbox" aria-label={label} checked={checked} disabled={disabled}
      ref={input=>{if(input)input.indeterminate=mixed;}}
      onClick={event=>event.stopPropagation()} onChange={event=>onChange(event.currentTarget.checked)}/>
    <div>{children}</div>
  </div>;
}

export function CatalogueBulkActions({selection,disabled,deleteDescription="Deletion is permanent. Entries protected by catalogue rules will stay in the catalogue."}:{
  selection:ReturnType<typeof useCatalogueBulkActions>;disabled:boolean;deleteDescription?:string;
}) {
  const {count,canArchive,allowArchive,busy,clear,result,run}=selection;
  const dialog=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  const [confirming,setConfirming]=useState(false);
  useEffect(()=>{if(confirming)dialog.current?.showModal();},[confirming]);

  return <>
    {(count>0||busy)&&<div className={bulkStyles.bar} role="group" aria-label="Selection actions">
      <span role="status">{count} selected{busy&&" · Updating…"}</span>
      {allowArchive&&<button type="button" className={styles.secondary} disabled={disabled||!canArchive} onClick={()=>void run("archive")}>Archive</button>}
      <button type="button" className={styles.deleteButton} disabled={disabled||!count} onClick={()=>setConfirming(true)}>Delete</button>
      <button type="button" className={styles.clearFilters} disabled={disabled||!count} onClick={clear}>Clear selection</button>
    </div>}
    {result&&<div className={result.failures.length?"error":"notice"} role="status">
      {result.summary}{result.refreshWarning&&" Refresh to load the latest catalogue."}
      {result.failures.length>0&&<details><summary>Show entries that could not be updated</summary><ul>{result.failures.map((failure,index)=><li key={index}>{failure}</li>)}</ul></details>}
    </div>}
    {confirming&&<dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onClose={()=>setConfirming(false)}>
      <h2 id={titleId}>Delete {count} selected {count===1?"entry":"entries"}?</h2>
      <p>{deleteDescription}</p>
      <div className={styles.buttons}>
        <button type="button" autoFocus className={styles.secondary} onClick={()=>dialog.current?.close()}>Cancel</button>
        <button type="button" className={styles.deleteButton} disabled={disabled||!count} onClick={()=>{dialog.current?.close();void run("delete");}}>Delete</button>
      </div>
    </dialog>}
  </>;
}
