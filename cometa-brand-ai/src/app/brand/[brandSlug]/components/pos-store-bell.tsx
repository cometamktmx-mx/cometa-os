"use client";

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {orderDate,orderEventLabel,orderFolio,type StoreNotice} from '../../../../../packages/own-storefront/order-presentation';
import {matchesStoreBellFilter,parseStoreBellInbox,type StoreBellFilter} from '../../../../../packages/own-storefront/store-bell';

const filters: {value: StoreBellFilter; label: string}[] = [
 {value:'all',label:'Todos'}, {value:'unread',label:'No leídos'}, {value:'payment',label:'Pagos'},
 {value:'preparation',label:'Preparación'}, {value:'delivery',label:'Entrega'},
];

export function PosStoreBell({brandSlug}:{brandSlug:string}){
 const [notices,setNotices]=useState<StoreNotice[]>([]),[count,setCount]=useState<number|null>(null),[open,setOpen]=useState(false),[sound,setSound]=useState(false),[loadFailed,setLoadFailed]=useState(false),[readFailed,setReadFailed]=useState(false),[soundFailed,setSoundFailed]=useState(false),[reading,setReading]=useState<string[]>([]),[filter,setFilter]=useState<StoreBellFilter>('all'),[historicalOmitted,setHistoricalOmitted]=useState(false);
 const [filterLoading,setFilterLoading]=useState(false);
 const audio=useRef<AudioContext|null>(null),seen=useRef(new Set<string>()),initialized=useRef(false),readTimes=useRef(new Map<string,string>()),readingIds=useRef(new Set<string>()),pollNow=useRef<(()=>void)|null>(null),requestSignal=useRef<AbortSignal|null>(null),trigger=useRef<HTMLButtonElement|null>(null),filterRequest=useRef<{value:StoreBellFilter;revision:number}>({value:'all',revision:0});
 useEffect(()=>{
  const abort=new AbortController();requestSignal.current=abort.signal;let timer:ReturnType<typeof setTimeout>;let running=false;
  seen.current=new Set();readTimes.current=new Map();readingIds.current=new Set();initialized.current=false;filterRequest.current={value:'all',revision:0};
  setNotices([]);setCount(null);setLoadFailed(false);setReadFailed(false);setReading([]);setFilter('all');setHistoricalOmitted(false);setFilterLoading(false);
  const poll=async()=>{
   if(running||abort.signal.aborted)return;
   running=true;const revision=filterRequest.current.revision;
   const unreadOnly=['magenta-preview','magenta-fitwear'].includes(brandSlug)&&filterRequest.current.value==='unread';
   try{
    const r=await fetch('/api/pos/online-store/operations?view=notifications&includeRead='+(unreadOnly?'0':'1')+'&brandSlug='+encodeURIComponent(brandSlug),{cache:'no-store',signal:abort.signal});
    if(abort.signal.aborted||revision!==filterRequest.current.revision)return;
    if(r.status===401||r.status===403){setNotices([]);setCount(null);setHistoricalOmitted(false);seen.current.clear();readTimes.current.clear();initialized.current=false;}
    if(!r.ok)throw Error();
    const inbox=parseStoreBellInbox(await r.json());
    if(abort.signal.aborted||revision!==filterRequest.current.revision)return;
    if(!inbox)throw Error();
    let fresh=false;
    for(const n of inbox.notifications){if(!seen.current.has(n.event_id)){if(initialized.current&&!n.read_at)fresh=true;seen.current.add(n.event_id);}}
    if(fresh&&audio.current?.state==='running'){const a=audio.current,o=a.createOscillator(),g=a.createGain();o.connect(g);g.connect(a.destination);o.frequency.value=660;g.gain.setValueAtTime(.06,a.currentTime);g.gain.exponentialRampToValueAtTime(.001,a.currentTime+.25);o.start();o.stop(a.currentTime+.25);}
    initialized.current=true;
    setNotices(inbox.notifications.map(n=>({...n,read_at:n.read_at??readTimes.current.get(n.event_id)??null})));setHistoricalOmitted(inbox.historicalOmitted);
    setCount(Math.max(0,inbox.count-inbox.notifications.filter(n=>!n.read_at&&readTimes.current.has(n.event_id)).length));
    setLoadFailed(false);setFilterLoading(false);
   }catch{if(!abort.signal.aborted&&revision===filterRequest.current.revision){setLoadFailed(true);setFilterLoading(false);}}
   finally{running=false;if(!abort.signal.aborted){clearTimeout(timer);timer=setTimeout(poll,revision===filterRequest.current.revision?15000:0);}}
  };
  pollNow.current=()=>{clearTimeout(timer);void poll();};
  const reconnect=()=>{if(!document.hidden)pollNow.current?.();};
  void poll();window.addEventListener('online',reconnect);document.addEventListener('visibilitychange',reconnect);
  return()=>{abort.abort();pollNow.current=null;requestSignal.current=null;clearTimeout(timer);window.removeEventListener('online',reconnect);document.removeEventListener('visibilitychange',reconnect);void audio.current?.close();audio.current=null;};
 },[brandSlug]);
 const read=async(id:string)=>{
  if(readTimes.current.has(id)||readingIds.current.has(id))return;
  const signal=requestSignal.current;if(!signal||signal.aborted)return;
  readingIds.current.add(id);setReading(values=>[...values,id]);setReadFailed(false);
  try{
   const r=await fetch('/api/pos/online-store/operations?brandSlug='+encodeURIComponent(brandSlug),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'read',event:id}),signal});
   if(signal.aborted)return;
   if(r.status===401||r.status===403){setNotices([]);setCount(null);setHistoricalOmitted(false);seen.current.clear();readTimes.current.clear();initialized.current=false;setLoadFailed(true);}
   if(!r.ok)throw Error();
   const at=new Date().toISOString();readTimes.current.set(id,at);setNotices(values=>values.map(n=>n.event_id===id?{...n,read_at:at}:n));setCount(n=>n===null?null:Math.max(0,n-1));pollNow.current?.();
  }catch{if(!signal.aborted)setReadFailed(true);}
  finally{readingIds.current.delete(id);if(!signal.aborted)setReading(values=>values.filter(v=>v!==id));}
 };
 const visible=notices.filter(n=>matchesStoreBellFilter(n,filter));
 const label=count===null?'Pedidos online: avisos no disponibles':`Pedidos online: ${count} avisos no leídos`;
 return <div className="relative">
  <button ref={trigger} type="button" className="pos-ui-focus min-h-11 rounded-xl border border-[var(--pos-line-subtle)] px-3 py-2" aria-expanded={open} aria-controls="pos-store-notification-panel" aria-label={label} onClick={()=>setOpen(!open)}>{String.fromCodePoint(0x1f514)} <span aria-live="polite">{count===null?'—':count}</span>{loadFailed?' · !':''}</button>
  {open&&<section id="pos-store-notification-panel" aria-label="Avisos de pedidos" onKeyDown={event=>{if(event.key==='Escape'){setOpen(false);trigger.current?.focus();}}} className="fixed inset-x-3 top-16 z-50 max-h-[75vh] overflow-auto rounded-2xl border border-[var(--pos-line-subtle)] bg-[var(--pos-panel)] p-4 text-sm text-[var(--pos-text-primary)] shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
   <div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold">Pedidos online</h2><p className="mt-1 text-xs text-[var(--pos-text-muted)]">{count===null?'Consultando avisos':`${count} ${count===1?'aviso no leído':'avisos no leídos'}`}</p></div><button type="button" className="pos-ui-focus min-h-11 px-2" aria-label="Cerrar avisos" onClick={()=>setOpen(false)}>Cerrar</button></div>
   {loadFailed&&<div role="status" className="mt-3 rounded-lg border border-[var(--pos-line-subtle)] p-3"><p>No se pudieron actualizar los avisos. {count===null?'El número de avisos es desconocido.':'Se muestran los últimos datos disponibles.'}</p><button type="button" className="pos-ui-focus mt-1 min-h-11 text-[var(--pos-primary)] underline" onClick={()=>pollNow.current?.()}>Reintentar</button></div>}
   {readFailed&&<p role="status" className="mt-3">No se pudo marcar el aviso como leído. Intenta de nuevo.</p>}
   {soundFailed&&<p role="status" className="mt-3">No se pudo cambiar el sonido. Revisa el audio del navegador.</p>}
   <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-[var(--pos-text-muted)]">Lectura personal · últimos 100 avisos</p><button type="button" className="pos-ui-focus min-h-11 text-xs text-[var(--pos-primary)] underline" onClick={async()=>{try{if(sound){await audio.current?.suspend();setSound(false);}else{audio.current??=new AudioContext();await audio.current.resume();setSound(true);}setSoundFailed(false);}catch{setSoundFailed(true);}}}>{sound?'Desactivar sonido':'Activar sonido'}</button></div>
   {historicalOmitted&&<p className="mt-2 text-xs text-[var(--pos-text-muted)]">Los avisos anteriores al cambio siguen disponibles en el historial de cada pedido; no se marcaron como leídos.</p>}
   <div className="mt-2 flex gap-2 overflow-x-auto pb-2" role="group" aria-label="Filtrar avisos recientes">{filters.map(option=><button key={option.value} type="button" aria-pressed={filter===option.value} onClick={()=>{if(filterRequest.current.value===option.value)return;filterRequest.current={value:option.value,revision:filterRequest.current.revision+1};seen.current.clear();initialized.current=false;setFilter(option.value);setFilterLoading(true);pollNow.current?.();}} className={'pos-ui-focus min-h-11 shrink-0 rounded-full border px-3 text-xs '+(filter===option.value?'border-[var(--pos-primary)] text-[var(--pos-primary)]':'border-[var(--pos-line-subtle)]')}>{option.label}</button>)}</div>
   {count===null&&!loadFailed&&<p role="status" className="mt-4">Cargando avisos…</p>}
   {filterLoading&&<p role="status" className="mt-4">Actualizando avisos…</p>}
   {count!==null&&!filterLoading&&!visible.length&&<p className="mt-4">{filter==='all'?'Todavía no hay avisos.':'No hay avisos recientes para este filtro.'}</p>}
   <div className="mt-2 divide-y divide-[var(--pos-line-subtle)]">{visible.map(n=><article className={'py-4 '+(n.read_at?'':'font-medium')} key={n.event_id}><div className="mb-2 flex items-center justify-between gap-2 text-xs"><span className={n.read_at?'text-[var(--pos-text-muted)]':'text-[var(--pos-primary)]'}>{n.read_at?'Leído':'● No leído'}</span><time dateTime={n.store_order_events.created_at} className="text-[var(--pos-text-muted)]">{orderDate(n.store_order_events.created_at)}</time></div><Link className="pos-ui-focus block rounded-lg hover:underline" onClick={()=>setOpen(false)} href={'/brand/'+encodeURIComponent(brandSlug)+'/pos/online-store/orders?order='+encodeURIComponent(n.store_order_events.order_id)}><span className="font-semibold">Pedido #{orderFolio(n.store_order_events.order_id)}</span><span className="mt-1 block">{orderEventLabel(n.store_order_events.kind)}</span><span className="mt-2 block text-xs text-[var(--pos-primary)]">Ver pedido</span></Link>{!n.read_at&&<button type="button" className="pos-ui-focus mt-2 min-h-11 text-xs text-[var(--pos-primary)] underline disabled:opacity-50" disabled={reading.includes(n.event_id)} onClick={()=>void read(n.event_id)}>{reading.includes(n.event_id)?'Guardando…':'Marcar como leído'}</button>}</article>)}</div>
  </section>}
 </div>;
}
