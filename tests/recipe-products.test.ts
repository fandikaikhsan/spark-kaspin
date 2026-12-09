import {describe,it,expect} from "vitest";
import {parseItemInput,type Item} from "@/lib/items/model";
import {parseProductInput,calculateProduct,calculateIngredientCost,availableProducts,productUnitConversion,type Product,type ProductInput} from "@/lib/catalogue-products/model";
const raw:Item={...parseItemInput({id:"BEEF",name:"Beef",baseUom:"g",cost:100,units:[{name:"g",conversion:1,isActive:true},{name:"pack",conversion:1000,isActive:true}]}),id:"BEEF",purchaseUnitId:"x",updatedAt:"2026-12-04T00:00:00Z"};
const input:ProductInput={id:"PREP",name:"Cooked beef",baseUom:"g",yieldQuantity:600,yieldUom:"g",notes:"",trackStock:true,units:[{name:"g",conversion:1,isActive:true}],ingredients:[{kind:"item",ingredientId:"BEEF",quantity:1,uom:"pack"}]};
function stored(value:ProductInput):Product{return {...value,id:value.id!,updatedAt:"2026-12-04T00:00:00Z",isActive:true,mainUnitLocked:false,canDelete:true};}
describe("recipe-only Products",()=>{
 it("prices complete lines independently of an unfinished parent recipe or yield",()=>{
  expect(calculateIngredientCost(input.ingredients[0],[raw],[])).toBe(100000);
  const child=stored({...input,miscCostEnabled:true,miscCostPercentage:5});
  expect(calculateIngredientCost({kind:"product",ingredientId:"PREP",quantity:60,uom:"g"},[raw],[child])).toBe(10500);
  for(const patch of [{quantity:0},{quantity:NaN},{uom:"missing"},{ingredientId:"missing"}])expect(()=>calculateIngredientCost({...input.ingredients[0],...patch},[raw],[])).toThrow();
 });
 it("costs usable yield with no selling price or compounded allowance",()=>{
  const cost=calculateProduct(parseProductInput(input),[raw],[]);expect(cost.batchCost).toBe(100000);expect(cost.unitCost).toBeCloseTo(100000/600);expect(cost.rawUsage.BEEF).toBeCloseTo(1000/600);
 });
 it("recurses through Products using production cost and measured units",()=>{
  const dish:ProductInput={...input,id:"DISH",name:"Beef dish",baseUom:"porsi",yieldQuantity:10,yieldUom:"porsi",trackStock:false,units:[{name:"porsi",conversion:1,isActive:true}],ingredients:[{kind:"product",ingredientId:"PREP",quantity:600,uom:"g"},{kind:"item",ingredientId:"BEEF",quantity:100,uom:"g"}]};
  const cost=calculateProduct(dish,[raw],[stored(input)]);expect(cost.batchCost).toBeCloseTo(110000);expect(cost.unitCost).toBeCloseTo(11000);expect(cost.rawUsage.BEEF).toBeCloseTo(110);
  const parent={...input,id:"PARENT",ingredients:[{kind:"product" as const,ingredientId:"DISH",quantity:2,uom:"porsi"}]};expect(calculateProduct(parent,[raw],[stored(input),stored(dish)]).batchCost).toBeCloseTo(22000);
 });
 it("converts output yield only through the Product's own units",()=>{
  const product={...input,yieldQuantity:0.6,yieldUom:"kg",units:[...input.units,{name:"kg",conversion:1000,isActive:true}]};expect(calculateProduct(product,[raw],[]).yieldMain).toBe(600);
  expect(()=>calculateProduct({...input,yieldUom:"kg"},[raw],[])).toThrow("Define unit");
 });
 it("blocks indirect cycles and excludes ancestors from the ingredient picker",()=>{
  const a=stored({...input,id:"A",ingredients:[{kind:"product",ingredientId:"B",quantity:1,uom:"g"}]}),b=stored({...input,id:"B"});
  expect(availableProducts({items:[raw],products:[a,b]},"B")).toEqual([]);
  expect(()=>calculateProduct({...b,ingredients:[{kind:"product",ingredientId:"A",quantity:1,uom:"g"}]},[raw],[a,b])).toThrow("Circular recipe");
 });
 it("rejects empty recipes, zero yield, unowned output units and self references",()=>{
  for(const patch of [{ingredients:[]},{yieldQuantity:0},{yieldUom:"portion"},{trackStock:"yes"},{ingredients:[{kind:"product",ingredientId:"PREP",quantity:1,uom:"g"}]},{ingredients:[{kind:"item",ingredientId:"BEEF",quantity:0,uom:"g"}]}])expect(()=>parseProductInput({...input,...patch})).toThrow();
 });
 it("keeps archived components calculable and reports missing components",()=>{
  expect(calculateProduct({...input,id:"MEAL",ingredients:[{kind:"product",ingredientId:"PREP",quantity:60,uom:"g"}]},[raw],[{...stored(input),isActive:false}]).batchCost).toBeCloseTo(10000);
  expect(()=>calculateProduct(input,[],[])).toThrow("Item ingredient is missing");
 });
 it("adds optional monetary allowance without changing any physical quantity",()=>{
  const original=calculateProduct(input,[raw],[]),enabled=calculateProduct({...input,miscCostEnabled:true,miscCostPercentage:5},[raw],[]);
  expect(enabled).toMatchObject({ingredientCost:100000,miscellaneousCost:5000,batchCost:105000,yieldMain:600});
  expect(enabled.unitCost).toBe(175);expect(enabled.rawUsage).toEqual(original.rawUsage);expect(enabled.lineCosts).toEqual(original.lineCosts);
  expect(calculateProduct({...input,miscCostEnabled:false,miscCostPercentage:50},[raw],[])).toEqual(original);
  expect(calculateProduct({...input,miscCostEnabled:true,miscCostPercentage:0},[raw],[])).toEqual(original);
 });
 it("passes component allowances into parent costs while keeping raw usage unchanged",()=>{
  const dish:ProductInput={...input,id:"DISH",baseUom:"porsi",yieldQuantity:2,yieldUom:"porsi",units:[{name:"porsi",conversion:1,isActive:true}],miscCostEnabled:true,miscCostPercentage:10,ingredients:[{kind:"product",ingredientId:"PREP",quantity:600,uom:"g"}]};
  const buffered=calculateProduct(dish,[raw],[stored({...input,miscCostEnabled:true,miscCostPercentage:5})]);
  expect(buffered).toMatchObject({ingredientCost:105000,miscellaneousCost:10500,batchCost:115500,unitCost:57750,rawUsage:{BEEF:500}});
  const plain=calculateProduct({...dish,miscCostEnabled:false},[raw],[stored(input)]);expect(buffered.rawUsage).toEqual(plain.rawUsage);
 });
 it("normalizes inverse portion relations and expresses yield and costs per portion",()=>{
  expect(productUnitConversion(200,true)).toBe(0.005);expect(productUnitConversion(1000)).toBe(1000);
  for(const amount of [0,-1,Infinity,NaN])expect(()=>productUnitConversion(amount,true)).toThrow();
  const portion:ProductInput={...input,baseUom:"porsi",yieldQuantity:2400,yieldUom:"g",units:[{name:"porsi",conversion:1,isActive:true},{name:"g",conversion:productUnitConversion(200,true),isActive:true}],miscCostEnabled:true,miscCostPercentage:5};
  const result=calculateProduct(portion,[raw],[]);expect(result.yieldMain).toBe(12);expect(result.unitCost).toBe(8750);expect(result.rawUsage.BEEF).toBeCloseTo(1000/12);
  expect(calculateProduct({...portion,yieldQuantity:12,yieldUom:"porsi"},[raw],[])).toEqual(result);
 });
 it("defaults old recipes to no allowance and validates categories and percentage boundaries",()=>{
  expect(parseProductInput(input)).toMatchObject({categoryId:null,miscCostEnabled:false,miscCostPercentage:5});
  const categoryId="00000000-0000-4000-8000-000000000001";
  expect(parseProductInput({...input,categoryId,miscCostEnabled:true,miscCostPercentage:100})).toMatchObject({categoryId,miscCostEnabled:true,miscCostPercentage:100});
  for(const patch of [{categoryId:"missing"},{miscCostEnabled:"yes"},{miscCostPercentage:-1},{miscCostPercentage:101},{miscCostPercentage:NaN},{miscCostPercentage:"5"}])expect(()=>parseProductInput({...input,...patch})).toThrow();
 });
});
