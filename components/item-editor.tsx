"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BASE_UNITS, itemCost, itemUnits, parseItemInput, parseItemId, purchaseReferenceCost, standardConversion, unitConversion, type Item, type ItemInput } from "@/lib/items/model";
import type { Category } from "@/lib/products/model";
import { CatalogueUsedIn } from "./catalogue-used-in";
import { CatalogueBreadcrumb } from "./catalogue-navigation";
import styles from "./items.module.css";
import recipe from "./recipe-products.module.css";
import {decimal,numericText,withConversion,useEditorErrors,inspectField,type UnitDraft,type FieldErrors} from "./catalogue-editor-fields";

type PurchaseDraft = { key:string; supplier:string; unitKey:string; quantity:string; price:string };

export function Lock(){return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/></svg>;}
export function Help({label,children}:{label:string;children:ReactNode}) {
  const id=useId(),anchor=useRef<HTMLSpanElement>(null),[position,setPosition]=useState({left:0,width:220});
  function place(){
    const rect=anchor.current?.getBoundingClientRect();if(!rect)return;
    const width=Math.min(220,window.innerWidth-24);
    setPosition({left:Math.max(12,Math.min(rect.left-12,window.innerWidth-width-12))-rect.left,width});
  }
  return <span ref={anchor} className={styles.help} onPointerEnter={place} onFocusCapture={place}><button type="button" aria-label={"About "+label} aria-describedby={id}>?</button><span role="tooltip" id={id} style={{...position,maxWidth:"calc(100vw - 24px)"}}>{children}</span></span>;
}
export function Actions({label,children}:{label:string;children:ReactNode}) {
  const ref=useRef<HTMLDetailsElement>(null),[position,setPosition]=useState({left:0,top:0});
  useEffect(()=>{
    const close=(event:Event)=>{if(!ref.current?.contains(event.target as Node))ref.current?.removeAttribute("open");};
    window.addEventListener("pointerdown",close);window.addEventListener("scroll",close,true);window.addEventListener("resize",close);
    return ()=>{window.removeEventListener("pointerdown",close);window.removeEventListener("scroll",close,true);window.removeEventListener("resize",close);};
  },[]);
  return <details ref={ref} className={styles.actions} onToggle={event=>{if(event.currentTarget.open){const rect=event.currentTarget.querySelector("summary")!.getBoundingClientRect();setPosition({left:Math.max(8,Math.min(innerWidth-166,rect.right-156)),top:innerHeight-rect.bottom<155?Math.max(8,rect.top-145):rect.bottom+4});}}}
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))event.currentTarget.open=false;}}
    onKeyDown={event=>{if(event.key==="Escape"){event.currentTarget.open=false;event.currentTarget.querySelector("summary")?.focus();}}}>
    <summary aria-label={label} title={label}>···</summary><div className={styles.actionMenu} style={position} onClick={event=>{const button=(event.target as HTMLElement).closest("button");if(button&&!button.disabled)ref.current?.removeAttribute("open");}}>{children}</div>
  </details>;
}

