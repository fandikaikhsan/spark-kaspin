import {ItemError, itemCost, itemUnitFactor, parseItemId, parseItemInput, unitConversion, type Item, type ItemUnit} from "@/lib/items/model";

export type Ingredient = {kind:"item"|"product";ingredientId:string;quantity:number;uom:string};
export type ProductInput = {id?:string;name:string;baseUom:string;yieldQuantity:number;yieldUom:string;trackStock:boolean;notes:string;units:ItemUnit[];ingredients:Ingredient[];updatedAt?:string;categoryId?:string|null;miscCostEnabled?:boolean;miscCostPercentage?:number};
export type Product = ProductInput & {id:string;updatedAt:string;isActive:boolean;mainUnitLocked:boolean;canDelete:boolean};
export type ProductCategory = {id:string;name:string};
export type Catalog = {products:Product[];items:Item[];categories?:ProductCategory[]};
export const parseProductId = parseItemId;

/** Normalize either editable relation into the factor stored against the main unit. */
export const productUnitConversion=unitConversion;

export function parseProductInput(value:unknown):ProductInput {
  if(!value||typeof value!=="object"||Array.isArray(value))throw new ItemError("Product details are required");
  const raw=value as Record<string,unknown>;
  const common=parseItemInput({...raw,cost:0,purchasing:undefined});
  const positive=(value:unknown,label:string)=>{if(typeof value!=="number"||!Number.isFinite(value)||value<1e-9||value>1e12)throw new ItemError(label+" must be positive and no more than 1 trillion");return value;};
  if(typeof raw.trackStock!=="boolean")throw new ItemError("Choose whether to track physical stock");
  if(typeof raw.notes!=="string"||raw.notes.length>1000)throw new ItemError("Notes must be text, no more than 1,000 characters");
  const categoryId=raw.categoryId??null;
  if(categoryId!==null&&(typeof categoryId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId)))throw new ItemError("Choose an existing category");
  const miscCostEnabled=raw.miscCostEnabled??false,miscCostPercentage=raw.miscCostPercentage??5;
  if(typeof miscCostEnabled!=="boolean")throw new ItemError("Choose whether to include miscellaneous cost");
  if(typeof miscCostPercentage!=="number"||!Number.isFinite(miscCostPercentage)||miscCostPercentage<0||miscCostPercentage>100)throw new ItemError("Miscellaneous cost percentage must be between 0 and 100");
  const units=common.units!;
  if(typeof raw.yieldUom!=="string"||!units.some(unit=>unit.name.toLowerCase()===String(raw.yieldUom).trim().toLowerCase()))throw new ItemError("Choose a product unit for batch yield");
  if(!Array.isArray(raw.ingredients)||raw.ingredients.length<1||raw.ingredients.length>200)throw new ItemError("Add between 1 and 200 ingredients");
  const ingredients=raw.ingredients.map((value,index):Ingredient=>{
    if(!value||typeof value!=="object"||Array.isArray(value))throw new ItemError("Invalid ingredient");
    const row=value as Record<string,unknown>;
    if(row.kind!=="item"&&row.kind!=="product")throw new ItemError("Choose an Item or Product ingredient");
    const ingredientId=parseItemId(row.ingredientId);
    if(row.kind==="product"&&ingredientId===common.id)throw new ItemError("A product cannot contain itself");
    if(typeof row.uom!=="string"||!row.uom.trim()||row.uom.trim().length>80)throw new ItemError("Choose a unit for ingredient "+(index+1));
    return {kind:row.kind,ingredientId,quantity:positive(row.quantity,"Ingredient quantity"),uom:row.uom.trim()};
  });
  return {...(common.id?{id:common.id}:{}),name:common.name,baseUom:common.baseUom,units,yieldQuantity:positive(raw.yieldQuantity,"Batch yield"),yieldUom:raw.yieldUom.trim(),trackStock:raw.trackStock,notes:raw.notes.trim(),categoryId,miscCostEnabled,miscCostPercentage,ingredients,...(common.updatedAt?{updatedAt:common.updatedAt}:{})};
}

export function productUnitFactor(product:Pick<ProductInput,"units">,uom:string):number {
  const unit=product.units.find(unit=>unit.name.toLowerCase()===uom.trim().toLowerCase());
  if(!unit)throw new ItemError("Define unit "+uom+" on its Product first");
  return unit.conversion;
}
export function ingredientUnits(row:Pick<Ingredient,"kind"|"ingredientId">,catalog:Catalog,current?:string):ItemUnit[] {
  const source=row.kind==="item"?catalog.items.find(item=>item.id===row.ingredientId):catalog.products.find(product=>product.id===row.ingredientId);
  return (source?.units||[]).filter(unit=>unit.isActive||unit.name===current);
}
export function availableProducts(catalog:Catalog,editingId?:string):Product[] {
  const blocked=new Set(editingId?[editingId]:[]);
  let changed=true;
  while(changed){changed=false;for(const product of catalog.products)if(!blocked.has(product.id)&&product.ingredients.some(row=>row.kind==="product"&&blocked.has(row.ingredientId))){blocked.add(product.id);changed=true;}}
  return catalog.products.filter(product=>!blocked.has(product.id));
}

