"use client";

import {useId,useState} from "react";
import type {RecipeVersion} from "@/lib/catalogue-products/model";
import {RecipePanel} from "./recipe-panel";
import styles from "./items.module.css";
import recipe from "./recipe-products.module.css";

const money=new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:2});
const quantity=new Intl.NumberFormat("id-ID",{maximumFractionDigits:6});
const date=new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Makassar"});
const cost=(number?:number)=>number==null?"—":money.format(number);

function Snapshot({version}:{version:RecipeVersion}){
 const {recipe:snapshot,costs}=version;
 return <div className={styles.editor+" "+recipe.productEditor}>
  <RecipePanel rows={snapshot.ingredients.map((line,index)=><tr key={index}>
   <td><strong>{line.name}</strong><small className={styles.id}>{line.kind==="item"?"Item":"Product"} · {line.referenceId}</small></td>
   <td><input aria-label={"Ingredient "+(index+1)+" quantity"} readOnly value={quantity.format(line.quantity)}/></td>
   <td><input aria-label={"Ingredient "+(index+1)+" unit"} readOnly value={line.unit}/></td>
   <td><div className={recipe.lineCost}>{cost(costs?.lineCosts[index])}</div></td>
  </tr>)} yieldFields={<>
   <div className={recipe.yieldRow}><span>This Recipe Produces</span><input aria-label="Batch yield" readOnly value={quantity.format(snapshot.yieldQty)}/><input aria-label="Yield unit" readOnly value={snapshot.yieldUnit}/></div>
   {snapshot.yieldUnit!==snapshot.mainUnit&&<output className={recipe.equivalent}>Equivalent to {quantity.format(snapshot.yieldQty*snapshot.yieldFactor)} {snapshot.mainUnit}</output>}
  </>} costFields={<>
   <div className={recipe.summaryRow}><span>Ingredient Cost</span><output>{cost(costs?.ingredientCost)}</output></div>
   <div className={recipe.summaryRow}><span>Miscellaneous Cost {snapshot.miscEnabled?"("+quantity.format(snapshot.miscPercentage)+"%)":"(off)"}</span>{snapshot.miscEnabled&&<output>{cost(costs?.miscellaneousCost)}</output>}</div>
   <div className={recipe.summaryRow+" "+recipe.totalCost}><span>Total Production Cost</span><output>{cost(costs?.batchCost)}</output></div>
   <div className={recipe.summaryRow+" "+recipe.finalCost}><span>Cost per {snapshot.mainUnit}</span><output>{cost(costs?.unitCost)}</output></div>
  </>}>
   {!costs&&<p className={recipe.previewWarning}>Costs were unavailable for this starting snapshot.</p>}
  </RecipePanel>
 </div>;
}

export function RecipeHistory({versions}:{versions:RecipeVersion[]}){
 const historyId=useId();
 const [expanded,setExpanded]=useState<number|null>(null);
 const toggle=(id:number)=>setExpanded(current=>current===id?null:id);
 return <div className={styles.listWrap}><table className={recipe.historyTable}>
  <thead><tr><th scope="col">Version</th><th scope="col">Saved</th><th scope="col">Saved By</th><th scope="col">Yield</th><th scope="col">Cost per Main Unit</th></tr></thead>
  {versions.map(version=><tbody key={version.id}>
   <tr className={recipe.historyRow} onClick={()=>toggle(version.id)}>
    <td><button type="button" className={styles.itemName} aria-expanded={expanded===version.id}
     aria-controls={expanded===version.id?`${historyId}-${version.id}`:undefined}
     onClick={event=>{event.stopPropagation();toggle(version.id);}}><span className={recipe.historyChevron} aria-hidden="true"/>Version {version.version}</button></td>
    <td><time dateTime={version.saved_at}>{date.format(new Date(version.saved_at))} WITA</time></td>
    <td>{version.saved_by}</td><td>{quantity.format(version.recipe.yieldQty)} {version.recipe.yieldUnit}</td>
    <td>{cost(version.costs?.unitCost)}</td>
   </tr>
   {expanded===version.id&&<tr id={`${historyId}-${version.id}`}><td colSpan={5}><Snapshot version={version}/></td></tr>}
  </tbody>)}
  {!versions.length&&<tbody><tr><td className={recipe.historyEmpty} colSpan={5}>No recipe versions yet.</td></tr></tbody>}
 </table></div>;
}
