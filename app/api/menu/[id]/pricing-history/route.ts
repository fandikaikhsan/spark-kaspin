import {itemErrorResponse,requireItemManager} from "@/lib/items/auth";
import {ItemError} from "@/lib/items/model";
import {CHANNELS,parseMenuId,type Channel} from "@/lib/menu/model";
import {loadPricingHistory} from "@/lib/menu/service";

export const dynamic="force-dynamic";

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 try{
  await requireItemManager();
  const id=parseMenuId((await params).id);
  const search=new URL(request.url).searchParams;
  const storeId=search.get("store")||"";
  const channel=search.get("channel") as Channel;
  const cursor=search.get("before");
  const before=cursor===null?null:Number(cursor);
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(storeId)||!CHANNELS.includes(channel)||
    (before!==null&&(!Number.isSafeInteger(before)||before<1)))throw new ItemError("Choose a valid store and channel");
  return Response.json(await loadPricingHistory(id,storeId,channel,before),{headers:{"Cache-Control":"no-store"}});
 }catch(error){return itemErrorResponse(error);}
}
