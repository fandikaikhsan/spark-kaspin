import {requireItemManager,itemErrorResponse,readItemBody} from "@/lib/items/auth";
import {ItemError} from "@/lib/items/model";
import {parseMenuId,parseMenuInput} from "@/lib/menu/model";
import {saveMenu,deleteMenu,setMenuActive} from "@/lib/menu/service";
type Context={params:Promise<{id:string}>};
export async function PATCH(request:Request,context:Context){try{const actor=await requireItemManager();const id=parseMenuId((await context.params).id),body=await readItemBody(request);if(body&&typeof body==="object"&&!Array.isArray(body)&&"action" in body){if(body.action!=="archive"&&body.action!=="restore")throw new ItemError("Unknown Menu action");await setMenuActive(id,body.action==="restore");}else await saveMenu(id,parseMenuInput(body),actor);return Response.json({id},{headers:{"Cache-Control":"no-store"}});}catch(error){return itemErrorResponse(error);}}
export async function DELETE(_request:Request,context:Context){try{await requireItemManager();await deleteMenu(parseMenuId((await context.params).id));return new Response(null,{status:204});}catch(error){return itemErrorResponse(error);}}
