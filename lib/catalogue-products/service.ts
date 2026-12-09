import {getSupabaseAdmin} from "@/lib/supabase/admin";
import {listItems} from "@/lib/items/service";
import {ItemError} from "@/lib/items/model";
import {listCatalogueCategories} from "@/lib/catalogue-categories";
import {calculateProduct,type Catalog,type Product,type ProductInput,type RecipeVersion} from "./model";

function databaseError(error:{code:string;message:string}):never {
  if(["42P01","42703","42883","PGRST202","PGRST205"].includes(error.code))throw new ItemError("Products database needs updating. Run npm.cmd run local:migrate for local Supabase.",503);
  if(error.code==="P0002")throw new ItemError("Product not found",404);
  if(error.code==="40001")throw new ItemError("The product or its ingredients changed. Reload before saving.",409);
  if(error.code==="23505")throw new ItemError("That Product ID or unit name already exists.",409);
  if(error.code==="23503")throw new ItemError("This product or unit is used by another record. Archive it instead, or check its ingredients.",409);
  if(["23514","22023"].includes(error.code))throw new ItemError(error.message);
  throw new ItemError("Could not load or save Products: "+error.message,500);
}
type Row={id:string;name:string;main_uom:string;yield_qty:number;yield_unit_id:string;track_stock:boolean;notes:string;is_active:boolean;used_at:string|null;main_unit_id:string;updated_at:string;category_id:string|null;misc_cost_enabled:boolean;misc_cost_percentage:number;
  units:{id:string;name:string;conversion:number;is_active:boolean;used_at:string|null}[];
  ingredients:{position:number;item_id:string|null;component_product_id:string|null;quantity:number;item_unit_id:string|null;component_unit_id:string|null}[]};
export async function loadCatalog():Promise<Catalog> {
  const [items,categories]=await Promise.all([listItems(),listCatalogueCategories("product")]);const products:Product[]=[],rows:Row[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await getSupabaseAdmin().from("catalog_products").select("id,name,main_uom,main_unit_id,yield_qty,yield_unit_id,track_stock,notes,is_active,used_at,updated_at,category_id,misc_cost_enabled,misc_cost_percentage,units:catalog_product_units!catalog_product_units_product_id_fkey(id,name,conversion,is_active,used_at),ingredients:catalog_product_ingredients!catalog_product_ingredients_product_id_fkey(position,item_id,component_product_id,quantity,item_unit_id,component_unit_id)").order("name").order("id").range(offset,offset+499);
    if(error)databaseError(error);rows.push(...(data||[]) as unknown as Row[]);if(!data||data.length<500)break;
  }
  const unitNames=new Map([...items.flatMap(item=>(item.units||[]).map(unit=>[unit.id,unit.name] as const)),...rows.flatMap(row=>row.units.map(unit=>[unit.id,unit.name] as const))]);
  for(const row of rows)products.push({id:row.id,name:row.name,baseUom:row.main_uom,yieldQuantity:Number(row.yield_qty),yieldUom:unitNames.get(row.yield_unit_id)||"",trackStock:row.track_stock,notes:row.notes,categoryId:row.category_id,miscCostEnabled:row.misc_cost_enabled,miscCostPercentage:Number(row.misc_cost_percentage),isActive:row.is_active,mainUnitLocked:Boolean(row.used_at),canDelete:!row.used_at,updatedAt:row.updated_at,
    units:row.units.map(unit=>({id:unit.id,name:unit.name,conversion:Number(unit.conversion),isActive:unit.is_active,isMain:unit.id===row.main_unit_id,used:Boolean(unit.used_at)})).sort((a,b)=>Number(b.isMain)-Number(a.isMain)||a.name.localeCompare(b.name)),
    ingredients:row.ingredients.sort((a,b)=>a.position-b.position).map(line=>({kind:line.item_id?"item":"product",ingredientId:(line.item_id||line.component_product_id)!,quantity:Number(line.quantity),uom:unitNames.get(line.item_unit_id||line.component_unit_id||"")||""})),
  });
  return {items,products,categories};
}
export async function saveProduct(id:string|null,input:ProductInput,actor:{userId:string;username:string}):Promise<string>{
  const catalog=await loadCatalog();
  const calculation=calculateProduct({...input,id:id??input.id},catalog.items,catalog.products);
  const costs={
    lineCosts:calculation.lineCosts,ingredientCost:calculation.ingredientCost,miscellaneousCost:calculation.miscellaneousCost,
    batchCost:calculation.batchCost,yieldMain:calculation.yieldMain,unitCost:calculation.unitCost,
  };
  const {data,error}=await getSupabaseAdmin().rpc("save_recipe_product_with_history",{
    p_id:id,p_input:input,p_actor_id:actor.userId,p_actor_name:actor.username,p_costs:costs,
  });
  if(error)databaseError(error);
  return data as string;
}
export async function loadRecipeHistory(id:string,before?:number){
  const db=getSupabaseAdmin();
  const query=db.from("product_recipe_history").select("id,version,saved_at,saved_by,recipe,costs")
    .eq("product_id",id).order("version",{ascending:false}).limit(26);
  if(before!==undefined)query.lt("version",before);
  const [product,history]=await Promise.all([
    db.from("catalog_products").select("name").eq("id",id).maybeSingle(),query,
  ]);
  if(product.error)databaseError(product.error);
  if(history.error)databaseError(history.error);
  return {name:product.data?.name as string|undefined,versions:(history.data??[]) as RecipeVersion[]};
}
export async function deleteProduct(id:string):Promise<void>{const {error}=await getSupabaseAdmin().rpc("delete_recipe_product",{p_id:id});if(error)databaseError(error);}
export async function setProductActive(id:string,active:boolean):Promise<void>{const {error}=await getSupabaseAdmin().rpc("set_recipe_product_active",{p_id:id,p_active:active});if(error)databaseError(error);}
