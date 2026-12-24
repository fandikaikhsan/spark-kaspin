"use client";

import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {useState} from "react";
import {decimal} from "./catalogue-editor-fields";
import {CatalogueCheckpointActions} from "./catalogue-checkpoint";
import {CHANNELS,CHANNEL_LABELS,inStorePricing,menuPricingMetrics,type Channel,type Offering,type PricingTarget} from "@/lib/menu/model";
import type {Store} from "@/lib/stores";
import styles from "./items.module.css";
import css from "./menus.module.css";

export type OfferDraft=Omit<Offering,"price"|"externalCode">&{price:string;externalCode?:string;pricingError?:string};
const money=new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:2});
const numeric=new Intl.NumberFormat("en-US",{useGrouping:false,maximumFractionDigits:2});
const percent=new Intl.NumberFormat("id-ID",{maximumFractionDigits:2});
const targets=[["margin","Margin","Rp"],["percentage","Margin %","%"],["price","Pre-tax Price","Rp"],["taxed","Taxed Price","Rp"]] as const;

type Props={
 stores:Store[]; offers:OfferDraft[]; recipeCost:number|null; costLabel:string; menuId?:string; defaultPosId:string;
 onChange:(offer:OfferDraft)=>void; onSelect:(store:string)=>void;
 onDiscard:()=>void; storeId:string; errors:Record<string,string>;
 checkpointId:string; dirty:boolean; blocked:boolean;
};

export function channelKey(store:string,channel:Channel){return store+":"+channel;}

export function MenuChannelPricing({stores,offers,recipeCost,costLabel,menuId,defaultPosId,onChange,onSelect,onDiscard,storeId,errors,checkpointId,dirty,blocked}:Props){
 const activeStore=useSearchParams().get("store");
 const store=stores.find(row=>row.id===storeId);
 const taxRate=store?.restaurantTaxRate??0;
 function offerFor(channel:Channel):OfferDraft{
  return offers.find(row=>row.storeId===storeId&&row.channel===channel)??{
   storeId,channel,price:"",isAvailable:channel==="in_store"&&!!store?.active,
  };
 }
 const inStore=offerFor("in_store");
 return <section className={styles.panel} aria-label="Pricing and Channel">
  <div className={styles.sectionHeading}><h2>Pricing &amp; Channel</h2></div>
  <div className={css.pricingFields}>
   <label className={styles.field}><span>Store</span><select aria-label="Pricing store" value={storeId} onChange={event=>onSelect(event.target.value)}>
    <option value="">Select store</option>{stores.filter(row=>row.active||offers.some(offer=>offer.storeId===row.id)).map(row=><option key={row.id} value={row.id}>{row.name}{row.active?"":" (inactive)"}</option>)}
   </select></label>
  </div>
  {store?<div key={storeId} className={css.channelFields}>
   <div className={css.storePricingGrid}>
    <InStoreFields offer={inStore} activeStore={store.active} recipeCost={recipeCost} costLabel={costLabel} taxRate={taxRate} defaultPosId={defaultPosId} onChange={onChange} error={errors[channelKey(storeId,"in_store")]} codeError={errors.posCode}/>
    <section className={css.channelCard+" "+css.onlineChannels} aria-label="Online Platforms">
     <header><h3>Online Platforms</h3></header>
     <div className={css.costKpi}><span>In-store Price{taxRate>0?" (incl. tax)":""}</span><output>{inStore.price.trim()?money.format(Number(inStore.price)):"—"}</output></div>
     {CHANNELS.slice(1).map(channel=>{
      const offer=offerFor(channel);
      return <OnlineFields key={channel} offer={offer} inherited={inStore.price} activeStore={store.active} onChange={onChange} error={errors[channelKey(storeId,channel)]}/>;
     })}
    </section>
   </div>
   {taxRate>0&&<p className={css.taxNote}>Restaurant tax applies at this store ({percent.format(taxRate)}%).</p>}
   {errors.all&&<p className={css.pricingError} role="alert">{errors.all}</p>}
   <div className={css.pricingActions}>
    {menuId&&<Link className={styles.secondary} href={"/menu/"+encodeURIComponent(menuId)+"/price-history?pricingStore="+encodeURIComponent(storeId)+(activeStore?"&store="+encodeURIComponent(activeStore):"")}>Price History</Link>}
    <CatalogueCheckpointActions id={checkpointId} submitName="savePricing" dirty={dirty} blocked={blocked} onDiscard={onDiscard}/>
   </div>
  </div>:<p className={css.taxNote}>Select a store to enter pricing.</p>}
 </section>;
}

function ActiveSwitch({offer,activeStore,onChange}:{offer:OfferDraft;activeStore:boolean;onChange:(offer:OfferDraft)=>void}){
 return <label className={css.switchLabel}>
  <span className={css.switchControl}>
   <input className={css.switchInput} type="checkbox" role="switch" aria-label={CHANNEL_LABELS[offer.channel]+" active"} checked={offer.isAvailable}
    disabled={!activeStore&&!offer.isAvailable} onChange={event=>onChange({...offer,isAvailable:event.target.checked})}/>
   <span className={css.switchTrack} aria-hidden="true"/>
  </span>
  <span>Active</span>
 </label>;
}

