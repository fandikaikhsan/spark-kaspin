import Link from "next/link";
import {notFound,redirect} from "next/navigation";
import {requireItemManager} from "@/lib/items/auth";
import {ItemError} from "@/lib/items/model";
import {parseProductId} from "@/lib/catalogue-products/model";
import {loadRecipeHistory} from "@/lib/catalogue-products/service";
import {RecipeHistory} from "@/components/recipe-history";
import styles from "@/components/items.module.css";

export const dynamic="force-dynamic";

export default async function ProductRecipeHistoryPage({params,searchParams}:{
 params:Promise<{id:string}>;searchParams:Promise<{before?:string;store?:string}>;
}){
 const {id:rawId}=await params;
 const search=await searchParams;
 const path="/products/"+encodeURIComponent(rawId)+"/recipe-history";
 const store=search.store?"&store="+encodeURIComponent(search.store):"";
 try{await requireItemManager();}
 catch(error){
  if(error instanceof ItemError&&error.status===401)redirect("/login?next="+encodeURIComponent(path+(store?"?"+store.slice(1):"")));
  return <main className={styles.shell}><h1>Manager access required</h1><Link href="/products">Back to Products</Link></main>;
 }
 let id:string;
 try{id=parseProductId(rawId);}catch{notFound();}
 const cursor=Number(search.before);
 const {name,versions}=await loadRecipeHistory(id,Number.isSafeInteger(cursor)&&cursor>0?cursor:undefined);
 if(!name)notFound();
 return <main className={styles.shell}>
  <nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link href={"/products?edit="+encodeURIComponent(id)+store}>Products</Link><span>/</span><span>Recipe History</span></nav>
  <header className={styles.pageHeading}><div><p>{name}</p><h1>Recipe History</h1></div></header>
  <RecipeHistory versions={versions.slice(0,25)}/>
  <nav className={styles.buttons} aria-label="Recipe history pages">
   {search.before&&<Link className={styles.secondary} href={path+(store?"?"+store.slice(1):"")}>Latest versions</Link>}
   {versions.length>25&&<Link className={styles.secondary} href={path+"?before="+versions[24].version+store}>Older versions</Link>}
  </nav>
 </main>;
}
