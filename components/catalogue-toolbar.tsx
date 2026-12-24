"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "./dashboard-charts";
import { DashboardMenuHeader } from "./dashboard-page-heading";
import styles from "./items.module.css";
import toolbar from "./catalogue-toolbar.module.css";

export const catalogueSortOptions = [
  ["name-asc", "Name: A–Z"],
  ["name-desc", "Name: Z–A"],
  ["updated-desc", "Updated: Newest first"],
  ["updated-asc", "Updated: Oldest first"],
] as const;

export function compareCatalogueRows(a:{name:string;id:string;updatedAt:string}, b:typeof a, sort:string) {
  const byName=a.name.localeCompare(b.name,"en",{numeric:true,sensitivity:"base"})||a.id.localeCompare(b.id);
  if(sort==="name-desc")return -byName;
  if(sort==="updated-asc"||sort==="updated-desc"){
    return (Date.parse(a.updatedAt)-Date.parse(b.updatedAt))*(sort==="updated-asc"?1:-1)||byName;
  }
  return byName;
}

export function CatalogueStatus({value,onChange}:{value:string;onChange:(value:string)=>void}) {
  return <label>Status<select value={value} onChange={event=>onChange(event.target.value)}>
    <option value="active">Active</option><option value="archived">Archived</option><option value="all">All</option>
  </select></label>;
}

export function matchesCatalogueStatus(isActive: boolean|undefined,status: string) {
  return status==="all"||(status==="archived"?isActive===false:isActive!==false);
}

const pageSize=50;
type CataloguePagination={page:number;pageCount:number;first:number;last:number;total:number;onPage:(page:number)=>void};

export function useCataloguePagination<T>(rows:T[],queryKey:string){
  const [selection,setSelection]=useState({page:1,queryKey});
  const pageCount=Math.max(1,Math.ceil(rows.length/pageSize));
  const page=selection.queryKey===queryKey?Math.min(selection.page,pageCount):1;
  if(selection.queryKey!==queryKey||selection.page!==page)setSelection({page,queryKey});
  const start=(page-1)*pageSize;
  return {
    pageRows:rows.slice(start,start+pageSize),
    pagination:{page,pageCount,first:rows.length?start+1:0,last:Math.min(start+pageSize,rows.length),total:rows.length,onPage:(next:number)=>setSelection({page:next,queryKey})},
  };
}

export function CatalogueToolbar({title,label,search,onSearch,pagination,filters,filtered,onClearFilters,sort,onSort,sortOptions=catalogueSortOptions,actions,section="Catalogue",defaultSort="name-asc",wideActions=false,breadcrumb}:{
  title:string;label:string;search:string;onSearch:(search:string)=>void;pagination:CataloguePagination;filters?:ReactNode;filtered?:boolean;
  onClearFilters?:()=>void;sort:string;onSort:(sort:string)=>void;sortOptions?:readonly (readonly [string,string])[];actions:ReactNode;
  section?:string;defaultSort?:string;wideActions?:boolean;breadcrumb?:ReactNode;
}) {
  const group=useId();
  const controls=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    function closeOnOutside(event:PointerEvent){
      if(!controls.current?.contains(event.target as Node)){
        controls.current?.querySelector("details[open]")?.removeAttribute("open");
      }
    }
    document.addEventListener("pointerdown",closeOnOutside);
    return ()=>document.removeEventListener("pointerdown",closeOnOutside);
  },[]);
  const {page,pageCount,first,last,total,onPage}=pagination;
  return <DashboardMenuHeader section={section} title={title} breadcrumb={breadcrumb} headingClassName={toolbar.title}
    className={`${toolbar.bar} ${wideActions ? toolbar.wideActions : ""} ${section === "Inventory" ? toolbar.inventory : ""}`}>
    <div className={toolbar.controls} ref={controls} onKeyDown={event=>{
      if(event.key!=="Escape")return;
      const open=controls.current?.querySelector("details[open]");
      if(!open)return;
      open.removeAttribute("open");open.querySelector("summary")?.focus();
    }}>
      <input className={toolbar.search} aria-label={label} type="search" placeholder={label+"…"} value={search} onChange={event=>onSearch(event.target.value)}/>
      {filters && <details className={toolbar.control} name={group}>
        <summary className={styles.secondary} aria-label="Filter" title="Filter" data-active={filtered}><Icon name="filter"/></summary>
        <div className={toolbar.popover}>
          {filters}
          {filtered&&<button type="button" className={styles.clearFilters} onClick={onClearFilters}>Clear filters</button>}
        </div>
      </details>}
      <details className={toolbar.control} name={group}>
        <summary className={styles.secondary} aria-label="Sort" title="Sort" data-active={sort!==defaultSort}><Icon name="sort"/></summary>
        <div className={toolbar.popover}>
          {sortOptions.map(([value,title])=><label key={value} className={toolbar.sortOption}><input type="radio" name={group+"-sort"} checked={sort===value} onChange={()=>onSort(value)}/>{title}</label>)}
        </div>
      </details>
    </div>
    <div className={`${styles.buttons} ${toolbar.actions}`}>
      <nav className={toolbar.pagination} aria-label={title+" pagination"}>
        <span aria-live="polite">{total?`${first}–${last} / ${total}`:"0 / 0"}</span>
        <div className={toolbar.pageButtons}>
          <button type="button" className={styles.secondary} aria-label="Previous page" title="Previous page" disabled={page===1} onClick={()=>onPage(page-1)}><Icon name="chevronLeft"/></button>
          <button type="button" className={styles.secondary} aria-label="Next page" title="Next page" disabled={page===pageCount} onClick={()=>onPage(page+1)}><Icon name="chevronRight"/></button>
        </div>
      </nav>
      {actions}
    </div>
  </DashboardMenuHeader>;
}
