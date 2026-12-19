"use client";
import {useCallback,useEffect,useMemo,useState} from "react";
import styles from "./items.module.css";
import {Icon} from "./dashboard-charts";
import {ItemForm} from "./item-editor";
import {itemCost,type Item,type ItemInput} from "@/lib/items/model";
import type { Category } from "@/lib/products/model";
import {CatalogueToolbar,CatalogueStatus,catalogueSortOptions,compareCatalogueRows,matchesCatalogueStatus,useCataloguePagination} from "./catalogue-toolbar";
import {applyCatalogueChange,CatalogueBulkActions,CatalogueCheckbox,useCatalogueBulkActions} from "./catalogue-bulk-actions";
import {CatalogueBackLink,useCatalogueRecord} from "./catalogue-navigation";
const money=new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:2});
const quantity=new Intl.NumberFormat("id-ID",{maximumFractionDigits:9});
const date=new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"numeric",year:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Makassar"});
function purchaseSummary(item:Item){return (item.purchasing||[]).map(row=>money.format(row.price).replace(/^Rp\s*/,"Rp")+" per "+quantity.format(row.quantity)+" "+row.unitName+(row.supplier.trim()?" at "+row.supplier.trim():""));}
async function responseError(response:Response,fallback:string){if(response.status===401)window.location.assign("/login?next=/items");const body=await response.json().catch(()=>null);return typeof body?.error==="string"?body.error:fallback;}
export function Items({initialItems,initialCategories,initialError,startCreating=false}:{initialItems:Item[];initialCategories:Category[];initialError:string|null;startCreating?:boolean}){
  const [items,setItems]=useState(initialItems),[search,setSearch]=useState(""),[status,setStatus]=useState("active"),[mainUnit,setMainUnit]=useState(""),[supplier,setSupplier]=useState(""),[sort,setSort]=useState("name-asc"),[creating,setCreating]=useState(startCreating&&!initialError),[duplicate,setDuplicate]=useState<Item|null>(null);
  const {id:editingId,update:openRecord}=useCatalogueRecord("item");
  const editor=creating?"new":items.find(item=>item.id===editingId)??null;
  const [categories,setCategories]=useState(initialCategories),[category,setCategory]=useState("");
  const [deleting,setDeleting]=useState<Item|null>(null),[loading,setLoading]=useState(false),[mutating,setMutating]=useState(false),[error,setError]=useState(initialError),[message,setMessage]=useState<string|null>(null),[available,setAvailable]=useState(!initialError);
  const close=useCallback(()=>{openRecord();setCreating(false);setDuplicate(null);},[openRecord]);
  useEffect(()=>{
    const showList=(event:Event)=>{if((event as CustomEvent<{path:string}>).detail?.path==="/items"){close();setDeleting(null);setError(null);setMessage(null);}};
    window.addEventListener("catalogue:show-list",showList);
    return ()=>window.removeEventListener("catalogue:show-list",showList);
  },[close]);
  const mainUnits=[...new Set(items.map(item=>item.baseUom))].sort((a,b)=>a.localeCompare(b));
  const suppliers=[...new Set(items.flatMap(item=>(item.purchasing||[]).map(row=>row.supplier.trim()).filter(Boolean)))].sort((a,b)=>a.localeCompare(b));
  const visible=useMemo(()=>items.filter(item=>matchesCatalogueStatus(item.isActive,status)&&(!category||item.categoryId===category)&&(!mainUnit||item.baseUom===mainUnit)&&(!supplier||item.purchasing?.some(row=>row.supplier.trim()===supplier))&&`${item.name} ${item.id} ${item.notes||""} ${purchaseSummary(item).join(" ")}`.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>{
    if(sort==="cost-asc"||sort==="cost-desc")return (itemCost(a).unitCost-itemCost(b).unitCost)*(sort==="cost-asc"?1:-1)||compareCatalogueRows(a,b,"name-asc");
    return compareCatalogueRows(a,b,sort);
  }),[items,status,category,mainUnit,supplier,search,sort]);
  const queryKey=JSON.stringify([search,status,category,mainUnit,supplier,sort]);
  const {pageRows,pagination}=useCataloguePagination(visible,queryKey);
  const bulk=useCatalogueBulkActions({rows:visible,pageRows,queryKey,endpoint:"/api/items",refresh,
    responseError:response=>responseError(response,"Could not update item"),
    onStart:()=>{setError(null);setMessage(null);},
    onApplied:(ids,action)=>setItems(previous=>applyCatalogueChange(previous,ids,action)),
  });
  const listBusy=loading||mutating||bulk.busy;
 function edit(item:Item){openRecord(item.id);setCreating(false);setDuplicate(null);setError(null);setMessage(null);}function copy(item:Item){setDuplicate(item);setCreating(true);setError(null);setMessage(null);}
  async function refresh(){
    setLoading(true);
    try {
      const [itemsResponse,categoriesResponse]=await Promise.all([
        fetch("/api/items",{cache:"no-store"}),
        fetch("/api/categories?scope=item",{cache:"no-store"}),
      ]);
      if(!itemsResponse.ok)throw new Error(await responseError(itemsResponse,"Could not load items"));
      if(!categoriesResponse.ok)throw new Error(await responseError(categoriesResponse,"Could not load Item categories"));
      const [itemData,categoryData]=await Promise.all([itemsResponse.json(),categoriesResponse.json()]);
      setItems(itemData.items);setCategories(categoryData.categories);setAvailable(true);return true;
    }catch(error){setError(error instanceof Error?error.message:"Could not load items");setAvailable(false);return false;}
    finally{setLoading(false);}
  }
  async function save(input:ItemInput){setMutating(true);setError(null);setMessage(null);try{const existing=editor&&editor!=="new"?editor:null;const response=await fetch(existing?`/api/items/${encodeURIComponent(existing.id)}`:"/api/items",{method:existing?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});if(!response.ok)throw new Error(await responseError(response,"Could not save item"));close();const ok=await refresh();setMessage(ok?`${input.name} ${existing?"updated":"created"}.`:"Saved. Refresh to load the latest catalogue.");}finally{setMutating(false);}}
  async function archive(item:Item){setMutating(true);setError(null);setMessage(null);try{const response=await fetch(`/api/items/${encodeURIComponent(item.id)}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:item.isActive===false?"restore":"archive"})});if(!response.ok)throw new Error(await responseError(response,"Could not update archive status"));close();await refresh();setMessage(`${item.name} ${item.isActive===false?"restored":"archived"}.`);}catch(error){setError(error instanceof Error?error.message:"Could not update item");}finally{setMutating(false);}}
  async function remove(item:Item){setMutating(true);setError(null);try{const response=await fetch(`/api/items/${encodeURIComponent(item.id)}`,{method:"DELETE"});if(!response.ok)throw new Error(await responseError(response,"Could not delete item"));setDeleting(null);close();await refresh();setMessage(`${item.name} deleted.`);}catch(error){setError(error instanceof Error?error.message:"Could not delete item");}finally{setMutating(false);}}
  return <main className={styles.shell}>
    {editor!==null&&<nav className={styles.breadcrumb} aria-label="Breadcrumb"><span>Catalogue</span><span>/</span><button type="button" disabled={mutating} onClick={close}>Items</button><CatalogueBackLink /></nav>}
    {error&&<div className="error" role="alert">{error}</div>}{message&&<div className="notice" role="status">{message}</div>}
    {editor!==null?<ItemForm key={editor==="new"?"new-"+(duplicate?.id||""):editor.id} existing={editor==="new"?null:editor} duplicate={duplicate} categories={categories} onCategory={entry=>setCategories(previous=>[...previous,entry].sort((a,b)=>a.name.localeCompare(b.name)))} busy={mutating} onCancel={close} onSave={save} onDuplicate={()=>editor!=="new"&&copy(editor)} onArchive={()=>editor!=="new"&&void archive(editor)} onDelete={()=>editor!=="new"&&setDeleting(editor)}/>:<>
      <CatalogueToolbar title="Items" label="Search items" search={search} onSearch={setSearch} pagination={pagination}
        sort={sort} onSort={setSort} sortOptions={[...catalogueSortOptions,["cost-asc","Cost: Low to high"],["cost-desc","Cost: High to low"]]}
        filtered={status!=="active"||Boolean(category||mainUnit||supplier)} onClearFilters={()=>{setStatus("active");setCategory("");setMainUnit("");setSupplier("");}}
        filters={<>
          <CatalogueStatus value={status} onChange={setStatus}/>
          <label>Category<select value={category} onChange={event=>setCategory(event.target.value)}><option value="">All categories</option>{categories.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
          <label>Main Unit<select value={mainUnit} onChange={event=>setMainUnit(event.target.value)}><option value="">All main units</option>{mainUnits.map(unit=><option key={unit} value={unit}>{unit}</option>)}</select></label>
          <label>Supplier<select value={supplier} onChange={event=>setSupplier(event.target.value)}><option value="">All suppliers</option>{suppliers.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
        </>}
        actions={<><button className={styles.secondary} disabled={listBusy} aria-label="Refresh items" title="Refresh items" onClick={()=>{setError(null);void refresh();}}><Icon name="refresh"/></button><button className={styles.primary} disabled={!available||listBusy} onClick={()=>{setCreating(true);setDuplicate(null);setMessage(null);setError(null);}}><Icon name="plus"/> New item</button></>}/>
      <CatalogueBulkActions selection={bulk} disabled={listBusy}/>
      <section aria-label="Item catalogue" aria-busy={listBusy}><div className={styles.listWrap}><table className={styles.table}><thead><tr><th scope="col"><CatalogueCheckbox {...bulk.pageCheckbox} label="Select all on this page" disabled={listBusy||bulk.pageCheckbox.disabled}>Name / ID</CatalogueCheckbox></th><th>Cost</th><th>Purchase</th><th>Last updated</th></tr></thead><tbody>{pageRows.map(item=>{const purchase=purchaseSummary(item)[0];return <tr key={item.id} className={item.isActive===false?styles.archivedRow:undefined} tabIndex={listBusy?-1:0} data-selected={bulk.rowCheckbox(item).checked} aria-label={"Open "+item.name} onClick={()=>{if(!listBusy)edit(item);}} onKeyDown={event=>{if(!listBusy&&event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();edit(item);}}}><td><CatalogueCheckbox {...bulk.rowCheckbox(item)} disabled={listBusy}><button className={styles.itemName} disabled={listBusy} onClick={event=>{event.stopPropagation();edit(item);}}>{item.name}</button><small className={styles.id}>{item.id}{item.isActive===false&&" \u00b7 Archived"}</small></CatalogueCheckbox></td><td className={styles.costCell}>{money.format(itemCost(item).unitCost)} / {item.baseUom}</td><td className={styles.purchaseSummary} title={purchase}>{purchase||"\u2014"}</td><td><time dateTime={item.updatedAt}>{date.format(new Date(item.updatedAt))} WITA</time></td></tr>;})}{!visible.length&&<tr><td colSpan={4} className={styles.empty}>{loading?"Loading items...":!available?"Items are unavailable. Refresh to try again.":"No items found."}</td></tr>}</tbody></table></div></section>
    </>}
    {deleting&&<div className={styles.dialogBackdrop}><section className={styles.dialog} role="alertdialog" aria-modal="true" aria-labelledby="delete-item-heading"><h2 id="delete-item-heading">Delete {deleting.name}?</h2><p>This permanently removes this unused item and its units.</p><div className={styles.buttons}><button autoFocus className={styles.secondary} disabled={mutating} onClick={()=>setDeleting(null)}>Cancel</button><button className={styles.deleteButton} disabled={mutating} onClick={()=>void remove(deleting)}>{mutating?"Deleting...":"Delete item"}</button></div></section></div>}
  </main>;
}
