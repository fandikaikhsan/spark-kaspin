import Link from "next/link";
import {notFound,redirect} from "next/navigation";
import {requireItemManager} from "@/lib/items/auth";
import {ItemError} from "@/lib/items/model";
import {parseProductId} from "@/lib/catalogue-products/model";
import {loadRecipeHistory} from "@/lib/catalogue-products/service";
import {RecipeHistory} from "@/components/recipe-history";
import {CatalogueBreadcrumb} from "@/components/catalogue-navigation";
import styles from "@/components/items.module.css";

export const dynamic="force-dynamic";

export default async function ProductRecipeHistoryPage({params,searchParams}:{
 params:Promise<{id:string}>;searchParams:Promise<{before?:string;store?:string;back?:string}>;
}){
 const {id:rawId}=await params;
 const search=await searchParams;
 const path="/products/"+encodeURIComponent(rawId)+"/recipe-history";
 const context=new URLSearchParams();
 if(search.store)context.set("store",search.store);
 if(search.back)context.set("back",search.back);
 const latestHref=path+(context.size?"?"+context:"");
 try{await requireItemManager();}
 catch(error){
  if(error instanceof ItemError&&error.status===401)redirect("/login?next="+encodeURIComponent(latestHref));
  return <main className={styles.shell}><h1>Manager access required</h1><Link href="/products">Back to Products</Link></main>;
 }
 let id:string;
 try{id=parseProductId(rawId);}catch{notFound();}
 const cursor=Number(search.before);
 const {name,versions}=await loadRecipeHistory(id,Number.isSafeInteger(cursor)&&cursor>0?cursor:undefined);
 if(!name)notFound();
 const recordParams=new URLSearchParams(context);
 recordParams.set("edit",id);
 const olderParams=new URLSearchParams(context);
 if(versions.length>25)olderParams.set("before",String(versions[24].version));
 return <main className={styles.shell}>
  <CatalogueBreadcrumb kind="product" className={styles.detailTitleCard} history={{title:"Recipe History",recordHref:"/products?"+recordParams,backLabel:"Back to Product"}}>
   <h1>Recipe History</h1><span className={styles.id}>{name}</span>
  </CatalogueBreadcrumb>
  <RecipeHistory versions={versions.slice(0,25)}/>
  <nav className={styles.buttons} aria-label="Recipe history pages">
   {search.before&&<Link className={styles.secondary} href={latestHref}>Latest versions</Link>}
   {versions.length>25&&<Link className={styles.secondary} href={path+"?"+olderParams}>Older versions</Link>}
  </nav>
 </main>;
}
