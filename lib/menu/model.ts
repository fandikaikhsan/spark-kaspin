import {ItemError,itemCost,itemUnitFactor,parseItemId} from "@/lib/items/model";
import {calculateProduct,productUnitFactor,type Catalog} from "@/lib/catalogue-products/model";
import type {Store} from "@/lib/stores";

export const MENU_TYPES=["menu","variant","addon"] as const;
export const MENU_TYPE_LABELS={menu:"Menu",variant:"Variant",addon:"Add-on"};
export const CHANNELS=["in_store","grabfood","gofood","shopeefood"] as const;
export const CHANNEL_LABELS={in_store:"In-store / Kasirpintar",grabfood:"GrabFood",gofood:"GoFood",shopeefood:"ShopeeFood"};
export type MenuType=typeof MENU_TYPES[number];
export type Channel=typeof CHANNELS[number];
export type PricingSnapshot={price:number|null;effectivePrice:number|null;preTaxPrice:number|null;taxRate:number;active:boolean;externalCode:string|null};
export type PricingEvent={id:number;changed_at:string;changed_by:string;previous:PricingSnapshot|null;current:PricingSnapshot|null};
export type StorePricingRevision={
 id:number;changed_at:string;changed_by:string;
 previous:Partial<Record<Channel,PricingSnapshot>>;
 current:Partial<Record<Channel,PricingSnapshot>>;
};

export function priceChange(previous:number|null|undefined,current:number|null|undefined){
 if(previous==null||current==null||previous===current)return null;
 return {direction:current>previous?"up":"down",percent:previous===0?null:(current-previous)/previous*100} as const;
}
export type Offering={storeId:string;channel:Channel;price:number|null;isAvailable:boolean;externalCode:string|null};
export type MenuInput={id?:string;name:string;type:MenuType;parentMenuId:string|null;categoryId:string|null;productId?:string;itemId?:string;quantity:number;uom:string;sellingPrice:number;notes:string;offerings:Offering[];updatedAt?:string;productUpdatedAt:string;taxRates?:Record<string,number>;pricingStoreId?:string};
export type MenuEntry=Omit<MenuInput,"productUpdatedAt">&{id:string;updatedAt:string;isActive:boolean;canDelete:boolean};
export type Category={id:string;name:string};
export type MenuCatalog=Catalog&{menus:MenuEntry[];categories:Category[];stores:Store[]};
export const parseMenuId=parseItemId;

export function offeringPrice(offer:Offering,offerings:Offering[]){
 return offer.price ?? (offer.channel==="in_store" ? null : offerings.find(row=>row.storeId===offer.storeId&&row.channel==="in_store")?.price ?? null);
}

