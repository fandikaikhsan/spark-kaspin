"use client";
import {useState} from "react";
import type {ItemUnit} from "@/lib/items/model";

export const numericText=(value:number)=>value.toLocaleString("en-US",{useGrouping:false,maximumFractionDigits:20});
export function decimal(value:string,label:string,zeroAllowed=false){
  if(!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value.trim()))throw new Error("Enter a valid "+label+".");
  const parsed=Number(value.trim().replace(",","."));
  if(!Number.isFinite(parsed)||parsed<(zeroAllowed?0:1e-9)||parsed>1e12)throw new Error(label+" must be "+(zeroAllowed?"zero or positive":"positive")+" and no more than 1 trillion.");
  return parsed;
}
export type UnitDraft=Omit<ItemUnit,"conversion">&{key:string;conversion:string;inverse:boolean;amount:string};
export function withConversion(unit:UnitDraft,conversion:string):UnitDraft {
  const value=Number(conversion);
  return {...unit,conversion,amount:conversion&&value>0?numericText(unit.inverse?1/value:value):""};
}
export type FieldErrors=Record<string,string>;
export function inspectField(errors:FieldErrors,label:string,check:()=>unknown){
  try{check();}catch(error){errors[label]=error instanceof Error?error.message:"Check this field.";}
}
export function useEditorErrors(){
  const [errors,setErrors]=useState<FieldErrors>({});
  function clear(label?:string){setErrors(previous=>{if(!label)return {};const next={...previous};delete next[label];return next;});}
  function show(form:HTMLFormElement,errors:FieldErrors){
    setErrors(errors);
    requestAnimationFrame(()=>form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }
  return {errors,clear,show,props:(label:string)=>({"aria-invalid":errors[label]?true:undefined,title:errors[label]})};
}