export type ProductCost = {lineCosts:number[];ingredientCost:number;miscellaneousCost:number;batchCost:number;yieldMain:number;unitCost:number;rawUsage:Record<string,number>};
export type RecipeVersion = {
 id:number; version:number; saved_at:string; saved_by:string;
 recipe:{
  mainUnit:string;yieldQty:number;yieldUnit:string;yieldFactor:number;miscEnabled:boolean;miscPercentage:number;
  ingredients:{kind:Ingredient["kind"];referenceId:string;name:string;quantity:number;unit:string;factor:number}[];
 };
 costs:Omit<ProductCost,"rawUsage">|null;
};

/** Price one complete line independently of the rest of the form or output yield. */
export function calculateIngredientCost(row:Ingredient,items:Item[],products:Product[]):number {
  if(!Number.isFinite(row.quantity)||row.quantity<1e-9||row.quantity>1e12)throw new ItemError("Enter a valid ingredient quantity");
  let cost:number;
  if(row.kind==="item"){
    const item=items.find(item=>item.id===row.ingredientId);
    if(!item)throw new ItemError("Choose an Item ingredient");
    cost=row.quantity*itemUnitFactor(item,row.uom)*itemCost(item).unitCost;
  }else{
    const product=products.find(product=>product.id===row.ingredientId);
    if(!product)throw new ItemError("Choose a Product ingredient");
    cost=row.quantity*productUnitFactor(product,row.uom)*calculateProduct(product,items,products).unitCost;
  }
  if(!Number.isFinite(cost)||cost<0)throw new ItemError("Invalid ingredient cost");
  return cost;
}
/** One recursive calculation for costs and raw-material amounts per main output unit. */
export function calculateProduct(input:ProductInput,items:Item[],products:Product[]):ProductCost {
  const rootId=input.id||"__preview__";
  const lookup=new Map<string,ProductInput>(products.map(product=>[product.id,product]));lookup.set(rootId,input);
  const raw=new Map(items.map(item=>[item.id,item])),cache=new Map<string,ProductCost>(),visiting=new Set<string>();
  function calculate(id:string):ProductCost {
    if(visiting.has(id))throw new ItemError("Circular recipe detected. Products cannot contain themselves, directly or indirectly.");
    const cached=cache.get(id);if(cached)return cached;
    const product=lookup.get(id);if(!product)throw new ItemError("A Product ingredient is missing. Refresh the catalogue.");
    visiting.add(id);
    if(!product.ingredients.length)throw new ItemError("Add at least one ingredient");
    const amounts:Record<string,number>=Object.create(null);
    const add=(id:string,quantity:number)=>{amounts[id]=(amounts[id]||0)+quantity;};
    const lineCosts=product.ingredients.map(row=>{
      if(row.kind==="item"){
        const item=raw.get(row.ingredientId);if(!item)throw new ItemError("An Item ingredient is missing. Refresh the catalogue.");
        const quantity=row.quantity*itemUnitFactor(item,row.uom);add(item.id,quantity);return quantity*itemCost(item).unitCost;
      }
      const child=lookup.get(row.ingredientId);if(!child)throw new ItemError("A Product ingredient is missing. Refresh the catalogue.");
      const childCost=calculate(row.ingredientId),quantity=row.quantity*productUnitFactor(child,row.uom);
      for(const [id,amount] of Object.entries(childCost.rawUsage))add(id,quantity*amount);
      return quantity*childCost.unitCost;
    });
    const yieldMain=product.yieldQuantity*productUnitFactor(product,product.yieldUom);
    const ingredientCost=lineCosts.reduce((sum,value)=>sum+value,0);
    const percentage=product.miscCostPercentage??5;
    if(!Number.isFinite(percentage)||percentage<0||percentage>100)throw new ItemError("Miscellaneous cost percentage must be between 0 and 100");
    const miscellaneousCost=product.miscCostEnabled?ingredientCost*percentage/100:0;
    const batchCost=ingredientCost+miscellaneousCost;
    if(!Number.isFinite(yieldMain)||yieldMain<=0||!Number.isFinite(batchCost)||!Number.isFinite(batchCost/yieldMain)||lineCosts.some(value=>!Number.isFinite(value)||value<0)||Object.values(amounts).some(value=>!Number.isFinite(value/yieldMain)||value<0))throw new ItemError("Invalid yield or ingredient amount");
    const result={lineCosts,ingredientCost,miscellaneousCost,batchCost,yieldMain,unitCost:batchCost/yieldMain,rawUsage:Object.fromEntries(Object.entries(amounts).map(([id,value])=>[id,value/yieldMain]))};
    visiting.delete(id);cache.set(id,result);return result;
  }
  return calculate(rootId);
}
