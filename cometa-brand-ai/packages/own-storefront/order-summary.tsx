import { money } from './checkout-contract';
import { useState } from 'react';
import { variantAttributesLabel } from './product-contract';
import { formatRefundCents, refundMessages, type RefundSummary } from './refund-summary';
import type { OrderCarrierSelection } from './operations-contract';

export type OrderMedia = Record<string,{url:string;kind:'color'|'general'}>;
export function OrderPhoto({image,historic=false}:{image:OrderMedia[string]|undefined;historic?:boolean}) {
  const [failed,setFailed]=useState(false);
  return image && !failed ? <><img src={image.url} alt="" onError={()=>setFailed(true)}/>{(historic || image.kind === 'general') && <small>{historic ? 'Imagen actual' : 'Imagen general'}{historic && image.kind === 'general' ? ' · general' : ''}</small>}</> : <span>Imagen pendiente</span>;
}
export type CustomerOrder = {
  id:string; status:string; total_cents:number; subtotal_cents:number; shipping_cents:number; currency:string; expires_at:string;
  payment_method?:string; delivery_method?:string; preparation_status?:string; delivery_status?:string; tracking?:string|null;
  refund_required?:boolean; refundSummary?:RefundSummary;
  carrierSelection?:OrderCarrierSelection|null;
  items?:{product_id:string;variant_id:string;quantity:number;unit_cents:number;snapshot:{name:string;variantName:string;options?:unknown;retailUnitCents?:number}}[];
  delivery_snapshot?:{pickup?:{address?:string;hours?:string;instructions?:string}};
};

export function customerOrderState(order:CustomerOrder) {
  const cancelled = order.status === 'CANCELLED' || order.preparation_status === 'CANCELLED' || order.delivery_status === 'CANCELLED';
  const refunded = order.refundSummary?.state === 'known' && order.refundSummary.confirmedCents >= order.total_cents && order.total_cents > 0;
  if (refunded) return {title:'Pedido reembolsado', detail:'La devolución del pago está confirmada.', successful:false};
  if (cancelled) return {title:'Pedido cancelado', detail:order.status === 'PAID' ? 'El pago y cualquier devolución se muestran por separado.' : 'Este intento de compra está cancelado.', successful:false};
  if (order.refund_required) return {title:'Devolución por confirmar', detail:'Consulta el estado de la devolución en el detalle del pedido.', successful:false};
  if (order.status === 'PAID') return {title:'Gracias por tu compra', detail:'Recibimos tu pedido.', successful:true};
  if (order.status === 'PENDING') return {title:'Pago pendiente', detail:'Tu pedido aún no está pagado.', successful:false};
  if (order.status === 'PAYMENT_REVIEW') return {title:'Pago en revisión', detail:'Estamos verificando el estado de tu pago.', successful:false};
  if (order.status === 'EXPIRED') return {title:'Intento vencido', detail:'Este intento de compra ya venció.', successful:false};
  if (order.status === 'FAILED') return {title:'Pago fallido', detail:'No se confirmó el pago de este intento.', successful:false};
  return {title:'Estado por confirmar', detail:'Actualiza el estado para consultar tu pedido.', successful:false};
}