export function inStorePricing(cost:number, taxRate:number, target:PricingTarget|"taxed", value:number, currentPrice=0){
 const multiplier=1+taxRate/100;
 const price=target==="taxed"
  ? menuPriceForTarget(cost,"price",value)
  : menuPriceForTarget(cost,"price",menuPriceForTarget(cost,target,value,currentPrice/multiplier)*multiplier);
 const preTaxPrice=Math.round(price/multiplier*100)/100;
 return {price,preTaxPrice,...menuPricingMetrics(cost,preTaxPrice)};
}
export function parseMenuInput(value:unknown):MenuInput {
 if(!value||typeof value!=="object"||Array.isArray(value))throw new ItemError("Menu details are required");
 const raw=value as Record<string,unknown>;
 const label=(key:string,max:number,empty=false)=>{const v=raw[key];if(typeof v!=="string"||(!empty&&!v.trim())||v.length>max)throw new ItemError("Enter a valid "+key);return v.trim();};
 const timestamp=(value:unknown)=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value));
 const number=(value:unknown,name:string,zero=false)=>{if(typeof value!=="number"||!Number.isFinite(value)||value<(zero?0:1e-9)||value>1e12)throw new ItemError(name+" must be "+(zero?"zero or positive":"positive")+" and no more than 1 trillion");return value;};
 const uuid=(value:unknown)=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
 if(raw.id!==undefined&&raw.id!==null&&typeof raw.id!=="string")throw new ItemError("Menu ID must be text");
 const id=typeof raw.id==="string"&&raw.id.trim()?parseItemId(raw.id.trim()):undefined;
 if(!MENU_TYPES.includes(raw.type as MenuType))throw new ItemError("Choose Menu, Variant or Add-on");
 const type=raw.type as MenuType;
 let parentMenuId:string|null=null;
 if(type==="variant"){parentMenuId=parseItemId(raw.parentMenuId);if(parentMenuId===id)throw new ItemError("A variant cannot be its own main Menu");}
 else if(raw.parentMenuId!==undefined&&raw.parentMenuId!==null&&raw.parentMenuId!=="")throw new ItemError("Only variants can have a main Menu");
 const categoryId=raw.categoryId===null||raw.categoryId===""||raw.categoryId===undefined?null:raw.categoryId;
 if(categoryId!==null&&!uuid(categoryId))throw new ItemError("Choose an existing category");
 if(!timestamp(raw.productUpdatedAt))throw new ItemError("Reload the selected Item or Product before saving");
 if((raw.itemId!=null)===(raw.productId!=null))throw new ItemError("Choose one Item or Product");
 const reference=raw.itemId!=null?{itemId:parseItemId(raw.itemId)}:{productId:parseItemId(raw.productId)};
 if(raw.updatedAt!==undefined&&!timestamp(raw.updatedAt))throw new ItemError("Invalid Menu revision");
 if(!Array.isArray(raw.offerings)||raw.offerings.length>50)throw new ItemError("Add no more than 50 store/channel offerings");
 const seen=new Set<string>();
 const offerings=raw.offerings.map((value):Offering=>{
  if(!value||typeof value!=="object"||Array.isArray(value))throw new ItemError("Invalid sales-channel row");
  const row=value as Record<string,unknown>;
  if(!uuid(row.storeId)||!CHANNELS.includes(row.channel as Channel))throw new ItemError("Choose a store and sales channel");
  const key=row.storeId+":"+row.channel;if(seen.has(key))throw new ItemError("Use only one offering per store and channel");seen.add(key);
  if(typeof row.isAvailable!=="boolean")throw new ItemError("Choose channel availability");
  if(row.externalCode!==null&&row.externalCode!==undefined&&typeof row.externalCode!=="string")throw new ItemError("POS / platform code must be text");
  const externalCode=typeof row.externalCode==="string"?row.externalCode.trim()||null:null;
  if(externalCode&&(externalCode.length>200||/^unknown-\d+$/.test(externalCode)))throw new ItemError("Enter a stable POS / platform item code");
  return {storeId:row.storeId as string,channel:row.channel as Channel,price:row.price===null?null:number(row.price,"Channel price",true),isAvailable:row.isAvailable,externalCode};
 });
 let taxRates:Record<string,number>|undefined;
 if(raw.taxRates!==undefined){
  if(!raw.taxRates||typeof raw.taxRates!=="object"||Array.isArray(raw.taxRates))throw new ItemError("Invalid store tax rates");
  taxRates={};
  for(const [store,rate] of Object.entries(raw.taxRates)){
   if(!uuid(store)||!offerings.some(offer=>offer.storeId===store)||typeof rate!=="number"||!Number.isFinite(rate)||rate<0||rate>100)throw new ItemError("Invalid store tax rate");
   taxRates[store]=rate;
  }
 }
 const pricingStoreId=raw.pricingStoreId;
 if(pricingStoreId!==undefined&&(!uuid(pricingStoreId)||!offerings.some(offer=>offer.storeId===pricingStoreId)))throw new ItemError("Choose a priced store");
 return {...(id?{id}:{}),name:label("name",200),type,parentMenuId,categoryId:categoryId as string|null,...reference,quantity:number(raw.quantity,"Quantity per sale"),uom:label("uom",80),sellingPrice:number(raw.sellingPrice,"Selling price",true),notes:label("notes",1000,true),offerings,productUpdatedAt:raw.productUpdatedAt as string,...(raw.updatedAt?{updatedAt:raw.updatedAt as string}:{}),...(taxRates?{taxRates}:{}),...(typeof pricingStoreId==="string"?{pricingStoreId}:{})};
}
export function menuMetrics(menu:Pick<MenuInput,"productId"|"itemId"|"quantity"|"uom"|"sellingPrice">,catalog:Catalog,price=menu.sellingPrice){
 if(!Number.isFinite(price)||price<0||!Number.isFinite(menu.quantity)||menu.quantity<=0)throw new ItemError("Invalid selling price or Product quantity");
 if(menu.itemId){
  const item=catalog.items.find(item=>item.id===menu.itemId);
  if(!item)throw new ItemError("Choose an existing Item");
  const amount=menu.quantity*itemUnitFactor(item,menu.uom),cost=amount*itemCost(item).unitCost;
  if(!Number.isFinite(amount)||amount<=0||!Number.isFinite(cost)||cost<0)throw new ItemError("Invalid Item quantity or cost");
  return {...menuPricingMetrics(cost,price),rawUsage:{[item.id]:amount}};
 }
 const product=catalog.products.find(product=>product.id===menu.productId);
 if(!product)throw new ItemError("Choose an existing Product");
 const calculation=calculateProduct(product,catalog.items,catalog.products),amount=menu.quantity*productUnitFactor(product,menu.uom);
 const cost=amount*calculation.unitCost;
 if(!Number.isFinite(cost)||!Number.isFinite(amount)||amount<=0||Object.values(calculation.rawUsage).some(quantity=>!Number.isFinite(quantity*amount)))throw new ItemError("Invalid Product quantity per sale");
 return {...menuPricingMetrics(cost,price),rawUsage:Object.fromEntries(Object.entries(calculation.rawUsage).map(([id,quantity])=>[id,quantity*amount]))};
}

export function menuPricingMetrics(cost:number,price:number){
 const margin=price-cost;
 return {cost,margin,costPercentage:price>0?cost/price*100:null,marginPercentage:price>0?margin/price*100:null};
}

export type PricingTarget="price"|"margin"|"percentage";
/** Solve pricing from the edited target. Recipe cost never changes here. */
export function menuPriceForTarget(cost:number,target:PricingTarget,value:number,currentPrice=0):number {
 if(!Number.isFinite(cost)||cost<0||!Number.isFinite(value))throw new ItemError("Enter a valid pricing value");
 let price:number;
 if(target==="price")price=value;
 else if(target==="margin")price=cost+value;
 else if(cost===0){
  if(value!==100||!Number.isFinite(currentPrice)||currentPrice<=0)throw new ItemError("With zero recipe cost, enter a positive selling price directly. Its margin is 100%.");
  price=currentPrice;
 }else{
  if(value>=100)throw new ItemError("Margin must be below 100% when recipe cost is greater than zero.");
  price=cost/(1-value/100);
 }
 if(!Number.isFinite(price)||price<0||price>1e12)throw new ItemError("This target needs a selling price between zero and 1 trillion.");
 return Math.round(price*100)/100;
}