function OnlineFields({offer,inherited,activeStore,onChange,error}:{
 offer:OfferDraft;inherited:string;activeStore:boolean;onChange:(offer:OfferDraft)=>void;error?:string;
}){
 const effective=inherited.trim()?Number(inherited.replace(",",".")):null;
 function changeAvailability(next:OfferDraft){
  if(!next.isAvailable&&next.price.trim()){
   try{decimal(next.price,"price override",true);}
   catch{next={...next,price:""};}
  }
  onChange(next);
 }
 return <section className={css.platformRow} aria-label={CHANNEL_LABELS[offer.channel]}>
  <header><h3>{CHANNEL_LABELS[offer.channel]}</h3><ActiveSwitch offer={offer} activeStore={activeStore} onChange={changeAvailability}/></header>
  {offer.isAvailable&&<label className={styles.field}><span>Price Override</span><input aria-label={CHANNEL_LABELS[offer.channel]+" Price Override"} type="text" inputMode="decimal"
   placeholder={effective===null?"Add a price":money.format(effective)+" (in-store)"} value={offer.price}
   aria-invalid={Boolean(error)||undefined} onChange={event=>onChange({...offer,price:event.target.value})}/></label>}
  {error&&<p className={css.pricingError} role="alert">{error}</p>}
 </section>;
}

function InStoreFields({offer,activeStore,recipeCost,costLabel,taxRate,defaultPosId,onChange,error,codeError}:{
 offer:OfferDraft;activeStore:boolean;recipeCost:number|null;costLabel:string;taxRate:number;defaultPosId:string;
 onChange:(offer:OfferDraft)=>void;error?:string;codeError?:string;
}){
 const [edit,setEdit]=useState<{target:PricingTarget|"taxed";value:string}|null>(null);
 const [invalidTarget,setInvalidTarget]=useState<PricingTarget|"taxed"|null>(null);
 const gross=offer.price.trim()?Number(offer.price.replace(",",".")):null;
 const before=gross===null?null:Math.round(gross/(1+taxRate/100)*100)/100;
 const metrics=recipeCost===null||before===null?null:menuPricingMetrics(recipeCost,before);
 const values={margin:metrics?.margin,percentage:metrics?.marginPercentage,price:before,taxed:gross};
 function editPrice(target:PricingTarget|"taxed",value:string){
  setEdit({target,value});
  if(!value.trim()){
   setInvalidTarget(null);
   onChange({...offer,price:"",pricingError:undefined});
   return;
  }
  try{
   if((target==="margin"||target==="percentage")&&recipeCost===null)throw new Error("Select a Product or Item and a valid quantity first.");
   const parsed=target==="margin"||target==="percentage"?Number(value.replace(",",".")):decimal(value,"price",true);
   if(!/^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value.trim()))throw new Error("Enter a valid pricing value.");
   const result=inStorePricing(recipeCost??0,taxRate,target,parsed,gross??0);
   setInvalidTarget(null);
   onChange({...offer,price:numeric.format(result.price),pricingError:undefined});
  }catch(cause){
   setInvalidTarget(target);
   onChange({...offer,pricingError:cause instanceof Error?cause.message:"Check the pricing value."});
  }
 }
 return <section className={css.channelCard} aria-label="In-store">
  <header><h3>In-store</h3><ActiveSwitch {...{offer,activeStore,onChange}}/></header>
  <div className={css.recipeCost}>
   <div className={css.costKpi}><span>{costLabel}</span><output>{recipeCost===null?"—":money.format(recipeCost)}</output></div>
   <div className={css.costKpi}><span>Cost Percentage</span><output>{metrics?.costPercentage==null?"—":percent.format(metrics.costPercentage)+"%"}</output></div>
  </div>
  <div className={css.pricingFields}>
   <label className={styles.field}><span>POS ID</span><input
    aria-label="POS ID" aria-invalid={Boolean(codeError)||undefined} title={codeError}
    type="text" maxLength={200} placeholder={offer.externalCode===undefined?"Defaults to Menu ID":"Kasirpintar kode_barang"} autoComplete="off" value={offer.externalCode??defaultPosId}
    onChange={event=>onChange({...offer,externalCode:event.target.value})}/></label>
   {codeError&&<p className={css.pricingError} role="alert">{codeError}</p>}
   {targets.filter(([target])=>taxRate>0||target!=="taxed").map(([target,name,unit])=>{
    const label=target==="price"&&taxRate===0?"Selling Price":name;
    const computed=values[target];
    return <label key={target} className={styles.field}><span>{label}</span><div className={styles.inlineInput}>
     {unit==="Rp"&&<span>Rp</span>}
     <input aria-label={label} type="text" inputMode="decimal" value={edit?.target===target?edit.value:computed==null?"":numeric.format(computed)}
      aria-invalid={invalidTarget===target||Boolean(error&&offer.price===""&&target==="price")||undefined}
      onChange={event=>editPrice(target,event.target.value)} onBlur={()=>{if(!offer.pricingError)setEdit(null);}}/>
     {unit==="%"&&<span>%</span>}
    </div></label>;
   })}
  </div>
  {(offer.pricingError||error)&&<p className={css.pricingError} role="alert">{offer.pricingError||error}</p>}
 </section>;
}
