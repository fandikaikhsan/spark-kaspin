import { randomUUID } from "node:crypto";
import { requireItemManager, itemErrorResponse, readItemBody } from "@/lib/items/auth";
import { parseStockForm } from "@/lib/stock-opname/forms";
import { listStockForms, saveStockForm } from "@/lib/stock-opname/form-service";
export const dynamic = "force-dynamic";
export async function GET() {
  try { await requireItemManager(); return Response.json({forms:await listStockForms()}, {headers:{"Cache-Control":"no-store"}}); }
  catch(error){return itemErrorResponse(error);}
}
export async function POST(request: Request) {
  try {
    await requireItemManager(); const body=await readItemBody(request) as {name?:unknown};
    const input=parseStockForm({name:body?.name,active:false,sections:[{id:randomUUID(),name:"New section",note:"",fields:[]}]});
    return Response.json({form:await saveStockForm(null,null,input)},{status:201,headers:{"Cache-Control":"no-store"}});
  } catch(error){return itemErrorResponse(error);}
}
