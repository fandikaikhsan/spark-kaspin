import Link from "next/link";
import {notFound,redirect} from "next/navigation";
import {ItemError} from "@/lib/items/model";
import {requireItemManager} from "@/lib/items/auth";
import {CHANNELS,CHANNEL_LABELS,parseMenuId,priceChange,type PricingSnapshot} from "@/lib/menu/model";
import {loadStorePricingHistory} from "@/lib/menu/service";
import {listStores} from "@/lib/stores";
import {CatalogueBreadcrumb} from "@/components/catalogue-navigation";
import styles from "@/components/items.module.css";
import css from "@/components/menus.module.css";

export const dynamic="force-dynamic";
const money=new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:2});
const percent=new Intl.NumberFormat("id-ID",{maximumFractionDigits:2,minimumFractionDigits:0});
const date=new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Makassar"});

function Price({previous,current}:{previous?:PricingSnapshot|null;current?:PricingSnapshot|null}){
 const value=current?.effectivePrice;
 const delta=priceChange(previous?.effectivePrice,value);
 return <>
  <span className={css.historyPrice}>{value==null?"—":money.format(value)}</span>
  {delta&&<span className={css.historyDelta+" "+(delta.direction==="up"?css.historyUp:css.historyDown)}
   aria-label={delta.percent===null?"Increased from zero":(delta.direction==="up"?"Increased ":"Decreased ")+percent.format(Math.abs(delta.percent))+" percent"}>
   {delta.direction==="up"?"▲":"▼"} {delta.percent===null?"from zero":percent.format(Math.abs(delta.percent))+"%"}
  </span>}
  <small className={styles.id}>{current?.active?"Active":"Inactive"}{current&&current.price===null&&value!=null?" · Inherited":""}</small>
  {current?.preTaxPrice!=null&&current.taxRate>0&&<small className={styles.id}>{money.format(current.preTaxPrice)} before {percent.format(current.taxRate)}% tax</small>}
 </>;
}

function cursor(value:string|undefined){
 const number=Number(value);
 return Number.isSafeInteger(number)&&number>0?number:undefined;
}

export default async function PriceHistoryPage({params,searchParams}:{
 params:Promise<{id:string}>;searchParams:Promise<{store?:string;pricingStore?:string;before?:string;legacyBefore?:string}>;
}){
 const {id:rawId}=await params;
 const search=await searchParams;
 const basePath="/menu/"+encodeURIComponent(rawId)+"/price-history";
 const activeStore=search.store?"&store="+encodeURIComponent(search.store):"";
 try{await requireItemManager();}
 catch(error){
  if(error instanceof ItemError&&error.status===401)redirect("/login?next="+encodeURIComponent(basePath+"?pricingStore="+encodeURIComponent(search.pricingStore??search.store??"")+activeStore));
  return <main className={styles.shell}><h1>Manager access required</h1><Link href="/menu">Back to Menu</Link></main>;
 }
 let id:string;
 try{id=parseMenuId(rawId);}catch{notFound();}
 const stores=await listStores();
 const store=stores.find(store=>store.id===(search.pricingStore??search.store))??stores.find(store=>store.active);
 if(!store)notFound();
 const history=await loadStorePricingHistory(id,store.id,cursor(search.before),cursor(search.legacyBefore));
 if(!history.name)notFound();
 const path=basePath+"?pricingStore="+encodeURIComponent(store.id)+activeStore;
 const revisions=history.revisions.slice(0,25);
 const earlier=history.earlier.slice(0,25);
 return <main className={styles.shell}>
  <CatalogueBreadcrumb kind="menu" className={styles.detailTitleCard} history={{title:"Price History",recordHref:"/menu?edit="+encodeURIComponent(id)+"&pricingStore="+encodeURIComponent(store.id)+activeStore,backLabel:"Back to Menu entry"}}/>
  <p className={css.historyCaption}>{history.name} · {store.name}</p>
  <div className={styles.listWrap}><table className={styles.table+" "+css.historyTable}>
   <thead><tr><th scope="col">Saved</th>{CHANNELS.map(channel=><th key={channel} scope="col">{CHANNEL_LABELS[channel]}</th>)}</tr></thead>
   <tbody>{revisions.map(revision=><tr key={revision.id}>
    <td><time dateTime={revision.changed_at}>{date.format(new Date(revision.changed_at))} WITA</time><small className={styles.id}>{revision.changed_by}</small></td>
    {CHANNELS.map(channel=><td key={channel}><Price previous={revision.previous[channel]} current={revision.current[channel]}/></td>)}
   </tr>)}
   {!revisions.length&&<tr><td colSpan={5} className={styles.empty}>No store-wide pricing revisions yet.</td></tr>}</tbody>
  </table></div>
  {(search.before||history.revisions.length>25)&&<nav className={css.historyActions} aria-label="Store pricing pages">
   {search.before&&<Link className={styles.secondary} href={path}>Latest revisions</Link>}
   {history.revisions.length>25&&<Link className={styles.secondary} href={path+"&before="+revisions.at(-1)?.id}>Older revisions</Link>}
  </nav>}
  {earlier.length>0&&<section className={css.earlierHistory} aria-label="Earlier channel saves">
   <h2>Earlier channel saves</h2>
   <div className={styles.listWrap}><table className={styles.table+" "+css.historyTable}>
    <thead><tr><th scope="col">Saved</th><th scope="col">Channel</th><th scope="col">Previous Price</th><th scope="col">Saved Price</th></tr></thead>
    <tbody>{earlier.map(event=><tr key={event.id}><td><time dateTime={event.changed_at}>{date.format(new Date(event.changed_at))} WITA</time><small className={styles.id}>{event.changed_by}</small></td>
     <td>{CHANNEL_LABELS[event.channel]}</td><td><Price current={event.previous}/></td><td><Price previous={event.previous} current={event.current}/></td></tr>)}</tbody>
   </table></div>
   {history.earlier.length>25&&<nav className={css.historyActions} aria-label="Earlier channel pricing pages"><Link className={styles.secondary} href={path+"&legacyBefore="+earlier.at(-1)?.id}>Older channel saves</Link></nav>}
  </section>}
 </main>;
}
