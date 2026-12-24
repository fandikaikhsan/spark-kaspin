"use client";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {RecipePanel} from "./recipe-panel";
import {CatalogueUsedIn} from "./catalogue-used-in";
import {CatalogueBreadcrumb} from "./catalogue-navigation";
import {CatalogueCheckpointActions,useCatalogueCheckpoint} from "./catalogue-checkpoint";

import {useId,useRef,useState,type FormEvent} from "react";
import {Actions,Help,Lock} from "./item-editor";
import {ProductIngredientPicker} from "./product-ingredient-picker";
import {parseProductInput,calculateProduct,availableProducts,ingredientUnits,calculateIngredientCost,productUnitConversion,type Catalog,type Product,type ProductInput,type Ingredient,type ProductCategory} from "@/lib/catalogue-products/model";
import {standardConversion,parseItemId} from "@/lib/items/model";
import styles from "./items.module.css";
import recipe from "./recipe-products.module.css";
import {decimal,numericText as numberText,withConversion,useEditorErrors,inspectField,type UnitDraft,type FieldErrors} from "./catalogue-editor-fields";

const money=new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:2});
const quantity=new Intl.NumberFormat("id-ID",{maximumFractionDigits:6});
type LineDraft=Omit<Ingredient,"quantity">&{key:string;quantity:string};


