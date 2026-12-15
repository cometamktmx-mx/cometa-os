'use client';
import {useEffect,useRef,useState} from 'react';
import {buyerAttemptId} from '../../../lib/buyer-attempt';
import './order-access.css';

type Order={id:string;status:string;preparationStatus:string;deliveryStatus:string;deliveryMethod:string;totalCents:number;currency:string};
const labels:Record<string,string>={PENDING:'Pendiente',PAID:'Pago confirmado',PAYMENT_REVIEW:'Pago en revisión',CANCELLED:'Cancelado',EXPIRED:'Vencido',NEW:'Por preparar',PREPARING:'En preparación',READY:'Listo',SHIPPED:'Enviado',DELIVERED:'Entregado',PICKUP:'Recolección',SHIPPING:'Envío'};

export default function BuyerOrderAccess(){
 const [link,setLink]=useState(''),[code,setCode]=useState(''),[order,setOrder]=useState<Order|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const inFlight=useRef(false),redeemed=useRef(false),binding=useRef<string|null>(null);
 const generation=useRef(0),controller=useRef<AbortController|null>(null);
 useEffect(()=>{
  const adopt=()=>{
   const fragment=window.location.hash.slice(1);if(fragment)history.replaceState(null,'',window.location.pathname+window.location.search);
   generation.current++;controller.current?.abort();controller.current=null;inFlight.current=false;redeemed.current=false;binding.current=null;
   setBusy(false);setOrder(null);setCode('');setLink('');setError('');
   if(fragment){if(/^[A-Za-z0-9_-]{43}$/.test(fragment))setLink(fragment);else setError('El enlace no es válido.');}
  };
  adopt();window.addEventListener('hashchange',adopt);
  return()=>{generation.current++;controller.current?.abort();window.removeEventListener('hashchange',adopt);};
 },[]);
 async function read(version:number,signal:AbortSignal){
  if(!binding.current)throw Error();
  const r=await fetch('/api/order-access',{cache:'no-store',headers:{'x-magenta-order-binding':binding.current},signal});
  if(generation.current!==version)return false;
  if(!r.ok){if(r.status===403){redeemed.current=false;binding.current=null;}throw Error();}
  const body=await r.json();if(generation.current!==version)return false;
  if(!body?.order||typeof body.order.id!=='string')throw Error();setOrder(body.order);return true;
 }
 async function submit(e:React.FormEvent){e.preventDefault();if(inFlight.current||!link||!/^\d{6}$/.test(code))return;
 const version=generation.current,request=new AbortController();controller.current=request;inFlight.current=true;setBusy(true);setError('');try{
  if(!redeemed.current){
   const attemptId=await buyerAttemptId(link,sessionStorage,crypto);
   if(generation.current!==version)return;
   const r=await fetch('/api/order-access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({link,code,attemptId}),cache:'no-store',signal:request.signal});
   if(generation.current!==version)return;
   if(!r.ok)throw Error();const result=await r.json();if(generation.current!==version)return;
   if(typeof result?.binding!=='string'||!/^[0-9a-f]{64}$/.test(result.binding))throw Error();binding.current=result.binding;redeemed.current=true;
  }
  if(await read(version,request.signal)){setLink('');setCode('');}
 }catch{if(generation.current===version)setError('No pudimos abrir el pedido. Reintenta en esta pestaña o vuelve a abrir el enlace de tu correo en ella; si el problema continúa, contacta a la tienda.');}
 finally{if(generation.current===version){controller.current=null;inFlight.current=false;setBusy(false);}}}
 return <main className="buyer-order-access"><h1>Consulta tu pedido</h1>
  {order?<section aria-live="polite"><p>Pedido {order.id.slice(0,8).toUpperCase()}</p><p>Pago: {labels[order.status]??'En revisión'}</p><p>Preparación: {labels[order.preparationStatus]??'En revisión'}</p><p>Entrega: {labels[order.deliveryStatus]??'En revisión'} · {labels[order.deliveryMethod]??'Por confirmar'}</p><p>Total: {order.currency} {(order.totalCents/100).toFixed(2)}</p></section>:
   <form onSubmit={submit}><p>{link?'Introduce el código que recibiste por correo.':'Abre el enlace de tu correo para consultar el pedido.'}</p><label htmlFor="order-code">Código de seis dígitos</label><input id="order-code" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6}/><button disabled={busy||!link||code.length!==6}>{busy?'Consultando…':'Consultar pedido'}</button></form>}
  {error&&<p role="alert">{error}</p>}<p><a href="mailto:guiasmagenta@gmail.com">Contactar a la tienda</a></p></main>;
}
