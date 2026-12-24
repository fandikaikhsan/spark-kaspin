import {requireItemManager,itemErrorResponse,readItemBody} from "@/lib/items/auth";
import {parseMenuInput} from "@/lib/menu/model";
import {loadMenuCatalog,saveMenu} from "@/lib/menu/service";
export const dynamic="force-dynamic";
export async function GET(){try{await requireItemManager();return Response.json(await loadMenuCatalog(),{headers:{"Cache-Control":"no-store"}});}catch(error){return itemErrorResponse(error);}}
export async function POST(request:Request){try{const actor=await requireItemManager();const input=parseMenuInput(await readItemBody(request));return Response.json({id:await saveMenu(null,input,actor)},{status:201,headers:{"Cache-Control":"no-store"}});}catch(error){return itemErrorResponse(error);}}
