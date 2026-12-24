import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StockOpnameFormEditor } from "@/components/stock-opname-forms";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { getStockForm, stockFormReferences } from "@/lib/stock-opname/form-service";
import { parseStockUuid } from "@/lib/stock-opname/model";
import { listStores } from "@/lib/stores";
export const dynamic="force-dynamic";
export default async function StockFormEditor({params}:{params:Promise<{id:string}>}){
  try{await requireItemManager();}catch(error){if(error instanceof ItemError&&error.status===401)redirect("/login?next=/stock-opname/forms");return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;}
  const {id}=await params;
  try{parseStockUuid(id,"Form");}catch{notFound();}
  try{const [form,references,stores]=await Promise.all([getStockForm(id),stockFormReferences(),listStores(true)]);return <StockOpnameFormEditor initialForm={form} references={references} stores={stores}/>;}
  catch(error){if(error instanceof ItemError&&error.status===404)notFound();return <main className="shell"><h1>Could not load form</h1><p className="error" role="alert">{error instanceof Error?error.message:"Please reload"}</p><Link href="/stock-opname/forms">All forms</Link></main>;}
}