export function OrderSummary({order,media,busy,onRefresh,onResume,onCancel}:{order:CustomerOrder;media:OrderMedia;busy:boolean;onRefresh:()=>void;onResume:()=>void;onCancel:()=>void}) {
  const state = customerOrderState(order), items = order.items ?? [];
  const groups = new Map<string, typeof items>();
  items.forEach((item,index) => { const key = item.product_id || `line-${index}`; groups.set(key, [...(groups.get(key) ?? []),item]); });
  const knownRetail = items.length > 0 && items.every(item => Number.isSafeInteger(item.snapshot?.retailUnitCents) && Number(item.snapshot.retailUnitCents) >= item.unit_cents);
  const retail = knownRetail ? items.reduce((sum,item) => sum + Number(item.snapshot.retailUnitCents) * item.quantity,0) : null;
  const knownDiscount = retail !== null && Number.isSafeInteger(retail) && retail >= order.subtotal_cents ? retail - order.subtotal_cents : null;
  const deliveryKnown = order.delivery_method === 'PICKUP' || order.delivery_method === 'SHIPPING';
  const steps = order.delivery_method === 'PICKUP' ? ['Confirmado','En preparación','Listo para recoger','Entregado'] : ['Confirmado','En preparación','Enviado','Entregado'];
  const step = order.delivery_status === 'DELIVERED' ? 3 : order.delivery_status === 'SHIPPED' && order.delivery_method === 'SHIPPING' ? 2 : order.preparation_status === 'READY' && order.delivery_method === 'PICKUP' ? 2 : ['PREPARING','READY'].includes(order.preparation_status ?? '') ? 1 : 0;
  return <section className="m6-order m6-order-detail" aria-labelledby="m6-order-title">
    <div className="m6-order-intro"><p className="m6-order-kicker">Pedido {order.id.slice(0,8).toUpperCase()}</p><h1 id="m6-order-title">{state.title}</h1><p>{state.detail}</p></div>
    {state.successful && deliveryKnown && <ol className="m6-order-steps" aria-label="Seguimiento del pedido">{steps.map((label,index)=><li key={label} className={index <= step ? 'is-complete' : ''} aria-current={index === step ? 'step' : undefined}><span aria-hidden="true"/>{label}</li>)}</ol>}
    <div className="m6-order-columns"><div><h2>Tu pedido</h2>{[...groups.entries()].map(([key,group]) => <section className="m6-order-group" key={key}><h3>{group[0].snapshot?.name || 'Producto'}</h3>{group.map((item,index)=>{const image=media[item.variant_id]; const regular=item.snapshot?.retailUnitCents;return <div className="m6-order-line" key={`${item.variant_id}-${index}`}><div className="m6-order-media"><OrderPhoto key={image?.url} image={image} historic/></div><div><p>{variantAttributesLabel(item.snapshot?.options,item.snapshot?.variantName) || 'Variante'}</p><p>{item.quantity} {item.quantity === 1 ? 'pieza' : 'piezas'}</p>{Number.isSafeInteger(regular) && Number(regular)>item.unit_cents && <p>Precio regular: {money(Number(regular),order.currency)} por pieza · Descuento: {money((Number(regular)-item.unit_cents)*item.quantity,order.currency)}</p>}<strong>{money(item.unit_cents * item.quantity,order.currency)}</strong>{item.quantity > 1 && <small>{money(item.unit_cents,order.currency)} por pieza</small>}</div></div>;})}</section>)}</div>
      <aside className="m6-order-totals"><p className="m6-order-payment">{order.status === 'PAID' ? 'Pago confirmado' : order.status === 'PAYMENT_REVIEW' ? 'Pago en revisión' : 'Pago ' + (order.status === 'PENDING' ? 'pendiente' : 'no confirmado')}</p><dl><div><dt>Productos{retail === null ? ' (precio final)' : ''}</dt><dd>{money(retail ?? order.subtotal_cents,order.currency)}</dd></div>{knownDiscount !== null && knownDiscount > 0 && <div><dt>Descuento</dt><dd>−{money(knownDiscount,order.currency)}</dd></div>}<div><dt>{order.delivery_method === 'PICKUP' ? 'Recolección' : order.delivery_method === 'SHIPPING' ? 'Envío' : 'Entrega'}</dt><dd>{money(order.shipping_cents,order.currency)}</dd></div><div className="m6-total"><dt>Total</dt><dd>{money(order.total_cents,order.currency)}</dd></div></dl>
      {order.delivery_method==='SHIPPING' && <div className="m6-carrier-selection"><strong>Servicio de envío</strong>{order.carrierSelection?<p>{order.carrierSelection.carrier} · {order.carrierSelection.serviceName}<br/><small>Plazo estimado al cotizar: {order.carrierSelection.etaDays} {order.carrierSelection.etaDays===1?'día':'días'}</small></p>:<p>Servicio no disponible en este registro.</p>}</div>}
      {order.refundSummary ? (order.refund_required || ['PAID','PAYMENT_REVIEW'].includes(order.status)) && refundMessages(order.refundSummary,order.refund_required === true,order.total_cents,n=>formatRefundCents(n,order.currency)).map(message=><p role="status" key={message}>{message}</p>) : order.refund_required && <p>El estado del reembolso no se ha confirmado.</p>}
      {state.successful && <div className="m6-next"><h2>¿Qué sigue?</h2><p>{order.delivery_status === 'DELIVERED' ? 'Tu pedido figura como entregado.' : order.delivery_method === 'PICKUP' ? 'Consulta aquí cuándo esté listo para recoger.' : order.delivery_method === 'SHIPPING' ? 'Consulta aquí el avance de tu entrega.' : 'Consulta aquí el avance de tu pedido.'}</p>{order.tracking && <p>Guía: {order.tracking}</p>}{order.delivery_method === 'PICKUP' && order.delivery_snapshot?.pickup && <p>{[order.delivery_snapshot.pickup.address,order.delivery_snapshot.pickup.hours,order.delivery_snapshot.pickup.instructions].filter(Boolean).join(' · ')}</p>}</div>}
      {order.status === 'PAYMENT_REVIEW' && <p>No se confirmó una venta con inventario disponible. No se ha emitido un reembolso automático.</p>}
      {order.status === 'PENDING' && <><p>Reserva hasta {new Date(order.expires_at).toLocaleString()}.</p><button disabled={busy} onClick={onResume}>{order.payment_method === 'WHATSAPP' ? 'Abrir WhatsApp con folio' : 'Reanudar pago'}</button><button className="m6-secondary" disabled={busy} onClick={onCancel}>Cancelar intento pendiente</button></>}
      <div className="m6-order-actions"><button className="m6-secondary" disabled={busy} onClick={onRefresh}>Actualizar estado</button><a href="/catalogo">Seguir comprando</a><a href="/pedidos">Mis pedidos</a></div></aside></div>
  </section>;
}
