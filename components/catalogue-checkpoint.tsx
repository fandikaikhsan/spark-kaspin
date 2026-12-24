"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./items.module.css";
import css from "./catalogue-checkpoint.module.css";

const leaveEvent="catalogue:before-leave";

export function canLeaveCatalogueEditor() {
  return window.dispatchEvent(new Event(leaveEvent,{cancelable:true}));
}

export function useCatalogueCheckpoint(dirty:boolean, actionsId:string) {
  const dirtyRef=useRef(dirty);
  const [blocked,setBlocked]=useState(false);
  useLayoutEffect(()=>{dirtyRef.current=dirty;},[dirty]);

  function release(){
    dirtyRef.current=false;
    setBlocked(false);
  }

  useEffect(()=>{
    if(!dirty)return;
    function block(event:Event){
      if(!dirtyRef.current)return;
      event.preventDefault();
      setBlocked(true);
      document.getElementById(actionsId)?.focus();
    }
    function onLink(event:MouseEvent){
      if(!dirtyRef.current||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      const link=(event.target as Element | null)?.closest?.("a[href]");
      if(!(link instanceof HTMLAnchorElement)||link.download||(link.target&&link.target!=="_self"))return;
      if(link.getAttribute("href")?.startsWith("#"))return;
      block(event);
      event.stopPropagation();
    }
    function beforeUnload(event:BeforeUnloadEvent){
      if(!dirtyRef.current)return;
      event.preventDefault();
      event.returnValue="";
    }
    function onNavigate(event:Event){
      const navigationEvent=event as Event & { navigationType?:string; destination?:{sameDocument:boolean} };
      if(event.cancelable&&navigationEvent.navigationType==="traverse"&&navigationEvent.destination?.sameDocument)block(event);
    }
    const navigation=(window as Window & {navigation?:EventTarget}).navigation;
    window.addEventListener(leaveEvent,block);
    window.addEventListener("beforeunload",beforeUnload);
    document.addEventListener("click",onLink,true);
    navigation?.addEventListener("navigate",onNavigate);
    return ()=>{
      window.removeEventListener(leaveEvent,block);
      window.removeEventListener("beforeunload",beforeUnload);
      document.removeEventListener("click",onLink,true);
      navigation?.removeEventListener("navigate",onNavigate);
    };
  },[dirty,actionsId]);

  return { blocked:dirty&&blocked, release };
}

export function CatalogueCheckpointActions({id,submitName,dirty,blocked,onDiscard}:{
  id:string;submitName:string;dirty:boolean;blocked:boolean;onDiscard:()=>void;
}) {
  return <div id={id} tabIndex={-1} className={css.footer}>
    {blocked?<p role="alert">Save or discard your changes before leaving.</p>:dirty&&<p role="status">Unsaved changes</p>}
    <div className={styles.buttons}>
      <button type="button" className={styles.secondary} disabled={!dirty} onClick={onDiscard}>Discard</button>
      <button type="submit" name={submitName} className={styles.primary}>Save</button>
    </div>
  </div>;
}
