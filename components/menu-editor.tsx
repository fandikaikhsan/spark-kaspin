"use client";
import Link from "next/link";
import {useId,useMemo,useState,type FormEvent} from "react";
import {Actions,Help} from "./item-editor";
import {MenuChannelPricing,channelKey,type OfferDraft} from "./menu-channel-pricing";
import {CatalogueUsedIn} from "./catalogue-used-in";
import {canLeaveCatalogueEditor,useCatalogueCheckpoint} from "./catalogue-checkpoint";
import {ProductIngredientPicker} from "./product-ingredient-picker";
import {decimal,inspectField,numericText,useEditorErrors,type FieldErrors} from "./catalogue-editor-fields";
import {parseMenuId,parseMenuInput,menuMetrics,CHANNELS,MENU_TYPES,MENU_TYPE_LABELS,type MenuCatalog,type MenuEntry,type MenuInput,type MenuType,type Category} from "@/lib/menu/model";
import {itemUnits} from "@/lib/items/model";
import styles from "./items.module.css";
import css from "./menus.module.css";

export function MenuForm({existing,duplicate,catalog,storeId,busy,onCancel,onSave,onCategory,onDuplicate,onArchive,onDelete}:{existing:MenuEntry|null;duplicate:MenuEntry|null;catalog:MenuCatalog;storeId:string;busy:boolean;onCancel:()=>void;onSave:(input:MenuInput,pricingStore:string|undefined,onSaved:()=>void)=>Promise<void>;onCategory:(category:Category)=>void;onDuplicate:()=>void;onArchive:()=>void;onDelete:()=>void}){
 const source=existing||duplicate,formId=useId(),fields=useEditorErrors();
 const [name,setName]=useState(source?source.name+(duplicate?" (copy)":""):""),[id,setId]=useState(existing?.id||""),[type,setType]=useState<MenuType>(source?.type||"menu"),[parent,setParent]=useState(source?.parentMenuId||""),[category,setCategory]=useState(source?.categoryId||"");
 const [selection,setSelection]=useState(source?.itemId?"item:"+source.itemId:source?.productId?"product:"+source.productId:""),[quantity,setQuantity]=useState(source?numericText(source.quantity):"1"),[uom,setUom]=useState(source?.uom||""),[notes,setNotes]=useState(source?.notes||"");
 const [pricingStore,setPricingStore]=useState(storeId);
 const [dirtyStore,setDirtyStore]=useState("");
 const checkpointId=formId+"-pricing-checkpoint";
 const checkpoint=useCatalogueCheckpoint(Boolean(dirtyStore),checkpointId);
 const [pricingRevision,setPricingRevision]=useState(0);
 const [channelErrors,setChannelErrors]=useState<Record<string,string>>({});
 const [offers,setOffers]=useState<OfferDraft[]>(()=>source?source.offerings.map(offer=>({
  ...offer,price:offer.price===null?"":numericText(offer.price),externalCode:duplicate?undefined:offer.externalCode||"",
 })):[]);
 const [categoryName,setCategoryName]=useState(""),[creatingCategory,setCreatingCategory]=useState(false),[categoryBusy,setCategoryBusy]=useState(false),[error,setError]=useState<string|null>(null);
 const itemId=selection.startsWith("item:")?selection.slice(5):undefined;
 const productId=selection.startsWith("product:")?selection.slice(8):undefined;
 const item=catalog.items.find(row=>row.id===itemId);
 const product=item??catalog.products.find(row=>row.id===productId);
 const units=item?itemUnits(item):product?.units??[];
 const unchangedLink=Boolean(existing&&existing.itemId===itemId&&existing.productId===productId);
 const productOptions=[
  ...catalog.items.filter(row=>row.isActive!==false||row.id===source?.itemId).map(row=>({id:"item:"+row.id,name:row.name,typeLabel:row.isActive===false?"Item (archived)":"Item",code:row.id,unit:row.baseUom})),
  ...catalog.products.filter(row=>row.isActive||row.id===source?.productId).map(row=>({id:"product:"+row.id,name:row.name,typeLabel:row.isActive?"Product":"Product (archived)",code:row.id,unit:row.baseUom})),
 ].sort((a,b)=>a.name.localeCompare(b.name)||a.typeLabel.localeCompare(b.typeLabel));
 const parentOptions=catalog.menus.filter(menu=>menu.type==="menu"&&menu.id!==existing?.id&&(menu.isActive||menu.id===source?.parentMenuId));
 const recipeCost=useMemo(()=>{
  try{return menuMetrics({productId,itemId,quantity:decimal(quantity,"Quantity per sale"),uom,sellingPrice:0},catalog).cost;}
  catch{return null;}
 },[productId,itemId,quantity,uom,catalog]);
 function chooseProduct(id:string){
  setSelection(id);
  setUom(productOptions.find(option=>option.id===id)?.unit||"");
  setError(null);fields.clear();
 }
 function chooseParent(id:string){
  setParent(id);
  const main=catalog.menus.find(menu=>menu.id===id);
  if(main&&!selection){setSelection(main.itemId?"item:"+main.itemId:"product:"+main.productId);setUom(main.uom);setQuantity(numericText(main.quantity));}
 }
 function updateOffer(offer:OfferDraft){
  setDirtyStore(offer.storeId);
  setOffers(previous=>[...previous.filter(row=>row.storeId!==offer.storeId||row.channel!==offer.channel),offer]);
  setChannelErrors(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>key!=="all"&&key!==channelKey(offer.storeId,offer.channel)&&(offer.channel!=="in_store"||key!=="posCode"))));
  setError(null);
 }
 function selectPricing(store:string){
  if(dirtyStore&&dirtyStore!==store){
   canLeaveCatalogueEditor();
   return;
  }
  setPricingStore(store);
  setChannelErrors({});
 }
 function discardPricing(){
  checkpoint.release();
  const original=(source?.offerings||[]).filter(offer=>offer.storeId===dirtyStore);
  setOffers(previous=>[
   ...previous.filter(offer=>offer.storeId!==dirtyStore),
   ...original.map(offer=>({...offer,price:offer.price===null?"":numericText(offer.price),externalCode:duplicate?undefined:offer.externalCode||""})),
  ]);
  setDirtyStore("");setPricingRevision(previous=>previous+1);setChannelErrors({});setError(null);
 }
 async function createCategory(){
  setError(null);setCategoryBusy(true);
  try{const response=await fetch("/api/categories",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:categoryName})});const body=await response.json();if(!response.ok)throw new Error(body.error||"Could not create category");onCategory(body.category);setCategory(body.category.id);setCreatingCategory(false);setCategoryName("");}
  catch(error){setError(error instanceof Error?error.message:"Could not create category");}finally{setCategoryBusy(false);}
 }
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setError(null);const form=event.currentTarget;
  const errors:FieldErrors={};
  if(!name.trim())errors["Menu name"]="Enter a Menu name.";
  if(id.trim())inspectField(errors,"Menu ID",()=>{
   parseMenuId(id.trim());
   if(catalog.menus.some(menu=>menu.id===id.trim()&&menu.id!==existing?.id))throw new Error("This Menu ID already exists.");
  });
  if(type==="variant"&&!parentOptions.some(menu=>menu.id===parent))errors["Parent Menu"]="Select a parent Menu for this variant.";
  if(existing&&type!=="menu"&&catalog.menus.some(menu=>menu.parentMenuId===existing.id))errors["Menu type"]="Reassign this Menu's variants before changing its type.";
  if(!product)errors["Linked Product or Item"]="Choose an existing Product or Item.";
  else if(product.isActive===false&&!unchangedLink)errors["Linked Product or Item"]="Choose an active Product or Item.";
  inspectField(errors,"Product quantity per sale",()=>decimal(quantity,"Product quantity per sale"));
  if(product&&!units.some(unit=>unit.name===uom&&(unit.isActive||(unchangedLink&&uom===existing?.uom))))errors["Product unit"]="Choose a unit defined on the selected Product or Item.";
  if(product&&recipeCost===null&&!errors["Product quantity per sale"]&&!errors["Product unit"])errors["Linked Product or Item"]="Check the selected Product or Item before saving.";
  const submission=offers.slice();
  const submissionId=id.trim()||crypto.randomUUID();
  const codeFor=(offer:OfferDraft)=>(offer.externalCode??(offer.channel==="in_store"?submissionId:"")).trim();
  const selectedStore=catalog.stores.find(store=>store.id===pricingStore);
  const savePricing=(event.nativeEvent as SubmitEvent).submitter?.getAttribute("name")==="savePricing";
  const storeHasSavedListings=source?.offerings.some(offer=>offer.storeId===pricingStore);
  if(selectedStore&&(dirtyStore===pricingStore||(!storeHasSavedListings&&(savePricing||!source)))){
   for(const channel of CHANNELS){
    if(!submission.some(offer=>offer.storeId===pricingStore&&offer.channel===channel)){
     submission.push({storeId:pricingStore,channel,price:"",isAvailable:channel==="in_store"&&selectedStore.active});
    }
   }
  }
  const listingErrors:Record<string,string>={};
  const posOffer=submission.find(offer=>offer.storeId===pricingStore&&offer.channel==="in_store");
  const posCode=posOffer&&codeFor(posOffer);
  if(posCode){
   if(/^unknown-\d+$/.test(posCode))listingErrors.posCode="Enter the item's Kasirpintar code.";
   else if(catalog.menus.some(menu=>menu.id!==existing?.id&&menu.offerings.some(offer=>
    offer.storeId===pricingStore&&offer.channel==="in_store"&&offer.externalCode===posCode))){
    listingErrors.posCode="This POS ID is already assigned to another Menu at this store.";
   }
  }
  if(!submission.some(offer=>offer.isAvailable))listingErrors.all="Keep at least one store and channel active.";
  for(const offer of submission){
   const key=channelKey(offer.storeId,offer.channel);
   const store=catalog.stores.find(branch=>branch.id===offer.storeId);
   if(offer.pricingError)listingErrors[key]=offer.pricingError;
   else if(offer.isAvailable&&!store?.active)listingErrors[key]="An inactive store cannot offer this Menu.";
   else if(offer.price.trim())inspectField(listingErrors,key,()=>decimal(offer.price,"price",true));
   else if(offer.isAvailable&&(offer.channel==="in_store"||!submission.some(row=>row.storeId===offer.storeId&&row.channel==="in_store"&&row.price.trim())))listingErrors[key]="Enter a price or configure an in-store price for this branch.";
  }
  setChannelErrors(listingErrors);
  if(Object.keys(errors).length){fields.show(form,errors);setError(Object.values(errors)[0]);return;}
  if(Object.keys(listingErrors).length){
   const invalid=submission.find(offer=>listingErrors[channelKey(offer.storeId,offer.channel)]);
   if(invalid&&!dirtyStore)setPricingStore(invalid.storeId);
   setError(Object.values(listingErrors)[0]);
   return;
  }
  try{
   const offerings=submission.map(offer=>({
    storeId:offer.storeId,channel:offer.channel,isAvailable:offer.isAvailable,
    price:offer.price.trim()?decimal(offer.price,"channel price",true):null,externalCode:codeFor(offer)||null,
   }));
   const pricingStoreId=offerings.some(offer=>offer.storeId===pricingStore)?pricingStore:undefined;
   const taxRates=pricingStoreId?{[pricingStoreId]:selectedStore?.restaurantTaxRate??0}:{};
   const input=parseMenuInput({
    id:submissionId,name,type,parentMenuId:type==="variant"?parent:null,categoryId:category||null,productId,itemId,
    quantity:decimal(quantity,"Product quantity per sale"),uom,sellingPrice:existing?.sellingPrice??0,
    notes,updatedAt:existing?.updatedAt,productUpdatedAt:product?.updatedAt,offerings,taxRates,pricingStoreId,
   });
   await onSave(input,savePricing||dirtyStore?pricingStore:undefined,checkpoint.release);
  }catch(error){
   const message=error instanceof Error?error.message:"Could not save Menu";
   setError(message);
   if(/POS \/ platform code|POS ID/i.test(message))setChannelErrors(previous=>({...previous,posCode:message}));
   else if(/ID.*exist|ID must/i.test(message))fields.show(form,{"Menu ID":message});
  }
 }
 return <form noValidate className={styles.editor} aria-label={existing?"Edit "+existing.name:"Create menu"} aria-busy={busy}
  onChange={event=>{
   const label=(event.target as HTMLElement).getAttribute("aria-label");
   if(label&&fields.errors[label])fields.clear(label);
   if(error)setError(null);
  }}
  onSubmit={event=>void submit(event)}><fieldset disabled={busy||categoryBusy}>
  <div className={styles.editorHeading}><input className={styles.titleInput} aria-label="Menu name" {...fields.props("Menu name")} autoFocus required maxLength={200} placeholder="Menu name" value={name} onChange={event=>setName(event.target.value)}/><div className={styles.buttons}><button type="button" className={styles.secondary} onClick={onCancel}>Cancel</button><button type="submit" className={styles.primary}>{busy?<><span className={styles.spinner}/>Saving...</>:"Save"}</button>{existing&&<Actions label="Menu actions"><button type="button" onClick={onDuplicate}>Duplicate</button><button type="button" onClick={onArchive}>{existing.isActive?"Archive":"Restore"}</button><button type="button" disabled={!existing.canDelete} title={!existing.canDelete?"Referenced or POS-linked Menus must be archived":undefined} onClick={onDelete}>Delete</button></Actions>}</div></div>
  {existing&&!existing.isActive&&<p className={styles.archiveNotice}>Archived</p>}
  <div className={styles.topGrid}>
   <section className={styles.panel} aria-label="Menu details"><div className={styles.detailFields}>
    <label className={styles.field}><span>ID</span><input aria-label="Menu ID" {...fields.props("Menu ID")} maxLength={80} readOnly={Boolean(existing)} placeholder="Auto-generated if blank" value={id} onChange={event=>setId(event.target.value)}/></label>
    <label className={styles.field}><span>Type</span><select aria-label="Menu type" {...fields.props("Menu type")} value={type} onChange={event=>{setType(event.target.value as MenuType);setError(null);}}>{MENU_TYPES.map(type=><option key={type} value={type}>{MENU_TYPE_LABELS[type]}</option>)}</select></label>
    {type==="variant"&&<label className={styles.field}><span>Parent Menu</span><select aria-label="Parent Menu" {...fields.props("Parent Menu")} required value={parent} onChange={event=>chooseParent(event.target.value)}><option value="" disabled>Choose a parent Menu</option>{parentOptions.map(menu=><option key={menu.id} value={menu.id}>{menu.name}{!menu.isActive?" (archived)":""}</option>)}</select></label>}
    <div className={styles.field}><label htmlFor={formId+"-category"}>Category</label><div><select id={formId+"-category"} aria-label="Menu category" value={category} onChange={event=>{if(event.target.value==="__new__")setCreatingCategory(true);else setCategory(event.target.value);}}><option value="">No category</option>{catalog.categories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}<option value="__new__">+ Create category</option></select>
     {creatingCategory&&<div className={css.categoryCreate}><input aria-label="New category name" maxLength={200} placeholder="Category name" value={categoryName} onChange={event=>setCategoryName(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();if(categoryName.trim())void createCategory();}}}/><button type="button" className={styles.secondary} disabled={!categoryName.trim()} onClick={()=>void createCategory()}>Add</button><button type="button" className={styles.removeButton} aria-label="Cancel category creation" onClick={()=>setCreatingCategory(false)}>×</button></div>}
    </div></div>
   </div></section>
   <section className={styles.panel} aria-label="Linked Product or Item"><div className={styles.sectionHeading}><h2>Product or Item</h2>{product&&<Link className={css.productLink} href={item?"/items":"/products"} target="_blank" rel="noreferrer">Open {item?"Items":"Products"} ↗</Link>}</div><div className={styles.detailFields}>
    <div className={styles.field}><div className={styles.fieldLabel}><span>Selection</span><Help label="Product or Item">Link a recipe Product or an Item sold directly.</Help></div><ProductIngredientPicker label="Linked Product or Item" invalid={Boolean(fields.errors["Linked Product or Item"])} error={fields.errors["Linked Product or Item"]} value={selection} options={productOptions} onChange={chooseProduct} placeholder="Search Products or Items…"/></div>
    <div className={styles.field}><div className={styles.fieldLabel}><label htmlFor={formId+"-quantity"}>Qty per Sale</label><Help label="Product per sale">Quantity consumed for one Menu unit sold.</Help></div><div className={css.quantityRow}><input id={formId+"-quantity"} aria-label="Product quantity per sale" {...fields.props("Product quantity per sale")} required type="text" inputMode="decimal" value={quantity} onChange={event=>setQuantity(event.target.value)}/><select aria-label="Product unit" {...fields.props("Product unit")} required value={uom} onChange={event=>setUom(event.target.value)}><option value="" disabled>Unit</option>{units.filter(unit=>unit.isActive||unit.name===source?.uom).map(unit=><option key={unit.id||unit.name} value={unit.name}>{unit.name}{!unit.isActive?" (archived)":""}</option>)}</select></div></div>
   </div></section>
  </div>
  <MenuChannelPricing key={pricingRevision} stores={catalog.stores} offers={offers} recipeCost={recipeCost} costLabel={item?"Item Cost":"Recipe Cost"} menuId={existing?.id} defaultPosId={id.trim()}
   storeId={pricingStore} onChange={updateOffer} errors={channelErrors}
   onSelect={selectPricing} onDiscard={discardPricing} checkpointId={checkpointId} dirty={Boolean(dirtyStore)} blocked={checkpoint.blocked}/>
  {existing&&<CatalogueUsedIn kind="menu" id={existing.id}/>}
  <section className={styles.panel}><div className={styles.field}><label className={styles.notesLabel} htmlFor={formId+"-notes"}>Notes</label><textarea id={formId+"-notes"} aria-label="Notes" maxLength={1000} rows={2} value={notes} onChange={event=>setNotes(event.target.value)}/></div></section>
  {error&&<p className="error" role="alert">{error}</p>}
 </fieldset>{busy&&<div className={styles.savingStatus} role="status"><span className={styles.spinner}/>Saving changes...</div>}</form>;
}