export function ProductForm({existing,duplicate,catalog,busy,onCancel,onSave,onCategory,onDuplicate,onArchive,onDelete}:{
  existing:Product|null;duplicate:Product|null;catalog:Catalog;busy:boolean;onCancel:()=>void;
  onSave:(input:ProductInput,saveRecipe:boolean,onSaved:()=>void)=>Promise<void>;onCategory:(category:ProductCategory)=>void;
  onDuplicate:()=>void;onArchive:()=>void;onDelete:()=>void;
}){
  const params=useSearchParams();
  const historyQuery=new URLSearchParams();
  for(const key of ["store","back"]){
    const value=params.get(key);
    if(value)historyQuery.set(key,value);
  }
  const source=existing||duplicate,formId=useId(),fields=useEditorErrors();
  const [dragging,setDragging]=useState<string|null>(null),[dropTarget,setDropTarget]=useState<string|null>(null),[moveMessage,setMoveMessage]=useState("");
  const touchDrag=useRef<string|null>(null);
  const [id,setId]=useState(existing?.id||""),[name,setName]=useState(source?source.name+(duplicate?" (copy)":""):""),[main,setMain]=useState(source?.baseUom||"porsi");
  const [category,setCategory]=useState(source?.categoryId||""),[notes,setNotes]=useState(source?.notes||""),[track,setTrack]=useState(source?.trackStock||false);
  const [yieldQty,setYieldQty]=useState(source?numberText(source.yieldQuantity):"");
  const [miscEnabled,setMiscEnabled]=useState(source?.miscCostEnabled??false),[miscPercentage,setMiscPercentage]=useState(numberText(source?.miscCostPercentage??5));
  const [units,setUnits]=useState<UnitDraft[]>(()=>(source?.units||[{name:"porsi",conversion:1,isActive:true,isMain:true}]).map((unit,index)=>({
    ...unit,...(duplicate?{id:undefined,used:false}:{}),key:unit.id||formId+"-unit-"+index,
    conversion:numberText(unit.conversion),inverse:unit.conversion<1,amount:numberText(unit.conversion<1?1/unit.conversion:unit.conversion),
  })));
  const [yieldKey,setYieldKey]=useState(units.find(unit=>unit.name===(source?.yieldUom||"porsi"))?.key||units[0].key);
  const [lines,setLines]=useState<LineDraft[]>(()=>source?source.ingredients.map((line,index)=>({...line,key:"line-"+index,quantity:numberText(line.quantity)})):[{key:"line-0",kind:"item",ingredientId:"",quantity:"",uom:""}]);
  const draft={main,units,yieldKey,yieldQty,miscEnabled,miscPercentage,lines};
  const [savedRecipe]=useState(draft);
  const recipeDirty=JSON.stringify(draft)!==JSON.stringify(savedRecipe);
  const checkpointId=formId+"-recipe-checkpoint";
  const checkpoint=useCatalogueCheckpoint(recipeDirty,checkpointId);
  const [showArchived,setShowArchived]=useState(false),[error,setError]=useState<string|null>(null);
  const [categoryName,setCategoryName]=useState(""),[creatingCategory,setCreatingCategory]=useState(false),[categoryBusy,setCategoryBusy]=useState(false);
  const allowedProducts=availableProducts(catalog,existing?.id);
  const options=[
    ...catalog.items.filter(item=>item.isActive!==false||lines.some(line=>line.kind==="item"&&line.ingredientId===item.id)).map(item=>({id:"item:"+item.id,name:item.name,typeLabel:item.isActive===false?"Item (archived)":"Item",code:item.id,unit:item.baseUom})),
    ...allowedProducts.filter(product=>product.isActive||lines.some(line=>line.kind==="product"&&line.ingredientId===product.id)).map(product=>({id:"product:"+product.id,name:product.name,typeLabel:product.isActive?"Product":"Product (archived)",code:product.id,unit:product.baseUom})),
  ];
  function input(preview=false){
    let percentage:number;
    try{percentage=decimal(miscPercentage,"miscellaneous percentage",true);}catch(error){if(miscEnabled)throw error;percentage=5;}
    if(!miscEnabled&&(!Number.isFinite(percentage)||percentage<0||percentage>100))percentage=5;
    return parseProductInput({id,name:preview?name.trim()||"Product preview":name,baseUom:main,categoryId:category||null,notes,trackStock:track,
      yieldQuantity:preview?1:decimal(yieldQty,"recipe yield"),yieldUom:preview?main:units.find(unit=>unit.key===yieldKey)?.name||"",
      miscCostEnabled:miscEnabled,miscCostPercentage:percentage,updatedAt:existing?.updatedAt,
      units:units.map(unit=>({...(unit.id?{id:unit.id}:{}),name:unit.isMain?main:unit.name,conversion:decimal(unit.conversion,"unit conversion"),isActive:unit.isActive})),
      ingredients:lines.map(line=>({...line,quantity:decimal(line.quantity,"ingredient quantity")})),
    });
  }
  const idCollision=catalog.products.find(product=>product.id===id.trim()&&product.id!==existing?.id);
  const invalid=(label:string)=>label==="Product ID"&&idCollision?{"aria-invalid":true as const,title:"This ID belongs to "+idCollision.name+". Choose another ID or leave it blank."}:fields.props(label);
  const lineCosts=lines.map(line=>{try{return calculateIngredientCost({...line,quantity:decimal(line.quantity,"ingredient quantity")},catalog.items,catalog.products);}catch{return null;}});
  let calculation:ReturnType<typeof calculateProduct>|null=null,previewError:string|null=null,yieldMain:number|null=null;
  try{calculation=calculateProduct(input(true),catalog.items,catalog.products);}catch(error){previewError=error instanceof Error?error.message:"Complete the recipe";}
  const yieldUnit=units.find(unit=>unit.key===yieldKey);
  try{
    const output=decimal(yieldQty,"recipe yield")*decimal(yieldUnit?.conversion||"","unit conversion");
    if(Number.isFinite(output)&&output>0)yieldMain=output;
  }catch{}
  const unitCost=calculation&&yieldMain!==null?calculation.batchCost/yieldMain:null;
  function updateLine(key:string,patch:Partial<LineDraft>){fields.clear("Ingredient "+(lines.findIndex(line=>line.key===key)+1));setLines(previous=>previous.map(line=>line.key===key?{...line,...patch}:line));setError(null);}
  function updateUnit(key:string,patch:Partial<UnitDraft>){setUnits(previous=>previous.map(unit=>unit.key===key?{...unit,...patch}:unit));setError(null);}
  function changeUnitAmount(unit:UnitDraft,value:string){
    let conversion="";try{conversion=numberText(productUnitConversion(decimal(value,"unit conversion"),unit.inverse));}catch{}
    updateUnit(unit.key,{amount:value,conversion});
  }
  function changeRelation(unit:UnitDraft,inverse:boolean){updateUnit(unit.key,withConversion({...unit,inverse},unit.conversion));}
  function discardRecipe(){
    checkpoint.release();
    setMain(savedRecipe.main);
    setUnits(savedRecipe.units);
    setYieldKey(savedRecipe.yieldKey);
    setYieldQty(savedRecipe.yieldQty);
    setMiscEnabled(savedRecipe.miscEnabled);
    setMiscPercentage(savedRecipe.miscPercentage);
    setLines(savedRecipe.lines);
    fields.clear();setError(null);setMoveMessage("");
  }
  function changeMain(value:string){
    setMain(value);setUnits(previous=>previous.map(unit=>{
      if(unit.isMain)return withConversion({...unit,name:value},"1");
      let factor:number|null=null;try{factor=standardConversion(unit.name,value);}catch{}
      return withConversion(unit,factor===null?"":numberText(factor));
    }));
  }
  function addUnit(){
    const key=crypto.randomUUID();
    setUnits(previous=>[...previous,{key,name:"",conversion:"",isActive:true,inverse:["porsi","portion"].includes(main.trim().toLowerCase()),amount:""}]);
    requestAnimationFrame(()=>document.getElementById(formId+"-unit-"+key)?.focus());
  }
  async function createCategory(){
    setError(null);setCategoryBusy(true);
    try{
      const response=await fetch("/api/categories?scope=product",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:categoryName})});
      const body=await response.json();if(!response.ok)throw new Error(body.error||"Could not create category");
      onCategory(body.category);setCategory(body.category.id);setCategoryName("");setCreatingCategory(false);
    }catch(error){setError(error instanceof Error?error.message:"Could not create category");}finally{setCategoryBusy(false);}
  }
  function moveLine(from:string,to:string){
    const fromIndex=lines.findIndex(line=>line.key===from),toIndex=lines.findIndex(line=>line.key===to);
    if(fromIndex<0||toIndex<0||fromIndex===toIndex)return;
    setLines(previous=>{const next=[...previous],index=next.findIndex(line=>line.key===from),target=next.findIndex(line=>line.key===to);const [line]=next.splice(index,1);next.splice(target,0,line);return next;});
    setMoveMessage("Ingredient moved to position "+(toIndex+1)+".");fields.clear();
  }
  function validate(){
    const errors:FieldErrors={};
    inspectField(errors,"Product name",()=>{if(!name.trim())throw Error("Enter a Product name.");});
    inspectField(errors,"Product ID",()=>{if(id.trim())parseItemId(id.trim());if(idCollision)throw Error("This ID belongs to "+idCollision.name+". Choose another ID or leave it blank.");});
    inspectField(errors,"Main unit",()=>{if(!main.trim())throw Error("Enter a Main Unit.");});
    const names=new Set([main.trim().toLowerCase(),...units.filter(unit=>!unit.isMain&&!unit.isActive&&!showArchived).map(unit=>unit.name.trim().toLowerCase())]);
    units.filter(unit=>!unit.isMain&&(unit.isActive||showArchived)).forEach((unit,index)=>{
      inspectField(errors,"Unit "+(index+1)+" name",()=>{if(!unit.name.trim()||names.has(unit.name.trim().toLowerCase()))throw Error("Enter a unique unit name.");names.add(unit.name.trim().toLowerCase());});
      inspectField(errors,"Unit "+(index+1)+" conversion",()=>{const value=decimal(unit.conversion,"unit conversion"),expected=standardConversion(unit.name,main);productUnitConversion(value);if(expected!==null&&value!==expected)throw Error("1 "+unit.name+" must equal "+expected+" "+main+".");});
    });
    inspectField(errors,"Batch yield",()=>decimal(yieldQty,"recipe yield"));
    inspectField(errors,"Yield unit",()=>{if(!yieldUnit||!yieldUnit.name.trim())throw Error("Choose a yield unit.");});
    if(miscEnabled)inspectField(errors,"Miscellaneous cost percentage",()=>{if(decimal(miscPercentage,"miscellaneous percentage",true)>100)throw Error("Percentage must be between 0 and 100.");});
    lines.forEach((line,index)=>{
      const label="Ingredient "+(index+1);
      inspectField(errors,label,()=>{
        if(!line.ingredientId)throw Error("Choose an ingredient.");
        if(line.kind==="product"&&line.ingredientId===existing?.id)throw Error("A Product cannot contain itself.");
        if(line.kind==="product"&&!allowedProducts.some(product=>product.id===line.ingredientId))throw Error("This ingredient would create a circular recipe.");
      });
      inspectField(errors,label+" quantity",()=>decimal(line.quantity,"ingredient quantity"));
      inspectField(errors,label+" unit",()=>{if(!ingredientUnits(line,catalog,line.uom).some(unit=>unit.name===line.uom))throw Error("Choose an ingredient unit.");});
      if(!errors[label]&&!errors[label+" quantity"]&&!errors[label+" unit"])inspectField(errors,label,()=>calculateIngredientCost({...line,quantity:decimal(line.quantity,"ingredient quantity")},catalog.items,catalog.products));
    });
    return errors;
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setError(null);const form=event.currentTarget,errors=validate();
    if(Object.keys(errors).length){fields.show(form,errors);setError(Object.values(errors)[0]);return;}
    try{const parsed=input();calculateProduct(parsed,catalog.items,catalog.products);await onSave(parsed,(event.nativeEvent as SubmitEvent).submitter?.getAttribute("name")==="saveRecipe",checkpoint.release);}
    catch(error){const message=error instanceof Error?error.message:"Could not save Product";setError(message);if(/ID.*exist|ID must|contain itself/i.test(message))fields.show(form,{"Product ID":message});else if(/categor/i.test(message))fields.show(form,{"Product category":message});}
  }
  return <form noValidate aria-busy={busy} className={styles.editor+" "+recipe.productEditor}
    aria-label={existing?"Edit "+existing.name:"Create product"}
    onChange={event=>{
      const label=(event.target as HTMLElement).getAttribute("aria-label");
      if(label&&fields.errors[label])fields.clear(label);
      if(error)setError(null);
    }}
    onSubmit={event=>void submit(event)}><fieldset disabled={busy||categoryBusy}>
    <CatalogueBreadcrumb kind="product" disabled={busy||categoryBusy} onList={onCancel} actions={<>
      <button type="button" className={styles.secondary} onClick={onCancel}>Cancel</button><button type="submit" className={styles.primary}>{busy?<><span className={styles.spinner}/>Saving...</>:"Save"}</button>
        {existing&&<Actions label="Product actions"><button type="button" onClick={onDuplicate}>Duplicate</button><button type="button" onClick={onArchive}>{existing.isActive?"Archive":"Restore"}</button><button type="button" disabled={!existing.canDelete} title={!existing.canDelete?"This Product is used. Archive it instead.":undefined} onClick={onDelete}>Delete</button></Actions>}
    </>}>
      <input className={styles.titleInput} aria-label="Product name" {...invalid("Product name")} autoFocus required maxLength={200} placeholder="Product name" value={name} onChange={event=>setName(event.target.value)}/>
    </CatalogueBreadcrumb>
    {existing&&!existing.isActive&&<p className={styles.archiveNotice}>Archived</p>}
    <div className={styles.topGrid}>
      <section className={styles.panel} aria-label="Product details"><div className={styles.detailFields}>
        <label className={styles.field+" "+recipe.inlineField}><span>ID</span><input aria-label="Product ID" {...invalid("Product ID")} maxLength={80} readOnly={Boolean(existing)} placeholder="Auto-generated if blank" value={id} onChange={event=>setId(event.target.value)}/></label>
        <div className={styles.field+" "+recipe.inlineField}><label htmlFor={formId+"-category"}>Category</label><div>
          <select id={formId+"-category"} aria-label="Product category" {...invalid("Product category")} value={category} onChange={event=>{if(event.target.value==="__new__")setCreatingCategory(true);else setCategory(event.target.value);}}><option value="">No category</option>{(catalog.categories||[]).map(category=><option key={category.id} value={category.id}>{category.name}</option>)}<option value="__new__">+ Create category</option></select>
          {creatingCategory&&<div className={recipe.categoryCreate}><input aria-label="New category name" maxLength={200} placeholder="Category name" value={categoryName} onChange={event=>setCategoryName(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();if(categoryName.trim())void createCategory();}}}/><button type="button" className={styles.secondary} disabled={!categoryName.trim()} onClick={()=>void createCategory()}>Add</button><button type="button" className={styles.removeButton} aria-label="Cancel category creation" onClick={()=>setCreatingCategory(false)}>×</button></div>}
        </div></div>
        <div className={styles.field+" "+recipe.inlineField}><div className={styles.fieldLabel}><label htmlFor={formId+"-main"}>Main Unit</label><Help label="Main Unit">Reference unit for Product quantities and cost. Fixed after the Product is used.</Help></div><div className={styles.mainInput}><input id={formId+"-main"} aria-label="Main unit" {...invalid("Main unit")} required maxLength={80} list={formId+"-suggestions"} readOnly={existing?.mainUnitLocked} value={main} onChange={event=>changeMain(event.target.value)}/>{existing?.mainUnitLocked&&<Lock/>}</div></div>
        <datalist id={formId+"-suggestions"}>{["porsi","g","kg","ml","l","pcs"].map(unit=><option key={unit} value={unit}/>)}</datalist>
        <div className={recipe.trackField}><label className={styles.checkbox}><input type="checkbox" checked={track} onChange={event=>setTrack(event.target.checked)}/> Track Physical Stock</label><Help label="Track Physical Stock">Enable this for Products staff physically hold and can count on a Stock Opname form.</Help></div>
      </div></section>
      <section className={styles.panel} aria-label="Units and conversions"><div className={styles.sectionHeading}><h2>Units &amp; Conversions</h2></div>
        {units.some(unit=>!unit.isActive)&&<label className={styles.checkbox}><input type="checkbox" checked={showArchived} onChange={event=>setShowArchived(event.target.checked)}/> Archived units</label>}
        <table className={styles.unitsTable+" "+recipe.conversions}><thead><tr><th>Unit Name</th><th>Conversion</th></tr></thead><tbody>{units.filter(unit=>!unit.isMain&&(unit.isActive||showArchived)).map((unit,index)=><tr key={unit.key} className={!unit.isActive?styles.archivedRow:undefined}>
          <td><input id={formId+"-unit-"+unit.key} aria-label={"Unit "+(index+1)+" name"} {...invalid("Unit "+(index+1)+" name")} required maxLength={80} readOnly={unit.used} value={unit.name} onChange={event=>updateUnit(unit.key,{name:event.target.value})}/>{!unit.isActive&&<small>Archived</small>}</td>
          <td><div className={recipe.unitRelation}><select aria-label={"Unit "+(index+1)+" relation"} value={unit.inverse?"inverse":"direct"} onChange={event=>changeRelation(unit,event.target.value==="inverse")}><option value="direct">1 {unit.name||"unit"} =</option><option value="inverse">1 {main||"main unit"} =</option></select><input aria-label={"Unit "+(index+1)+" conversion"} {...invalid("Unit "+(index+1)+" conversion")} required type="text" inputMode="decimal" readOnly={unit.used} value={unit.amount} onChange={event=>changeUnitAmount(unit,event.target.value)}/><span>{unit.inverse?unit.name||"unit":main}</span>
            <Actions label={"Actions for "+(unit.name||"new unit")}><button type="button" disabled={unit.key===yieldKey} title={unit.key===yieldKey?"Choose another yield unit first":undefined} onClick={()=>updateUnit(unit.key,{isActive:!unit.isActive})}>{unit.isActive?"Archive":"Restore"}</button><button type="button" disabled={unit.used||unit.key===yieldKey} onClick={()=>{setUnits(previous=>previous.filter(row=>row.key!==unit.key));fields.clear();setError(null);}}>Delete</button></Actions>
          </div></td>
        </tr>)}</tbody></table>
        <button type="button" className={styles.addRow} aria-label="Add unit" disabled={units.length>=100} onClick={addUnit}>+ Add new unit</button>
      </section>
    </div>
    <RecipePanel actions={existing&&<Link className={styles.secondary} href={"/products/"+encodeURIComponent(existing.id)+"/recipe-history"+(historyQuery.size?"?"+historyQuery:"")}>Recipe History</Link>}
    rows={lines.map((line,index)=>{
        const choices=ingredientUnits(line,catalog,line.uom);
        return <tr key={line.key} data-recipe-key={line.key} className={dropTarget===line.key?recipe.dropTarget:undefined} onDragOver={event=>{event.preventDefault();event.dataTransfer.dropEffect="move";setDropTarget(line.key);}} onDrop={event=>{event.preventDefault();const key=event.dataTransfer.getData("text/plain")||dragging;if(key)moveLine(key,line.key);setDragging(null);setDropTarget(null);}}><td><div className={recipe.ingredientCell}><button type="button" draggable className={recipe.dragHandle} aria-label={"Move ingredient "+(index+1)} title="Drag to reorder, or use the up/down arrow keys" onDragStart={event=>{event.dataTransfer.setData("text/plain",line.key);event.dataTransfer.effectAllowed="move";setDragging(line.key);}} onDragEnd={()=>{setDragging(null);setDropTarget(null);}} onKeyDown={event=>{if(event.key==="ArrowUp"||event.key==="ArrowDown"){event.preventDefault();const target=lines[index+(event.key==="ArrowUp"?-1:1)];if(target)moveLine(line.key,target.key);}}} onPointerDown={event=>{if(event.pointerType!=="mouse"){touchDrag.current=line.key;event.currentTarget.setPointerCapture(event.pointerId);setDragging(line.key);}}} onPointerMove={event=>{if(touchDrag.current){event.preventDefault();const target=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>("tr[data-recipe-key]");setDropTarget(target?.dataset.recipeKey||null);}}} onPointerUp={()=>{if(touchDrag.current&&dropTarget)moveLine(touchDrag.current,dropTarget);touchDrag.current=null;setDragging(null);setDropTarget(null);}} onPointerCancel={()=>{touchDrag.current=null;setDragging(null);setDropTarget(null);}}><svg viewBox="0 0 16 20" aria-hidden="true"><path d="M5 4h0m6 0h0M5 10h0m6 0h0M5 16h0m6 0h0" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/></svg></button><ProductIngredientPicker label={"Ingredient "+(index+1)} invalid={Boolean(fields.errors["Ingredient "+(index+1)])} error={fields.errors["Ingredient "+(index+1)]} value={line.ingredientId?line.kind+":"+line.ingredientId:""} options={options} onChange={value=>{
          if(!value){updateLine(line.key,{ingredientId:"",uom:""});return;}
          const [kind,...parts]=value.split(":"),ingredientId=parts.join(":"),source=kind==="item"?catalog.items.find(item=>item.id===ingredientId):catalog.products.find(product=>product.id===ingredientId);
          updateLine(line.key,{kind:kind as Ingredient["kind"],ingredientId,uom:source?.baseUom||""});
        }} linkToSelection={Boolean(existing)&&!busy&&!categoryBusy}/></div></td><td><input aria-label={"Ingredient "+(index+1)+" quantity"} {...invalid("Ingredient "+(index+1)+" quantity")} required type="text" inputMode="decimal" value={line.quantity} onChange={event=>updateLine(line.key,{quantity:event.target.value})}/></td><td><select aria-label={"Ingredient "+(index+1)+" unit"} {...invalid("Ingredient "+(index+1)+" unit")} required value={line.uom} onChange={event=>updateLine(line.key,{uom:event.target.value})}><option value="" disabled>Unit</option>{choices.map(unit=><option key={unit.id||unit.name} value={unit.name}>{unit.name}{!unit.isActive?" (archived)":""}</option>)}</select></td><td><div className={recipe.lineCost}><output aria-label={"Ingredient "+(index+1)+" cost"}>{lineCosts[index]!==null?money.format(lineCosts[index]!):"\u2014"}</output><button type="button" className={styles.removeButton} aria-label={"Remove ingredient "+(index+1)} disabled={lines.length===1} onClick={()=>{setLines(previous=>previous.filter(row=>row.key!==line.key));fields.clear();setError(null);}}>×</button></div></td></tr>;
      })}
    afterRows={<><button type="button" className={styles.addRow} aria-label="Add ingredient" disabled={lines.length>=200} onClick={()=>setLines(previous=>[...previous,{key:crypto.randomUUID(),kind:"item",ingredientId:"",quantity:"",uom:""}])}>+ Add new ingredient</button>
      <span className="sr-only" role="status">{moveMessage}</span></>}
    yieldFields={<><div className={recipe.yieldRow}><label htmlFor={formId+"-yield"}>This Recipe Produces</label><input id={formId+"-yield"} aria-label="Batch yield" {...invalid("Batch yield")} required type="text" inputMode="decimal" value={yieldQty} onChange={event=>setYieldQty(event.target.value)}/><select aria-label="Yield unit" {...invalid("Yield unit")} value={yieldKey} onChange={event=>setYieldKey(event.target.value)}>{units.filter(unit=>unit.isActive||unit.key===yieldKey).map(unit=><option key={unit.key} value={unit.key}>{unit.isMain?main:unit.name||"New unit"}{!unit.isActive?" (archived)":""}</option>)}</select></div>
          {yieldMain!==null&&yieldUnit&&!yieldUnit.isMain&&<output className={recipe.equivalent} aria-label="Equivalent output">Equivalent to {quantity.format(yieldMain)} {main}</output>}
    </>}
    costFields={<>
          <div className={recipe.summaryRow}><span>Ingredient Cost</span><output aria-label="Ingredient cost">{calculation?money.format(calculation.ingredientCost):"—"}</output></div>
          <div className={recipe.summaryRow}><div className={recipe.miscControls}><label className={styles.checkbox}><input aria-label="Include miscellaneous cost" type="checkbox" checked={miscEnabled} onChange={event=>setMiscEnabled(event.target.checked)}/> Miscellaneous Cost</label><Help label="Miscellaneous Cost">Monetary allowance only. Ingredient quantities and theoretical usage stay unchanged. Component Products may already include their own allowance.</Help>{miscEnabled&&<><input aria-label="Miscellaneous cost percentage" {...invalid("Miscellaneous cost percentage")} required type="text" inputMode="decimal" value={miscPercentage} onChange={event=>setMiscPercentage(event.target.value)}/><span>%</span></>}</div>{miscEnabled&&<output aria-label="Miscellaneous cost">{calculation?money.format(calculation.miscellaneousCost):"—"}</output>}</div>
          <div className={recipe.summaryRow+" "+recipe.totalCost}><span>Total Production Cost</span><output aria-label="Total production cost">{calculation?money.format(calculation.batchCost):"—"}</output></div>
          <div className={recipe.summaryRow+" "+recipe.finalCost}><span>Cost per {main||"Main Unit"}</span><output aria-label="Calculated cost">{unitCost!==null?money.format(unitCost):"—"}</output></div>
    </>}>
      {!calculation&&lines.every(line=>line.ingredientId&&line.quantity)&&<p className={recipe.previewWarning}>{previewError}</p>}
      <CatalogueCheckpointActions id={checkpointId} submitName="saveRecipe" dirty={recipeDirty} blocked={checkpoint.blocked} onDiscard={discardRecipe}/>
    </RecipePanel>
    {existing && <CatalogueUsedIn kind="product" id={existing.id} />}
    <section className={styles.panel}><div className={recipe.notesRow}><label className={styles.notesLabel} htmlFor={formId+"-notes"}>Notes</label><textarea id={formId+"-notes"} aria-label="Notes" {...invalid("Notes")} maxLength={1000} rows={2} value={notes} onChange={event=>setNotes(event.target.value)}/></div></section>
    {error&&<p className="error" role="alert">{error}</p>}
  </fieldset>{busy&&<div className={styles.savingStatus} role="status"><span className={styles.spinner}/>Saving changes...</div>}</form>;
}
