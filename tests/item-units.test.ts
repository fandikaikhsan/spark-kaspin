import {describe,it,expect} from "vitest";
import {itemCost,itemUnitFactor,parseItemInput,type Item} from "@/lib/items/model";
import {ingredientQuantityBase,ingredientUnits,baseCost} from "@/lib/bases/model";
import {receivingUnits} from "@/lib/receiving/model";
import {expandProduct} from "@/lib/cogs/engine";

const input={name:"Beef",baseUom:"g",cost:133.5,units:[{name:"g",conversion:1,isActive:true},{name:"Pack (500 g)",conversion:500,isActive:true},{name:"Old pack",conversion:250,isActive:false}]};
const item={...parseItemInput(input),id:"BEEF",updatedAt:"2026-12-03T01:00:00Z",purchaseUnitId:"unused"} satisfies Item;
describe("item-owned direct unit conversions",()=>{
  it("uses the same factor and manually entered cost for recipes and quantity expansion",()=>{
    expect(itemCost(item).unitCost).toBe(133.5);
    expect(ingredientQuantityBase({itemId:"BEEF",quantity:2,uom:"Pack (500 g)"},item)).toBe(1000);
    expect(baseCost({ingredients:[{itemId:"BEEF",quantity:2,uom:"Pack (500 g)"}],yieldQuantity:10},[item]).ingredientCost).toBe(133500);
    const expanded=expandProduct({id:"P",name:"Dish",type:"menu",baseUom:"porsi",yieldQuantity:10,ingredients:[{kind:"item",ingredientId:"BEEF",quantity:2,uom:"Pack (500 g)"}]},[item],[]);
    expect(expanded.get("BEEF")).toBe(100);
    // A known global label is not selectable until it exists on THIS item.
    expect(()=>itemUnitFactor(item,"kg")).toThrow("Define unit");
  });
  it("keeps archived conversions usable for old recipes but hides them from new selections",()=>{
    expect(itemUnitFactor(item,"Old pack")).toBe(250);
    expect(ingredientUnits(item)).toEqual(["g","Pack (500 g)"]);
    expect(ingredientUnits(item,"Old pack")).toContain("Old pack");
    expect(receivingUnits({...item,purchaseUnitName:"g"})).toEqual(["g","Pack (500 g)"]);
  });
  it("supports a contextual main unit and zero cost without an implicit global catalogue",()=>{
    const custom=parseItemInput({name:"Eggs",baseUom:"egg",cost:0,units:[{name:"egg",conversion:1,isActive:true},{name:"Tray (30 eggs)",conversion:30,isActive:true}]});
    expect(itemCost(custom).unitCost).toBe(0);
    expect(itemUnitFactor({...custom},"Tray (30 eggs)")).toBe(30);
  });
  it("rejects missing, duplicate, nested and physically invalid conversion definitions",()=>{
    for(const patch of [{cost:null},{baseUom:""},{units:[]},{units:[{name:"g",conversion:2,isActive:true}]},{units:[{name:"g",conversion:1,isActive:false}]},{units:[...input.units,{name:"G",conversion:1,isActive:true}]},{units:[...input.units,{name:"kg",conversion:1,isActive:true}]},{units:[...input.units,{name:"box",conversion:"Pack (500 g)",isActive:true}]},{units:[...input.units,{name:"box",conversion:0,isActive:true}]}])expect(()=>parseItemInput({...input,...patch})).toThrow();
  });
});
