import Link from "next/link";
import {redirect} from "next/navigation";
import {requireItemManager} from "@/lib/items/auth";
import {ItemError} from "@/lib/items/model";
import {loadMenuCatalog} from "@/lib/menu/service";
import type {MenuCatalog} from "@/lib/menu/model";
import {Menus} from "@/components/menus";
export const dynamic="force-dynamic";
export default async function MenuPage({searchParams}:{searchParams:Promise<{create?:string;store?:string;edit?:string;pricingStore?:string;saved?:string}>}){
 try{await requireItemManager();}catch(error){if(error instanceof ItemError&&error.status===401)redirect("/login?next=/menu");return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;}
 let catalog:MenuCatalog={menus:[],products:[],items:[],categories:[],stores:[]},error:string|null=null;
 try{catalog=await loadMenuCatalog();}catch(e){error=e instanceof Error?e.message:"Could not load Menu";}
 const params=await searchParams;
 const message=params.saved==="pricing"?"Store pricing saved.":params.saved==="menu"?"Menu saved.":null;
 return <Menus key={(params.edit ?? "")+":"+(params.store??"")} initialCatalog={catalog} initialError={error} initialMessage={message} startCreating={params.create==="1"} initialStoreId={params.store} initialMenuId={params.edit} initialPricingStore={params.pricingStore}/>;
}
