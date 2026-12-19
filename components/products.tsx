"use client";
import {useCallback,useEffect,useState} from "react";
import {Icon} from "./dashboard-charts";
import {canLeaveCatalogueEditor} from "./catalogue-checkpoint";
import {ProductForm} from "./product-editor";
import {CatalogueToolbar,CatalogueStatus,compareCatalogueRows,matchesCatalogueStatus,useCataloguePagination} from "./catalogue-toolbar";
import {applyCatalogueChange,CatalogueBulkActions,CatalogueCheckbox,useCatalogueBulkActions} from "./catalogue-bulk-actions";
import {CatalogueBackLink,catalogueReturn,useCatalogueRecord} from "./catalogue-navigation";
import {calculateProduct,type Catalog,type Product,type ProductInput} from "@/lib/catalogue-products/model";
import styles from "./items.module.css";
import recipe from "./recipe-products.module.css";
const money=new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:2});
const date=new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"numeric",year:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Makassar"});
async function responseError(response:Response){if(response.status===401)window.location.assign("/login?next=/products");const body=await response.json().catch(()=>null);return body?.error||"Could not update Products";}
export function Products({initialCatalog,initialError,initialMessage=null,startCreating=false}:{initialCatalog:Catalog;initialError:string|null;initialMessage?:string|null;startCreating?:boolean}){
 const [catalog,setCatalog]=useState(initialCatalog),[error,setError]=useState(initialError),[message,setMessage]=useState<string|null>(initialMessage),[search,setSearch]=useState(""),[creating,setCreating]=useState(startCreating&&!initialError),[duplicate,setDuplicate]=useState<Product|null>(null),[busy,setBusy]=useState(false),[deleting,setDeleting]=useState<Product|null>(null);
 const {id:editingId,update:openRecord}=useCatalogueRecord("product");
 const editor=creating?"new":catalog.products.find(product=>product.id===editingId)??null;
 const [status,setStatus]=useState("active"),[category,setCategory]=useState(""),[trackStock,setTrackStock]=useState(""),[sort,setSort]=useState("name-asc");
 const visible=catalog.products.filter(product=>matchesCatalogueStatus(product.isActive,status)
  &&(!category||product.categoryId===category)&&(!trackStock||product.trackStock===(trackStock==="yes"))
  &&(product.name+" "+product.id).toLowerCase().includes(search.trim().toLowerCase()))
  .sort((a,b)=>compareCatalogueRows(a,b,sort));
 const queryKey=JSON.stringify([search,status,category,trackStock,sort]);
 const {pageRows,pagination}=useCataloguePagination(visible,queryKey);
 const bulk=useCatalogueBulkActions({rows:visible,pageRows,queryKey,endpoint:"/api/products",refresh,responseError,
  onStart:()=>{setError(null);setMessage(null);},
  onApplied:(ids,action)=>setCatalog(previous=>({...previous,products:applyCatalogueChange(previous.products,ids,action)})),
 });
 const listBusy=busy||bulk.busy;
 const close=useCallback(()=>{if(!canLeaveCatalogueEditor())return;openRecord();setCreating(false);setDuplicate(null);},[openRecord]);
 function edit(product:Product){openRecord(product.id);setCreating(false);setDuplicate(null);setError(null);setMessage(null);}function copy(product:Product){setDuplicate(product);setCreating(true);setError(null);}
 useEffect(()=>{
  const showList=(event:Event)=>{if((event as CustomEvent<{path:string}>).detail?.path==="/products")close();};
  window.addEventListener("catalogue:show-list",showList);
  return ()=>window.removeEventListener("catalogue:show-list",showList);
 },[close]);
 async function refresh(){
  const response=await fetch("/api/products",{cache:"no-store"});
  if(!response.ok)throw new Error(await responseError(response));
  const refreshed:Catalog=await response.json();
  setCatalog(refreshed);
  return refreshed;
 }
 async function save(input:ProductInput,saveRecipe:boolean,onSaved:()=>void){
  setBusy(true);setError(null);setMessage(null);
  try{
   const current=editor!=="new"?editor:null;
   const response=await fetch(current?"/api/products/"+encodeURIComponent(current.id):"/api/products",{
    method:current?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),
   });
   if(!response.ok)throw new Error(await responseError(response));
   const url=new URL("/products",window.location.origin);
   const currentQuery=new URLSearchParams(window.location.search);
   const store=currentQuery.get("store");
   const back=catalogueReturn(currentQuery.get("back"));
   if(store)url.searchParams.set("store",store);
   if(saveRecipe||back){
    const saved=await response.json().catch(()=>null);
    if(typeof saved?.id==="string")url.searchParams.set("edit",saved.id);
    if(back)url.searchParams.set("back",back.href);
   }
   url.searchParams.set("saved",saveRecipe?"recipe":"product");
   onSaved();
   window.location.replace(url.href);
  }catch(error){setBusy(false);throw error;}
 }
 async function archive(product:Product){setBusy(true);setError(null);try{const response=await fetch("/api/products/"+encodeURIComponent(product.id),{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:product.isActive?"archive":"restore"})});if(!response.ok)throw new Error(await responseError(response));close();await refresh();setMessage(product.name+(product.isActive?" archived.":" restored."));}catch(error){setError(error instanceof Error?error.message:"Could not archive Product");}finally{setBusy(false);}}
 async function remove(product:Product){setBusy(true);setError(null);try{const response=await fetch("/api/products/"+encodeURIComponent(product.id),{method:"DELETE"});if(!response.ok)throw new Error(await responseError(response));setDeleting(null);close();await refresh();setMessage(product.name+" deleted.");}catch(error){setError(error instanceof Error?error.message:"Could not delete Product");}finally{setBusy(false);}}
 return <main className={styles.shell}>
  {editor!==null&&<nav className={styles.breadcrumb} aria-label="Breadcrumb"><span>Catalogue</span><span>/</span><button type="button" disabled={busy} onClick={close}>Products</button><CatalogueBackLink /></nav>}
  {error&&<div className="error" role="alert">{error}</div>}{message&&<div className="notice" role="status">{message}</div>}
  {editor!==null?<ProductForm key={editor==="new"?"new-"+(duplicate?.id||""):editor.id+"-"+editor.updatedAt} existing={editor==="new"?null:editor} duplicate={duplicate} catalog={catalog} busy={busy} onCancel={close} onSave={save} onCategory={category=>setCatalog(previous=>({...previous,categories:[...(previous.categories||[]).filter(row=>row.id!==category.id),category].sort((a,b)=>a.name.localeCompare(b.name))}))} onDuplicate={()=>editor!=="new"&&canLeaveCatalogueEditor()&&copy(editor)} onArchive={()=>editor!=="new"&&canLeaveCatalogueEditor()&&void archive(editor)} onDelete={()=>editor!=="new"&&canLeaveCatalogueEditor()&&setDeleting(editor)}/>:<>
   <CatalogueToolbar title="Products" label="Search products" search={search} onSearch={setSearch} pagination={pagination}
    sort={sort} onSort={setSort} filtered={status!=="active"||Boolean(category||trackStock)}
    onClearFilters={()=>{setStatus("active");setCategory("");setTrackStock("");}}
    filters={<>
     <CatalogueStatus value={status} onChange={setStatus}/>
     <label>Category<select value={category} onChange={event=>setCategory(event.target.value)}><option value="">All categories</option>{catalog.categories?.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
     <label>Track Physical Stock<select value={trackStock} onChange={event=>setTrackStock(event.target.value)}><option value="">All products</option><option value="yes">Enabled</option><option value="no">Disabled</option></select></label>
    </>}
    actions={<><button className={styles.secondary} disabled={listBusy} aria-label="Refresh products" onClick={()=>{setBusy(true);setError(null);void refresh().catch(error=>setError(error.message)).finally(()=>setBusy(false));}}><Icon name="refresh"/></button><button className={styles.primary} disabled={listBusy||Boolean(initialError&&catalog.items.length===0)} onClick={()=>{setCreating(true);setDuplicate(null);setError(null);setMessage(null);}}><Icon name="plus"/> New product</button></>}/>
   <CatalogueBulkActions selection={bulk} disabled={listBusy}/>
   <div className={styles.listWrap} aria-busy={listBusy}><table className={styles.table+" "+recipe.productTable}><thead><tr><th scope="col"><CatalogueCheckbox {...bulk.pageCheckbox} label="Select all on this page" disabled={listBusy||bulk.pageCheckbox.disabled}>Name / ID</CatalogueCheckbox></th><th>Category</th><th>Cost</th><th>Track Physical Stock</th><th>Last updated</th></tr></thead><tbody>{pageRows.map(product=>{
    let cost:string;try{cost=money.format(calculateProduct(product,catalog.items,catalog.products).unitCost)+" / "+product.baseUom;}catch{cost="Recipe needs attention";}
    return <tr key={product.id} tabIndex={listBusy?-1:0} data-selected={bulk.rowCheckbox(product).checked} aria-label={"Open "+product.name} className={!product.isActive?styles.archivedRow:undefined} onClick={()=>{if(!listBusy)edit(product);}} onKeyDown={event=>{if(!listBusy&&event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();edit(product);}}}><td><CatalogueCheckbox {...bulk.rowCheckbox(product)} disabled={listBusy}><button className={styles.itemName} disabled={listBusy} onClick={event=>{event.stopPropagation();edit(product);}}>{product.name}</button><small className={styles.id}>{product.id}</small></CatalogueCheckbox></td><td>{catalog.categories?.find(category=>category.id===product.categoryId)?.name??"—"}</td><td>{cost}</td><td>{product.trackStock?"Yes":"No"}</td><td><time dateTime={product.updatedAt}>{date.format(new Date(product.updatedAt))} WITA</time></td></tr>;
   })}{!visible.length&&<tr><td colSpan={5} className={styles.empty}>{catalog.products.length?"No matching Products.":"No Products yet. Create your first recipe."}</td></tr>}</tbody></table></div>
  </>}
  {deleting&&<div className={styles.dialogBackdrop}><section className={styles.dialog} role="alertdialog" aria-modal="true" aria-labelledby="delete-product-title"><h2 id="delete-product-title">Delete {deleting.name}?</h2><p>This removes its recipe and units. Used Products must be archived.</p><div className={styles.buttons}><button autoFocus className={styles.secondary} disabled={busy} onClick={()=>setDeleting(null)}>Cancel</button><button className={styles.deleteButton} disabled={busy} onClick={()=>void remove(deleting)}>Delete</button></div></section></div>}
 </main>;
}
