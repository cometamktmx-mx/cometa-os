'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { money } from '../../../../packages/own-storefront/checkout-contract';
import { orderStatusLabels } from '../../../../packages/own-storefront/operations-contract';

type Order = {id:string;status:string;currency:string;total_cents:number;preparation_status?:string;delivery_status?:string};
export function OrdersClient() {
  const [orders,setOrders]=useState<Order[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
  useEffect(()=>{const abort=new AbortController();void fetch('/api/checkout?list=1',{cache:'no-store',signal:abort.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error();setOrders(d.orders??[]);}).catch(()=>{if(!abort.signal.aborted)setError('No se pudieron consultar tus pedidos. Intenta de nuevo.');}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});return()=>abort.abort();},[]);
  return <main className="m6-checkout"><Link href="/catalogo">← Explorar la colección</Link><h1>Mis pedidos</h1><p>Pedidos creados en este navegador. Conserva esta sesión para consultarlos.</p>{loading&&<p role="status">Cargando…</p>}{error&&<p role="alert">{error}</p>}{!loading&&!error&&!orders.length&&<section className="m6-empty"><h2>Aún no tienes pedidos aquí</h2><p>Cuando hagas una compra desde este navegador, podrás consultar su estado en esta página.</p><Link className="m6-button" href="/catalogo">Explorar la colección</Link></section>}{orders.map(o=><article className="m6-card" key={o.id}><Link href={'/pedido/'+o.id}>Pedido {o.id.slice(0,8).toUpperCase()}</Link><p>{o.preparation_status === 'CANCELLED' || o.delivery_status === 'CANCELLED' ? 'Pedido cancelado' : orderStatusLabels[o.status] ?? 'Estado por confirmar'} · {money(o.total_cents,o.currency)}</p></article>)}</main>;
}