export function ItemForm({existing,duplicate,categories,onCategory,busy,onCancel,onSave,onDuplicate,onArchive,onDelete}:{existing:Item|null;duplicate?:Item|null;categories:Category[];onCategory:(category:Category)=>void;busy:boolean;onCancel:()=>void;onSave:(input:ItemInput)=>Promise<void>;onDuplicate?:()=>void;onArchive?:()=>void;onDelete?:()=>void}) {
  const source=existing||duplicate,formId=useId(),fields=useEditorErrors();
  const nextDraftKey=useRef(0);
  const [name,setName]=useState(source?source.name+(duplicate?" (copy)":""):"");
  const [id,setId]=useState(existing?.id||"");
  const [category,setCategory]=useState(source?.categoryId??"");
  const [categoryName,setCategoryName]=useState("");
  const [creatingCategory,setCreatingCategory]=useState(false);
  const [savingCategory,setSavingCategory]=useState(false);
  const [notes,setNotes]=useState(source?.notes??source?.supplier??"");
  const [main,setMain]=useState(source?.baseUom||"g");
  const [units,setUnits]=useState<UnitDraft[]>(()=>(source?itemUnits(source):[{name:"g",conversion:1,isActive:true,isMain:true}]).map((unit,index)=>({
    ...unit,...(duplicate?{id:undefined,used:false}:{}),key:unit.id||"unit-"+index,conversion:numericText(unit.conversion),inverse:unit.conversion<1,amount:numericText(unit.conversion<1?1/unit.conversion:unit.conversion),isMain:unit.isMain??unit.name.toLowerCase()===(source?.baseUom||"g").toLowerCase(),
  })));
  const [purchasing,setPurchasing]=useState<PurchaseDraft[]>(()=> (source?.purchasing||[]).map((row,index)=>({key:"purchase-"+index,supplier:row.supplier,unitKey:units.find(unit=>unit.name===row.unitName)?.key||"",quantity:numericText(row.quantity),price:moneyText(row.price)})));
  const [manualCost,setManualCost]=useState(()=>source?numericText(itemCost(source).unitCost):"");
  const [costDraft,setCostDraft]=useState<string|null>(null);
  const [error,setError]=useState<string|null>(null),[showArchived,setShowArchived]=useState(false);
  const locked=Boolean(existing?.mainUnitLocked),secondaryUnits=units.filter(unit=>!unit.isMain&&(unit.isActive||showArchived));
  function unitValues(){return units.map(unit=>({...(unit.id?{id:unit.id}:{}),name:unit.isMain?main:unit.name,conversion:decimal(unit.conversion,"unit conversion"),isActive:unit.isActive}));}
  function purchaseValues(){return purchasing.map(row=>({supplier:row.supplier,unitName:units.find(unit=>unit.key===row.unitKey)?.name||"",quantity:decimal(row.quantity,"purchase quantity"),price:decimal(row.price,"purchase price",true)}));}
  const firstPurchase=purchasing[0];
  const purchaseUnit=units.find(unit=>unit.key===firstPurchase?.unitKey);
  let cost:number|null=null;
  try{
    cost=firstPurchase?purchaseReferenceCost({supplier:firstPurchase.supplier,unitName:purchaseUnit?.name||"",quantity:decimal(firstPurchase.quantity,"purchase quantity"),price:decimal(firstPurchase.price,"purchase price",true)},purchaseUnit?[{...purchaseUnit,conversion:decimal(purchaseUnit.conversion,"unit conversion")}]:[]):decimal(manualCost,"cost",true);
  }catch{}
  function totalForCost(value:string){
    const unitCost=decimal(value,"cost",true);
    const quantity=decimal(firstPurchase?.quantity||"","first purchase quantity");
    const conversion=decimal(purchaseUnit?.conversion||"","first purchase unit conversion");
    return decimal(numericText(unitCost*quantity*conversion),"first purchase price",true);
  }
  function changeCost(value:string){
    if(!firstPurchase){setManualCost(value);return;}
    setCostDraft(value);
    try{
      const price=numericText(totalForCost(value));
      setPurchasing(previous=>previous.map((row,index)=>index===0?{...row,price}:row));
    }catch{}
  }
  function finishCostEdit(){
    if(costDraft===null)return;
    try{totalForCost(costDraft);setCostDraft(null);}catch{}
  }
  function changeMain(value:string){setMain(value);fields.clear("Main unit");setUnits(previous=>previous.map(unit=>{
    if(unit.isMain)return withConversion({...unit,name:value},"1");
    const factor=standardConversion(unit.name,value,true);
    return withConversion(unit,factor===null?"":numericText(factor));
  }));}
  function changeUnit(key:string,patch:Partial<UnitDraft>){setUnits(previous=>previous.map(unit=>unit.key===key?{...unit,...patch}:unit));setError(null);}
  function changeUnitAmount(unit:UnitDraft,value:string){let conversion="";try{conversion=numericText(unitConversion(decimal(value,"unit conversion"),unit.inverse));}catch{}changeUnit(unit.key,{amount:value,conversion});}
  function addUnit(){const key="draft-"+nextDraftKey.current++;setUnits(previous=>[...previous,{key,name:"",conversion:"",amount:"",inverse:false,isActive:true}]);requestAnimationFrame(()=>document.getElementById(formId+"-unit-"+key)?.focus());}
  function addPricing(){
    const key="draft-"+nextDraftKey.current++;
    setPurchasing(previous=>[...previous,{key,supplier:"",unitKey:units.find(unit=>unit.isMain)?.key||"",quantity:"1",price:previous.length||cost===null?"":numericText(cost)}]);
    fields.clear("Cost");
  }
  function changePurchase(key:string,patch:Partial<PurchaseDraft>){if(key===firstPurchase?.key&&(patch.quantity!==undefined||patch.unitKey!==undefined||patch.price!==undefined))setCostDraft(null);setPurchasing(previous=>previous.map(row=>row.key===key?{...row,...patch}:row));setError(null);}
  function removePricing(key:string){
    if(key===firstPurchase?.key)setCostDraft(null);
    if(purchasing.length===1&&cost!==null)setManualCost(numericText(cost));
    setPurchasing(previous=>previous.filter(row=>row.key!==key));fields.clear();
  }
  function removeUnit(unit:UnitDraft){
    if(purchasing.some(row=>row.unitKey===unit.key)){setError("Change or remove this unit's purchasing references before deleting it.");return;}
    setUnits(previous=>previous.filter(row=>row.key!==unit.key));fields.clear();
  }
  async function createCategory(){
    if(savingCategory||!categoryName.trim())return;
    setSavingCategory(true);setError(null);
    try {
      const response=await fetch("/api/categories?scope=item",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:categoryName}),
      });
      const body=await response.json();
      if(!response.ok)throw new Error(body.error||"Could not create Item category");
      onCategory(body.category);setCategory(body.category.id);setCategoryName("");setCreatingCategory(false);
    }catch(error){setError(error instanceof Error?error.message:"Could not create Item category");}
    finally{setSavingCategory(false);}
  }
  function validate(){
    const errors:FieldErrors={};
    inspectField(errors,"Item name",()=>{if(!name.trim())throw Error("Enter an Item name.");});
    inspectField(errors,"Item ID",()=>{if(id.trim())parseItemId(id.trim());});
    inspectField(errors,"Main unit",()=>{if(!main.trim())throw Error("Enter a Main Unit.");});
    const names=new Set([main.trim().toLowerCase(),...units.filter(unit=>!unit.isMain&&!unit.isActive&&!showArchived).map(unit=>unit.name.trim().toLowerCase())]);
    secondaryUnits.forEach((unit,index)=>{
      inspectField(errors,"Unit "+(index+1)+" name",()=>{if(!unit.name.trim()||names.has(unit.name.trim().toLowerCase()))throw Error("Enter a unique unit name.");names.add(unit.name.trim().toLowerCase());});
      inspectField(errors,"Unit "+(index+1)+" conversion",()=>{const value=decimal(unit.conversion,"unit conversion"),expected=standardConversion(unit.name,main,true);unitConversion(value);if(expected!==null&&value!==expected)throw Error("1 "+unit.name+" must equal "+expected+" "+main+".");});
    });
    if(!firstPurchase)inspectField(errors,"Cost",()=>decimal(manualCost,"cost",true));
    if(costDraft!==null)inspectField(errors,"Cost",()=>totalForCost(costDraft));
    purchasing.forEach((row,index)=>{
      inspectField(errors,"Purchase unit "+(index+1),()=>{if(!units.some(unit=>unit.key===row.unitKey&&unit.name.trim()))throw Error("Choose a purchasing unit.");});
      inspectField(errors,"Purchase quantity "+(index+1),()=>decimal(row.quantity,"purchase quantity"));
      inspectField(errors,"Purchase price "+(index+1),()=>decimal(row.price,"purchase price",true));
    });
    if(cost===null&&!Object.keys(errors).length)errors.Cost="Check the first purchasing row and its conversion.";
    return errors;
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(savingCategory)return;setError(null);const form=event.currentTarget,errors=validate();
    if(Object.keys(errors).length){fields.show(form,errors);setError(Object.values(errors)[0]);return;}
    try{await onSave(parseItemInput({id,name,categoryId:category||null,notes,baseUom:main,cost:cost!,updatedAt:existing?.updatedAt,units:unitValues(),purchasing:purchaseValues()}));}
    catch(error){const message=error instanceof Error?error.message:"Could not save item";setError(message);if(/ID.*exist|ID must/i.test(message))fields.show(form,{"Item ID":message});else if(/category/i.test(message))fields.show(form,{"Item category":message});}
  }
  return <form noValidate aria-busy={busy} className={styles.editor+" "+recipe.productEditor} aria-label={existing?"Edit "+existing.name:"Create item"}
    onChange={event=>{
      const label=(event.target as HTMLElement).getAttribute("aria-label");
      if(label&&fields.errors[label])fields.clear(label);
      if(error)setError(null);
    }} onSubmit={event=>void submit(event)}><fieldset disabled={busy}>
    <CatalogueBreadcrumb kind="item" disabled={busy} onList={onCancel} actions={<>
      <button type="button" className={styles.secondary} onClick={onCancel}>Cancel</button><button type="submit" disabled={savingCategory} className={styles.primary}>{busy?<><span className={styles.spinner}/>Saving...</>:"Save"}</button>
        {existing&&<Actions label="Item actions"><button type="button" onClick={onDuplicate}>Duplicate</button><button type="button" onClick={onArchive}>{existing.isActive===false?"Restore":"Archive"}</button><button type="button" className={styles.danger} disabled={existing.canDelete===false} title={existing.canDelete===false?"This item has been used. Archive it instead.":undefined} onClick={onDelete}>Delete</button></Actions>}
    </>}>
      <input className={styles.titleInput} aria-label="Item name" {...fields.props("Item name")} autoFocus required maxLength={200} placeholder="Item name" value={name} onChange={event=>setName(event.target.value)}/>
    </CatalogueBreadcrumb>
    {existing?.isActive===false&&<p className={styles.archiveNotice}>Archived</p>}
    <div className={styles.topGrid}>
      <section className={styles.panel} aria-label="Item details"><div className={styles.detailFields}>
        <label className={styles.field+" "+recipe.inlineField}><span>ID</span><input aria-label="Item ID" {...fields.props("Item ID")} maxLength={80} readOnly={Boolean(existing)} placeholder="Auto-generated if blank" value={id} onChange={event=>setId(event.target.value)}/></label>
        <div className={styles.field+" "+recipe.inlineField}>
          <label htmlFor={formId+"-category"}>Category</label>
          <div>
            <select id={formId+"-category"} aria-label="Item category" {...fields.props("Item category")} value={category} onChange={event=>{
              if(event.target.value==="new"){setCreatingCategory(true);return;}
              setCategory(event.target.value);setCreatingCategory(false);
            }}>
              <option value="">No category</option>
              {categories.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}
              <option value="new">+ New category</option>
            </select>
            {creatingCategory&&<div className={recipe.categoryCreate}>
              <input aria-label="New category name" placeholder="Category name" maxLength={200} value={categoryName} onChange={event=>setCategoryName(event.target.value)} onKeyDown={event=>{
                if(event.key==="Enter"){event.preventDefault();void createCategory();}
              }}/>
              <button type="button" className={styles.secondary} disabled={savingCategory||!categoryName.trim()} onClick={()=>void createCategory()}>{savingCategory?"Adding…":"Add"}</button>
              <button type="button" className={styles.removeButton} aria-label="Cancel category creation" disabled={savingCategory} onClick={()=>setCreatingCategory(false)}>×</button>
            </div>}
          </div>
        </div>
        <div className={styles.field+" "+recipe.inlineField}><div className={styles.fieldLabel}><label htmlFor={formId+"-main"}>Main Unit</label><Help label="Main Unit">All quantities and costs use this unit. Fixed after the item is used.</Help></div><div className={styles.mainInput}><input id={formId+"-main"} aria-label="Main unit" {...fields.props("Main unit")} required maxLength={80} list={formId+"-units"} readOnly={locked} value={main} onChange={event=>changeMain(event.target.value)}/>{locked&&<Lock/>}</div></div>
        <datalist id={formId+"-units"}>{BASE_UNITS.map(unit=><option key={unit} value={unit}/>)}</datalist>
        <div className={styles.field+" "+recipe.inlineField}><div className={styles.fieldLabel}><label htmlFor={formId+"-cost"}>Cost</label><Help label="Cost">Cost per Main Unit. If there is a purchasing reference, editing Cost updates the total price on the first row. Editing that row recalculates Cost.</Help></div><div className={styles.inlineInput}><span>Rp</span><input id={formId+"-cost"} aria-label="Cost" {...fields.props("Cost")} type="text" inputMode="decimal" value={firstPurchase?costDraft??(cost===null?"":moneyText(cost)):manualCost} onChange={event=>changeCost(event.target.value)} onBlur={finishCostEdit}/><span>/ {main||"unit"}</span></div></div>
      </div></section>
      <section className={styles.panel} aria-label="Units and conversions"><div className={styles.sectionHeading}><h2>Units &amp; Conversions</h2></div>
        {units.some(unit=>!unit.isActive)&&<label className={styles.checkbox}><input type="checkbox" checked={showArchived} onChange={event=>setShowArchived(event.target.checked)}/> Archived units</label>}
        <table className={styles.unitsTable+" "+recipe.conversions}><thead><tr><th>Unit Name</th><th>Conversion</th></tr></thead><tbody>{secondaryUnits.map((unit,index)=><tr key={unit.key} className={!unit.isActive?styles.archivedRow:undefined}>
          <td><input id={formId+"-unit-"+unit.key} aria-label={"Unit "+(index+1)+" name"} {...fields.props("Unit "+(index+1)+" name")} required maxLength={80} readOnly={unit.used} value={unit.name} placeholder="e.g. Renceng" onChange={event=>changeUnit(unit.key,{name:event.target.value})}/>{!unit.isActive&&<small>Archived</small>}</td>
          <td><div className={recipe.unitRelation}><select aria-label={"Unit "+(index+1)+" relation"} value={unit.inverse?"inverse":"direct"} onChange={event=>changeUnit(unit.key,withConversion({...unit,inverse:event.target.value==="inverse"},unit.conversion))}><option value="direct">1 {unit.name||"unit"} =</option><option value="inverse">1 {main||"main unit"} =</option></select><input aria-label={"Unit "+(index+1)+" conversion"} {...fields.props("Unit "+(index+1)+" conversion")} required type="text" inputMode="decimal" readOnly={unit.used} value={unit.amount} onChange={event=>changeUnitAmount(unit,event.target.value)}/><span>{unit.inverse?unit.name||"unit":main}</span><Actions label={"Actions for "+(unit.name||"new unit")}><button type="button" onClick={()=>changeUnit(unit.key,{isActive:!unit.isActive})}>{unit.isActive?"Archive":"Restore"}</button><button type="button" className={styles.danger} disabled={unit.used} title={unit.used?"Used units are fixed. Archive instead.":undefined} onClick={()=>removeUnit(unit)}>Delete</button></Actions></div></td>
        </tr>)}</tbody></table>
        <button type="button" className={styles.addRow} aria-label="Add unit" disabled={units.length>=100} onClick={addUnit}>+ Add new unit</button>
      </section>
    </div>
    <section className={styles.panel} aria-label="Purchasing"><div className={styles.sectionHeading}><h2>Purchasing</h2></div>
      <div className={styles.purchaseWrap}><table className={styles.purchaseTable}><thead><tr><th>Supplier</th><th>Unit</th><th>Qty</th><th>Price</th></tr></thead><tbody>{purchasing.map((row,index)=><tr key={row.key}>
        <td><input aria-label={"Supplier "+(index+1)} maxLength={1000} placeholder="Supplier / place" value={row.supplier} onChange={event=>changePurchase(row.key,{supplier:event.target.value})}/></td>
        <td><select aria-label={"Purchase unit "+(index+1)} {...fields.props("Purchase unit "+(index+1))} required value={row.unitKey} onChange={event=>changePurchase(row.key,{unitKey:event.target.value})}><option value="" disabled>Select unit</option>{units.filter(unit=>unit.isActive||unit.key===row.unitKey).map(unit=><option key={unit.key} value={unit.key} disabled={!unit.name.trim()}>{unit.isMain?main:unit.name}{!unit.isActive?" (archived)":""}</option>)}</select></td>
        <td><input aria-label={"Purchase quantity "+(index+1)} {...fields.props("Purchase quantity "+(index+1))} required type="text" inputMode="decimal" autoComplete="off" value={row.quantity} onChange={event=>changePurchase(row.key,{quantity:event.target.value})}/></td>
        <td><div className={styles.priceCell}><div className={styles.inlineInput}><span>Rp</span><input aria-label={"Purchase price "+(index+1)} {...fields.props("Purchase price "+(index+1))} required type="text" inputMode="decimal" autoComplete="off" placeholder="Total price" value={row.price} onChange={event=>changePurchase(row.key,{price:event.target.value})}/></div><button className={styles.removeButton} type="button" aria-label={"Remove purchasing reference "+(index+1)} onClick={()=>removePricing(row.key)}>x</button></div></td>
      </tr>)}</tbody></table></div>
      <button className={styles.addRow} type="button" disabled={purchasing.length>=50} onClick={addPricing}>+ Add new pricing</button>
    </section>
    {existing && <CatalogueUsedIn kind="item" id={existing.id} />}
    <section className={styles.panel}><div className={recipe.notesRow}><label className={styles.notesLabel} htmlFor={formId+"-notes"}>Notes</label><textarea id={formId+"-notes"} aria-label="Notes" maxLength={1000} rows={2} value={notes} onChange={event=>setNotes(event.target.value)}/></div></section>
    {error&&<p className="error" role="alert">{error}</p>}
  </fieldset>{busy&&<div className={styles.savingStatus} role="status"><span className={styles.spinner}/>Saving changes...</div>}</form>;
}
function moneyText(value:number){return value.toLocaleString("en-US",{useGrouping:false,maximumFractionDigits:2});}
