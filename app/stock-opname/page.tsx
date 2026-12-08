import Link from "next/link";
import { redirect } from "next/navigation";
import { StockOpnameForms } from "@/components/stock-opname-forms";
import { StockOpnameHistory } from "@/components/stock-opname-history";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { listStores, type Store } from "@/lib/stores";
import { listStockOpnames } from "@/lib/stock-opname/service";
import { listStockForms } from "@/lib/stock-opname/form-service";
import type { StockOpname } from "@/lib/stock-opname/model";
import type { StockForm } from "@/lib/stock-opname/forms";
export const dynamic="force-dynamic";
export default async function StockOpname({searchParams}:{searchParams:Promise<{store?:string}>}){
  try{await requireItemManager();}catch(error){if(error instanceof ItemError&&error.status===401)redirect("/login?next=/stock-opname");return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;}
  const parameters=await searchParams;let stores:Store[]=[],submissions:StockOpname[]=[],forms:StockForm[]=[],initialError:string|null=null;
  try{const result=await Promise.all([listStores(true),listStockForms()]);stores=result[0];forms=result[1];stores.sort((a,b)=>Number(b.id===parameters.store)-Number(a.id===parameters.store));if(stores[0])submissions=await listStockOpnames(stores[0].id);}catch(error){initialError=error instanceof Error?error.message:"Could not load stock opname forms";}
  return <><StockOpnameForms initialForms={forms} initialError={initialError}/>{stores[0]&&<StockOpnameHistory key={stores[0].id} initialSubmissions={submissions} storeId={stores[0].id} timeZone={stores[0].timeZone}/>}</>;
}
