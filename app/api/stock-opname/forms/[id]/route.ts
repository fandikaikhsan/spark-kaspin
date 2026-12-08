import { requireItemManager, itemErrorResponse, readItemBody } from "@/lib/items/auth";
import { parseStockUuid } from "@/lib/stock-opname/model";
import { parseFormRevision, parseStockForm } from "@/lib/stock-opname/forms";
import { getStockForm, saveStockForm, deleteStockForm } from "@/lib/stock-opname/form-service";
import { ItemError } from "@/lib/items/model";
export const dynamic = "force-dynamic";
type Context={params:Promise<{id:string}>};
export async function GET(_request:Request,context:Context){
  try{await requireItemManager();const id=parseStockUuid((await context.params).id,"Form");return Response.json({form:await getStockForm(id)},{headers:{"Cache-Control":"no-store"}});}
  catch(error){return itemErrorResponse(error);}
}
export async function PUT(request:Request,context:Context){
  try{await requireItemManager();const id=parseStockUuid((await context.params).id,"Form"),body=await readItemBody(request) as Record<string,unknown>;return Response.json({form:await saveStockForm(id,parseFormRevision(body?.revision),parseStockForm(body))},{headers:{"Cache-Control":"no-store"}});}
  catch(error){return itemErrorResponse(error);}
}
export async function PATCH(request:Request,context:Context){
  try{await requireItemManager();const id=parseStockUuid((await context.params).id,"Form"),body=await readItemBody(request) as Record<string,unknown>;
    if(typeof body?.active!=="boolean")throw new ItemError("Select active or inactive");
    const current=await getStockForm(id);
    return Response.json({form:await saveStockForm(id,parseFormRevision(body.revision),{...current,active:body.active})},{headers:{"Cache-Control":"no-store"}});
  }catch(error){return itemErrorResponse(error);}
}
export async function DELETE(request:Request,context:Context){
  try{await requireItemManager();const id=parseStockUuid((await context.params).id,"Form"),body=await readItemBody(request) as Record<string,unknown>;await deleteStockForm(id,parseFormRevision(body?.revision));return Response.json({deleted:true},{headers:{"Cache-Control":"no-store"}});}
  catch(error){return itemErrorResponse(error);}
}
