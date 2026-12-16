import {describe,it,expect} from "vitest";
import {parseMenuInput,menuMetrics,menuPriceForTarget,inStorePricing,offeringPrice,priceChange,type MenuInput} from "@/lib/menu/model";
import {parseItemInput,type Item} from "@/lib/items/model";
import type {Product} from "@/lib/catalogue-products/model";
const stamp="2026-12-04T00:00:00.123456Z",store="00000000-0000-4000-8000-000000000001";
const input:MenuInput={id:"MENU",name:"Beef dish",type:"menu",parentMenuId:null,categoryId:null,productId:"DISH",quantity:1,uom:"porsi",sellingPrice:25000,notes:"",productUpdatedAt:stamp,offerings:[{storeId:store,channel:"in_store",price:null,isAvailable:true,externalCode:"123"}]};
const item:Item={...parseItemInput({name:"Beef",baseUom:"g",cost:100,units:[{name:"g",conversion:1,isActive:true}]}),id:"RAW",purchaseUnitId:"x",updatedAt:stamp};
const product:Product={id:"DISH",name:"Beef dish",baseUom:"porsi",yieldQuantity:10,yieldUom:"porsi",units:[{name:"porsi",conversion:1,isActive:true},{name:"half",conversion:0.5,isActive:true}],ingredients:[{kind:"item",ingredientId:"RAW",quantity:1000,uom:"g"}],trackStock:false,notes:"",updatedAt:stamp,isActive:true,mainUnitLocked:false,canDelete:true};
describe("Menu sales catalogue",()=>{
 it("shows percentage changes only when the effective price changes and the baseline is nonzero",()=>{
  expect(priceChange(16000,18000)).toEqual({direction:"up",percent:12.5});
  expect(priceChange(16000,12000)).toEqual({direction:"down",percent:-25});
  expect(priceChange(16000,16000)).toBeNull();
  expect(priceChange(undefined,16000)).toBeNull();
  expect(priceChange(0,16000)).toEqual({direction:"up",percent:null});
 });
 it("preserves the same pre-tax margin from any of the four pricing inputs",()=>{
  for(const [target,value] of [["margin",8000],["percentage",50],["price",16000],["taxed",17600]] as const){
   expect(inStorePricing(8000,10,target,value)).toMatchObject({price:17600,preTaxPrice:16000,margin:8000,marginPercentage:50,costPercentage:50});
  }
  expect(inStorePricing(8000,0,"percentage",50).price).toBe(16000);
 });
 it("inherits only the same store’s in-store price and preserves a zero override",()=>{
  const base={...input.offerings[0],price:17600};
  const online={...base,channel:"grabfood" as const,price:null};
  expect(offeringPrice(online,[base])).toBe(17600);
  expect(offeringPrice(online,[{...base,storeId:"different"}])).toBeNull();
  expect(offeringPrice({...online,price:0},[base])).toBe(0);
 });
 it("solves selling price from price, margin amount or margin percentage against fixed cost",()=>{
  expect(menuPriceForTarget(10000,"price",25000)).toBe(25000);
  expect(menuPriceForTarget(10000,"margin",15000)).toBe(25000);
  expect(menuPriceForTarget(10000,"percentage",60)).toBe(25000);
  expect(menuPriceForTarget(10000,"percentage",33.33)).toBe(14999.25);
  expect(menuPriceForTarget(10000,"margin",-5000)).toBe(5000);
  expect(menuPriceForTarget(10000,"percentage",-100)).toBe(5000);
  expect(menuPriceForTarget(10000,"margin",-10000)).toBe(0);
 });
 it("handles zero-cost pricing and rejects impossible, negative or nonfinite targets",()=>{
  expect(menuPriceForTarget(0,"price",20000)).toBe(20000);
  expect(menuPriceForTarget(0,"margin",20000)).toBe(20000);
  expect(menuPriceForTarget(0,"percentage",100,20000)).toBe(20000);
  expect(menuPriceForTarget(10000,"percentage",0)).toBe(10000);
  for(const [cost,kind,value] of [[10000,"percentage",100],[10000,"percentage",120],[10000,"margin",-10001],[0,"percentage",50],[0,"percentage",100],[10000,"price",-1],[10000,"price",Infinity],[10000,"price",1e12+1],[NaN,"price",100]] as const)expect(()=>menuPriceForTarget(cost,kind,value)).toThrow();
 });
 it("costs only the linked Product quantity and calculates recipe margins",()=>{
  const metrics=menuMetrics(parseMenuInput(input),{items:[item],products:[product]});
  expect(metrics).toMatchObject({cost:10000,margin:15000,costPercentage:40,marginPercentage:60,rawUsage:{RAW:100}});
  expect(menuMetrics({...input,uom:"half"},{items:[item],products:[product]}).cost).toBe(5000);
  expect(menuMetrics(input,{items:[item],products:[product]},30000).margin).toBe(20000);
 });
 it("costs Items sold directly using their own conversion, and requires exactly one link",()=>{
  const itemInput=parseMenuInput({...input,productId:undefined,itemId:item.id,quantity:2,uom:"pack"});
  const packagedItem={...item,units:[...item.units!,{name:"pack",conversion:50,isActive:true}]};
  expect(menuMetrics(itemInput,{items:[packagedItem],products:[product]})).toMatchObject({cost:10000,margin:15000,rawUsage:{RAW:100}});
  expect(()=>parseMenuInput({...input,itemId:item.id})).toThrow("Choose one Item or Product");
  expect(()=>parseMenuInput({...input,productId:undefined})).toThrow("Choose one Item or Product");
 });
 it("preserves blank inherited prices and genuine zero prices",()=>{
  expect(parseMenuInput(input).offerings[0].price).toBeNull();
  const parsed=parseMenuInput({...input,sellingPrice:0,offerings:[{...input.offerings[0],price:0}]});expect(parsed.offerings[0].price).toBe(0);
  expect(menuMetrics(parsed,{items:[item],products:[product]})).toMatchObject({margin:-10000,costPercentage:null,marginPercentage:null});
 });
 it("inherits Product monetary allowance without inflating theoretical raw-material usage",()=>{
  const buffered={...product,miscCostEnabled:true,miscCostPercentage:5};
  const metrics=menuMetrics(input,{items:[item],products:[buffered]});
  expect(metrics).toMatchObject({cost:10500,margin:14500,costPercentage:42,rawUsage:{RAW:100}});
 });
 it("requires a main Menu only for variants",()=>{
  expect(parseMenuInput({...input,type:"variant",parentMenuId:"MAIN"}).parentMenuId).toBe("MAIN");
  for(const patch of [{type:"variant",parentMenuId:null},{type:"variant",parentMenuId:"MENU"},{type:"addon",parentMenuId:"MAIN"},{type:"base"}])expect(()=>parseMenuInput({...input,...patch})).toThrow();
 });
 it("rejects duplicate listings, invalid numbers and unstable external codes",()=>{
  for(const patch of [{quantity:0},{sellingPrice:-1},{productId:""},{uom:""},{productUpdatedAt:"yesterday"},{offerings:[...input.offerings,...input.offerings]},{offerings:[{...input.offerings[0],price:"10"}]},{offerings:[{...input.offerings[0],externalCode:"unknown-0"}]},{offerings:[{...input.offerings[0],channel:"other"}]}])expect(()=>parseMenuInput({...input,...patch})).toThrow();
 });
 it("allows shared definitions, different channels and empty availability",()=>{
  expect(parseMenuInput({...input,offerings:[...input.offerings,{...input.offerings[0],channel:"grabfood",price:30000}]}).offerings).toHaveLength(2);
  expect(parseMenuInput({...input,offerings:[]}).offerings).toEqual([]);
 });
});
