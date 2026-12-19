"use client";
import Link from "next/link";
import {useCallback,useEffect,useState} from "react";
import {MenuForm} from "./menu-editor";
import {CatalogueToolbar,CatalogueStatus,compareCatalogueRows,matchesCatalogueStatus,useCataloguePagination} from "./catalogue-toolbar";
import {applyCatalogueChange,CatalogueBulkActions,CatalogueCheckbox,useCatalogueBulkActions} from "./catalogue-bulk-actions";
import {Icon} from "./dashboard-charts";
import {canLeaveCatalogueEditor} from "./catalogue-checkpoint";
import {useCatalogueRecord} from "./catalogue-navigation";
import {menuMetrics,MENU_TYPES,MENU_TYPE_LABELS,type MenuCatalog,type MenuEntry,type MenuInput} from "@/lib/menu/model";
import styles from "./items.module.css";
import css from "./menus.module.css";
const money=new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:2});
const percent=new Intl.NumberFormat("id-ID",{maximumFractionDigits:1});
const date=new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"numeric",year:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Makassar"});
async function responseError(response:Response){if(response.status===401)window.location.assign("/login?next=/menu");const body=await response.json().catch(()=>null);return body?.error||"Could not update Menu";}
export function Menus({initialCatalog,initialError,initialMessage=null,startCreating=false,initialStoreId,initialPricingStore}:{initialCatalog:MenuCatalog;initialError:string|null;initialMessage?:string|null;startCreating?:boolean;initialStoreId?:string;initialPricingStore?:string}){
 const [catalog,setCatalog]=useState(initialCatalog),[error,setError]=useState(initialError),[message,setMessage]=useState<string|null>(initialMessage),[search,setSearch]=useState(""),[creating,setCreating]=useState(startCreating&&!initialError),[duplicate,setDuplicate]=useState<MenuEntry|null>(null),[busy,setBusy]=useState(false),[deleting,setDeleting]=useState<MenuEntry|null>(null);
 const {id:editingId,update:openRecord}=useCatalogueRecord("menu");
 const editor=creating?"new":catalog.menus.find(menu=>menu.id===editingId)??null;
 const [status,setStatus]=useState("active"),[categoryFilter,setCategoryFilter]=useState(""),[typeFilter,setTypeFilter]=useState(""),[sort,setSort]=useState("name-asc");
 const [editorStore,setEditorStore]=useState<string|undefined>(initialPricingStore);
 const hasSellableSource=catalog.items.some(item=>item.isActive!==false)||catalog.products.some(product=>product.isActive);
 const storeId=catalog.stores.find(store=>store.id===initialStoreId&&store.active)?.id||catalog.stores.find(store=>store.active)?.id||"";
 const visible=catalog.menus.filter(menu=>matchesCatalogueStatus(menu.isActive,status)
  &&(!categoryFilter||menu.categoryId===categoryFilter)&&(!typeFilter||menu.type===typeFilter)
  &&[menu.name,menu.id,(menu.itemId?catalog.items.find(item=>item.id===menu.itemId):catalog.products.find(product=>product.id===menu.productId))?.name,catalog.categories.find(category=>category.id===menu.categoryId)?.name].join(" ").toLowerCase().includes(search.trim().toLowerCase()))
  .sort((a,b)=>compareCatalogueRows(a,b,sort));
 const queryKey=JSON.stringify([search,status,categoryFilter,typeFilter,sort]);
 const {pageRows,pagination}=useCataloguePagination(visible,queryKey);
 const bulk=useCatalogueBulkActions({rows:visible,pageRows,queryKey,endpoint:"/api/menu",refresh,responseError,
  onStart:()=>{setError(null);setMessage(null);},
  onApplied:(ids,action)=>setCatalog(previous=>({...previous,menus:applyCatalogueChange(previous.menus,ids,action)})),
 });
 const listBusy=busy||bulk.busy;
 const close=useCallback(()=>{if(!canLeaveCatalogueEditor())return;openRecord();setCreating(false);setDuplicate(null);setEditorStore(undefined);},[openRecord]);
 useEffect(()=>{
  const showList=(event:Event)=>{if((event as CustomEvent<{path:string}>).detail?.path==="/menu")close();};
  window.addEventListener("catalogue:show-list",showList);
  return ()=>window.removeEventListener("catalogue:show-list",showList);
 },[close]);
 function edit(menu:MenuEntry){
  const recentStore=sessionStorage.getItem("menu-pricing:"+storeId+":"+menu.id);
  setEditorStore(catalog.stores.some(store=>store.id===recentStore)?recentStore??undefined:undefined);
  openRecord(menu.id);setCreating(false);setDuplicate(null);setError(null);setMessage(null);
 }
 function copy(menu:MenuEntry){setDuplicate(menu);setCreating(true);setError(null);}
 async function refresh(){
  const response=await fetch("/api/menu",{cache:"no-store"});
  if(!response.ok)throw new Error(await responseError(response));
  const refreshed:MenuCatalog=await response.json();
  setCatalog(refreshed);
  return refreshed;
 }
 async function save(input:MenuInput,pricingStore:string|undefined,onSaved:()=>void){
  setBusy(true);setError(null);setMessage(null);
  try{
   const existing=editor!=="new"?editor:null;
   const response=await fetch(existing?"/api/menu/"+encodeURIComponent(existing.id):"/api/menu",{
    method:existing?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),
   });
   if(!response.ok)throw new Error(await responseError(response));
   const url=new URL("/menu",window.location.origin);
   if(initialStoreId)url.searchParams.set("store",initialStoreId);
   if(pricingStore){
    const saved=await response.json().catch(()=>null);
    if(typeof saved?.id==="string"){
     url.searchParams.set("edit",saved.id);
     url.searchParams.set("pricingStore",pricingStore);
     try{sessionStorage.setItem("menu-pricing:"+storeId+":"+saved.id,pricingStore);}catch{}
    }
   }
   url.searchParams.set("saved",pricingStore?"pricing":"menu");
   onSaved();
   window.location.replace(url.href);
  }catch(error){setBusy(false);throw error;}
 }
 async function archive(menu:MenuEntry){setBusy(true);setError(null);try{const r=await fetch("/api/menu/"+encodeURIComponent(menu.id),{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:menu.isActive?"archive":"restore"})});if(!r.ok)throw new Error(await responseError(r));close();await refresh();setMessage(menu.name+(menu.isActive?" archived.":" restored."));}catch(e){setError(e instanceof Error?e.message:"Could not archive Menu");}finally{setBusy(false);}}
 async function remove(menu:MenuEntry){setBusy(true);setError(null);try{const r=await fetch("/api/menu/"+encodeURIComponent(menu.id),{method:"DELETE"});if(!r.ok)throw new Error(await responseError(r));setDeleting(null);close();await refresh();setMessage(menu.name+" deleted.");}catch(e){setError(e instanceof Error?e.message:"Could not delete Menu");}finally{setBusy(false);}}
 return <main className={styles.shell}>
  {editor!==null&&<nav className={styles.breadcrumb} aria-label="Breadcrumb"><span>Catalogue</span><span>/</span><button type="button" disabled={busy} onClick={close}>Menu</button></nav>}
  {error&&<div className="error" role="alert">{error}</div>}{message&&<div className="notice" role="status">{message}</div>}
  {editor!==null?<MenuForm key={editor==="new"?"new-"+(duplicate?.id||""):editor.id+"-"+editor.updatedAt} existing={editor==="new"?null:editor} duplicate={duplicate} catalog={catalog} storeId={editorStore||storeId} busy={busy} onCancel={close} onSave={save} onCategory={category=>setCatalog(previous=>({...previous,categories:[...previous.categories.filter(c=>c.id!==category.id),category].sort((a,b)=>a.name.localeCompare(b.name))}))} onDuplicate={()=>editor!=="new"&&canLeaveCatalogueEditor()&&copy(editor)} onArchive={()=>editor!=="new"&&canLeaveCatalogueEditor()&&void archive(editor)} onDelete={()=>editor!=="new"&&canLeaveCatalogueEditor()&&setDeleting(editor)}/>:<>
   <CatalogueToolbar title="Menu" label="Search Menu" search={search} onSearch={setSearch} pagination={pagination}
    sort={sort} onSort={setSort} filtered={status!=="active"||Boolean(categoryFilter||typeFilter)}
    onClearFilters={()=>{setStatus("active");setCategoryFilter("");setTypeFilter("");}}
    filters={<>
     <CatalogueStatus value={status} onChange={setStatus}/>
     <label>Category<select value={categoryFilter} onChange={event=>setCategoryFilter(event.target.value)}><option value="">All categories</option>{catalog.categories.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
     <label>Type<select value={typeFilter} onChange={event=>setTypeFilter(event.target.value)}><option value="">All types</option>{MENU_TYPES.map(type=><option key={type} value={type}>{MENU_TYPE_LABELS[type]}</option>)}</select></label>
    </>}
    actions={<><button className={styles.secondary} aria-label="Refresh Menu" disabled={listBusy} onClick={()=>{setBusy(true);setError(null);void refresh().catch(e=>setError(e.message)).finally(()=>setBusy(false));}}><Icon name="refresh"/></button><button className={styles.primary} disabled={listBusy||!hasSellableSource} onClick={()=>{setCreating(true);setDuplicate(null);setError(null);setMessage(null);}}><Icon name="plus"/> New menu</button></>}/>
   {!hasSellableSource&&!initialError&&<p className={css.emptyProduct}>Create an <Link href="/items?create=1">Item</Link> or <Link href="/products?create=1">Product</Link> first, then link it to a Menu entry.</p>}
   <CatalogueBulkActions selection={bulk} disabled={listBusy}/>
   <div className={styles.listWrap} aria-busy={listBusy}><table className={styles.table+" "+css.menuTable}><thead><tr><th scope="col"><CatalogueCheckbox {...bulk.pageCheckbox} label="Select all on this page" disabled={listBusy||bulk.pageCheckbox.disabled}>Name / ID</CatalogueCheckbox></th><th>Type</th><th>Category</th><th>Price</th><th>Margin %</th><th>Last Updated</th></tr></thead><tbody>{pageRows.map(menu=>{
    const inStore=menu.offerings.find(offer=>offer.storeId===storeId&&offer.channel==="in_store");
    const displayPrice=inStore?.price??null;
    const rate=catalog.stores.find(store=>store.id===storeId)?.restaurantTaxRate??0;
    let margin:number|null=null;
    try{if(displayPrice!==null)margin=menuMetrics(menu,catalog,Math.round(displayPrice/(1+rate/100)*100)/100).marginPercentage;}catch{}
    const category=catalog.categories.find(row=>row.id===menu.categoryId)?.name;
    return <tr key={menu.id} tabIndex={listBusy?-1:0} data-selected={bulk.rowCheckbox(menu).checked} aria-label={"Open "+menu.name} className={!menu.isActive?styles.archivedRow:undefined} onClick={()=>{if(!listBusy)edit(menu);}} onKeyDown={event=>{if(!listBusy&&event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();edit(menu);}}}>
     <td><CatalogueCheckbox {...bulk.rowCheckbox(menu)} disabled={listBusy}><button className={styles.itemName} disabled={listBusy} onClick={event=>{event.stopPropagation();edit(menu);}}>{menu.name}</button><small className={styles.id}>{menu.id}</small></CatalogueCheckbox></td>
     <td>{MENU_TYPE_LABELS[menu.type]}</td><td>{category??"—"}</td><td>{displayPrice===null?"—":money.format(displayPrice)}</td>
     <td>{margin===null?"—":percent.format(margin)+"%"}</td><td><time dateTime={menu.updatedAt}>{date.format(new Date(menu.updatedAt))} WITA</time></td>
    </tr>;
   })}{!visible.length&&<tr><td colSpan={6} className={styles.empty}>{catalog.menus.length?"No matching Menu entries.":"No Menu entries yet."}</td></tr>}</tbody></table></div>
  </>}
  {deleting&&<div className={styles.dialogBackdrop}><section className={styles.dialog} role="alertdialog" aria-modal="true" aria-labelledby="delete-menu-title"><h2 id="delete-menu-title">Delete {deleting.name}?</h2><p>Menu entries with references or pricing history must be archived.</p><div className={styles.buttons}><button autoFocus className={styles.secondary} disabled={busy} onClick={()=>setDeleting(null)}>Cancel</button><button className={styles.deleteButton} disabled={busy} onClick={()=>void remove(deleting)}>Delete</button></div></section></div>}
 </main>;
}
