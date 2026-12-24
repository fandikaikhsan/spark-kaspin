import {getSupabaseAdmin} from "@/lib/supabase/admin";
import {ItemError,itemUnits} from "@/lib/items/model";
import {loadCatalog} from "@/lib/catalogue-products/service";
import {listCategories} from "@/lib/products/service";
import {listStores} from "@/lib/stores";
import type {Channel,MenuCatalog,MenuEntry,MenuInput,Offering,PricingEvent,StorePricingRevision} from "./model";
function databaseError(error:{code:string;message:string}):never {
 if(["42P01","42703","42883","PGRST202","PGRST205"].includes(error.code))throw new ItemError("Menu database needs updating. Run npm.cmd run local:migrate for local Supabase.",503);
 if(error.code==="P0002")throw new ItemError("Menu entry or Product not found",404);
 if(error.code==="40001")throw new ItemError(error.message.includes("tax settings")?error.message:"The Menu entry or Product changed. Reload before saving.",409);
 if(error.code==="23505")throw new ItemError(error.message.includes("menu_offerings_code_idx")?"This POS / platform code is already linked to another Menu in this store and channel.":"That Menu ID or store/channel offering already exists.",409);
 if(error.code==="23503")throw new ItemError("This Menu, Product or unit is referenced. Archive it instead, or check the selected records.",409);
 if(["23514","22023"].includes(error.code))throw new ItemError(error.message);
 throw new ItemError("Could not load or save Menu: "+error.message,500);
}
type Row={id:string;name:string;type:MenuEntry["type"];parent_menu_id:string|null;category_id:string|null;product_id:string|null;product_unit_id:string|null;item_id:string|null;item_unit_id:string|null;quantity:number;selling_price:number;notes:string;is_active:boolean;used_at:string|null;updated_at:string;offerings:{store_id:string;channel:Offering["channel"];price:number|null;is_available:boolean;external_code:string|null}[]};
export async function loadMenuCatalog():Promise<MenuCatalog>{
 const [catalog,categories,stores]=await Promise.all([loadCatalog(),listCategories(),listStores()]);
 const menus:MenuEntry[]=[];
 for(let offset=0;;offset+=500){
  const {data,error}=await getSupabaseAdmin().from("menu_entries").select("id,name,type,parent_menu_id,category_id,product_id,product_unit_id,item_id,item_unit_id,quantity,selling_price,notes,is_active,used_at,updated_at,offerings:menu_offerings!menu_offerings_menu_id_fkey(store_id,channel,price,is_available,external_code)").order("name").order("id").range(offset,offset+499);
  if(error)databaseError(error);
  for(const row of (data||[]) as unknown as Row[]){const product=catalog.products.find(product=>product.id===row.product_id);
   const item=catalog.items.find(item=>item.id===row.item_id);
   const uom=item?itemUnits(item).find(unit=>unit.id===row.item_unit_id)?.name:product?.units.find(unit=>unit.id===row.product_unit_id)?.name;
   menus.push({id:row.id,name:row.name,type:row.type,parentMenuId:row.parent_menu_id,categoryId:row.category_id,...(row.item_id?{itemId:row.item_id}:{productId:row.product_id??undefined}),uom:uom||"",quantity:Number(row.quantity),sellingPrice:Number(row.selling_price),notes:row.notes,isActive:row.is_active,canDelete:!row.used_at,updatedAt:row.updated_at,offerings:row.offerings.map(offer=>({storeId:offer.store_id,channel:offer.channel,price:offer.price===null?null:Number(offer.price),isAvailable:offer.is_available,externalCode:offer.external_code})).sort((a,b)=>a.storeId.localeCompare(b.storeId)||a.channel.localeCompare(b.channel))});
  }
  if(!data||data.length<500)break;
 }
 return {...catalog,categories,stores,menus};
}
export async function saveMenu(id:string|null,input:MenuInput,actor:{userId:string;username:string}):Promise<string>{
 const {data,error}=await getSupabaseAdmin().rpc("save_menu_store_pricing",{p_id:id,p_input:input,p_actor_id:actor.userId,p_actor_name:actor.username});
 if(error)databaseError(error);
 return data as string;
}
export async function loadStorePricingHistory(id:string,storeId:string,before?:number,legacyBefore?:number){
 const db=getSupabaseAdmin();
 const revisions=db.from("menu_store_pricing_history").select("id,changed_at,changed_by,previous,current").eq("menu_id",id).eq("store_id",storeId).order("id",{ascending:false}).limit(26);
 const [menu,history,first]=await Promise.all([
  db.from("menu_entries").select("name").eq("id",id).maybeSingle(),
  before?revisions.lt("id",before):revisions,
  db.from("menu_store_pricing_history").select("changed_at").eq("menu_id",id).eq("store_id",storeId).order("id").limit(1).maybeSingle(),
 ]);
 for(const result of [menu,history,first])if(result.error)databaseError(result.error);
 const legacy=db.from("menu_pricing_history").select("id,changed_at,changed_by,channel,previous,current")
  .eq("menu_id",id).eq("store_id",storeId).order("id",{ascending:false}).limit(26);
 if(first.data)legacy.lt("changed_at",first.data.changed_at);
 if(legacyBefore)legacy.lt("id",legacyBefore);
 const earlier=await legacy;
 if(earlier.error)databaseError(earlier.error);
 return {
  name:menu.data?.name as string|undefined,
  revisions:(history.data||[]) as StorePricingRevision[],
  earlier:(earlier.data||[]) as (PricingEvent&{channel:Channel})[],
 };
}
export async function loadPricingHistory(id:string,storeId:string,channel:Channel,before:number|null):Promise<PricingEvent[]>{
 let query=getSupabaseAdmin().from("menu_pricing_history")
  .select("id,changed_at,changed_by,previous,current")
  .eq("menu_id",id).eq("store_id",storeId).eq("channel",channel).order("id",{ascending:false}).limit(25);
 if(before!==null)query=query.lt("id",before);
 const {data,error}=await query;
 if(error)databaseError(error);
 return (data||[]) as PricingEvent[];
}
export async function deleteMenu(id:string):Promise<void>{const {error}=await getSupabaseAdmin().rpc("delete_menu_entry",{p_id:id});if(error)databaseError(error);}
export async function setMenuActive(id:string,active:boolean):Promise<void>{const {error}=await getSupabaseAdmin().rpc("set_menu_entry_active",{p_id:id,p_active:active});if(error)databaseError(error);}
