import { listStockForms } from "@/lib/stock-opname/form-service";
export const dynamic = "force-dynamic";
// Public form definitions only: no submissions, catalogue prices or management operations.
export async function GET(){
  try{return Response.json({forms:await listStockForms(true)},{headers:{"Cache-Control":"no-store"}});}
  catch{return Response.json({error:"Formulir belum tersedia. Coba lagi sebentar."},{status:503,headers:{"Cache-Control":"no-store"}});}
}
