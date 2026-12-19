import Link from "next/link";
import { redirect } from "next/navigation";
import { StockOpnameForms } from "@/components/stock-opname-forms";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { listStockForms } from "@/lib/stock-opname/form-service";
import type { StockForm } from "@/lib/stock-opname/forms";
export const dynamic="force-dynamic";
export default async function StockOpnameFormsPage(){
  try{await requireItemManager();}catch(error){if(error instanceof ItemError&&error.status===401)redirect("/login?next=/stock-opname/forms");return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;}
  let forms:StockForm[]=[],initialError:string|null=null;
  try{forms=await listStockForms();}catch(error){initialError=error instanceof Error?error.message:"Could not load stock opname forms";}
  return <StockOpnameForms initialForms={forms} initialError={initialError}/>;
}
