"use client";
import {useEffect,useState} from "react";

type Order={orderId:string;currency:string;paidAt:string|null;paymentState:"PAID"|"REVIEW";regularSubtotalCents:number|null;discountCents:number|null;subtotalCents:number;shippingCents:number;totalCents:number;confirmedRefundCents:number;pendingRefundCents:number;reviewRefundCents:number;failedRefundCents:number;refundRequired:boolean;refundDueCents:number};
type Refund={orderId:string;refundId:string;currency:string;amountCents:number;confirmedEventAt:string};
type Report={channel:"ONLINE";timezone:string;asOf:string;orders:Order[];confirmedRefunds:Refund[]};
type Result={enabled:boolean;unsupportedFilters?:boolean;data?:Report};
const validAmount=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const optionalAmount=(v:unknown):v is number|null=>v===null||validAmount(v);
const validCurrency=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z]{3}$/.test(v);
function parseReport(v:unknown):Report{
 if(!v||typeof v!=="object")throw Error("Respuesta online inválida.");
 const r=v as Report;
 if(r.channel!=="ONLINE"||typeof r.timezone!=="string"||typeof r.asOf!=="string"||!Number.isFinite(Date.parse(r.asOf))||!Array.isArray(r.orders)||!Array.isArray(r.confirmedRefunds))throw Error("Respuesta online inválida.");
 for(const o of r.orders){if(!o||typeof o.orderId!=="string"||!validCurrency(o.currency)||!['PAID','REVIEW'].includes(o.paymentState)||!optionalAmount(o.regularSubtotalCents)||!optionalAmount(o.discountCents)||![o.subtotalCents,o.shippingCents,o.totalCents,o.confirmedRefundCents,o.pendingRefundCents,o.reviewRefundCents,o.failedRefundCents,o.refundDueCents].every(validAmount)||o.confirmedRefundCents>o.totalCents||typeof o.refundRequired!=="boolean"||(o.paidAt!==null&&(typeof o.paidAt!=="string"||!Number.isFinite(Date.parse(o.paidAt)))))throw Error("Respuesta online inválida.");}
 for(const x of r.confirmedRefunds){if(!x||typeof x.orderId!=="string"||typeof x.refundId!=="string"||!validCurrency(x.currency)||!validAmount(x.amountCents)||typeof x.confirmedEventAt!=="string"||!Number.isFinite(Date.parse(x.confirmedEventAt)))throw Error("Respuesta online inválida.");}
 try{new Intl.DateTimeFormat('es-MX',{timeZone:r.timezone});}catch{throw Error("Zona horaria online inválida.");}
 return r;
}
function amount(cents:number|null,currency:string){if(cents===null)return "Sin desglose";const whole=BigInt(Math.floor(cents/100)),fraction=String(cents%100).padStart(2,'0');return `${currency.toUpperCase()} ${new Intl.NumberFormat('es-MX').format(whole)}.${fraction}`;}
export default function PosOnlineFinance({base,params,zone,onTimezone}:{base:string;params:string;zone:string;onTimezone:(value:string)=>void}){
 const [result,setResult]=useState<Result|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0),[page,setPage]=useState(1);
 useEffect(()=>{const controller=new AbortController();
  void Promise.resolve().then(()=>{if(controller.signal.aborted)return;setResult(null);setError('');setLoading(true);setPage(1);return fetch(`${base}&${params}&online=1`,{signal:controller.signal,cache:'no-store'}).then(async response=>{const body=await response.json();if(!response.ok||!body.ok)throw Error(body.error||'No se pudo consultar el reporte online.');if(typeof body.enabled!=="boolean")throw Error('Respuesta online inválida.');return body.enabled&&!body.unsupportedFilters?{enabled:true,data:parseReport(body.data)}:{enabled:body.enabled,unsupportedFilters:body.unsupportedFilters===true};}).then(value=>{if(value&&!controller.signal.aborted){if(value.data)onTimezone(value.data.timezone);setResult(value);}});}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Error de consulta online.');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();
 },[base,params,attempt,onTimezone]);
 if(!loading&&!error&&!result?.enabled)return null;
 const date=(value:string|null)=>value?new Date(value).toLocaleString('es-MX',{timeZone:result?.data?.timezone||zone}):'Sin fecha confirmada';
 const report=result?.data;
 return <section className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4" aria-label="Ventas online">
  <h2 className="text-lg font-bold">Ventas online</h2>
  <p className="text-xs text-slate-400">Pagos Stripe separados del efectivo y de los totales de caja. Los importes son del comprador; no representan depósitos bancarios ni incluyen comisiones. Los reembolsos confirmados se muestran por su fecha de confirmación y no se descuentan dos veces.</p>
  {loading&&<p role="status">Consultando pagos online…</p>}
  {error&&<p role="alert" className="text-rose-300">{error} <button className="underline" onClick={()=>setAttempt(n=>n+1)}>Reintentar</button></p>}
  {result?.unsupportedFilters&&<p>Los filtros de operador, caja, turno o método no aplican a pagos online. Retíralos para consultar esta sección.</p>}
  {report&&<><p className="text-xs text-slate-400">Situación al {date(report.asOf)}. Los pedidos en revisión no son pagos confirmados. Cancelar o reintegrar existencias no confirma un reembolso.</p>
   <div className="overflow-auto" tabIndex={0}><table className="w-full text-left text-xs"><thead><tr>{['Pedido','Pago online','Precio regular','Descuento','Productos después del descuento','Envío','Total cobrado','Reembolsos confirmados al corte','Ingreso neto al corte','Pendientes / revisión'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{report.orders.slice((page-1)*50,page*50).map(o=><tr key={o.orderId} className="border-t border-white/10"><td className="p-2 break-all">{o.orderId}</td><td className="p-2">{o.paymentState==='PAID'?`Confirmado · ${date(o.paidAt)}`:'En revisión'}</td><td className="p-2">{amount(o.regularSubtotalCents,o.currency)}</td><td className="p-2">{amount(o.discountCents,o.currency)}</td><td className="p-2">{amount(o.subtotalCents,o.currency)}</td><td className="p-2">{amount(o.shippingCents,o.currency)}</td><td className="p-2">{o.paymentState==='PAID'?amount(o.totalCents,o.currency):'Sin confirmar'}</td><td className="p-2">{amount(o.confirmedRefundCents,o.currency)}</td><td className="p-2">{o.paymentState==='PAID'?amount(o.totalCents-o.confirmedRefundCents,o.currency):'Sin confirmar'}</td><td className="p-2">Pendiente o requiere gestión: {amount(o.pendingRefundCents,o.currency)} · En revisión: {amount(o.reviewRefundCents,o.currency)} · Fallido: {amount(o.failedRefundCents,o.currency)}{o.refundRequired&&o.refundDueCents>0&&<> · Reembolso requerido no confirmado: {amount(o.refundDueCents,o.currency)}</>}</td></tr>)}</tbody></table>{report.orders.length===0&&<p className="p-3 text-sm">Sin pedidos online en este periodo.</p>}</div>
   <div className="flex justify-end gap-3 text-sm"><button disabled={page===1} onClick={()=>setPage(n=>n-1)}>Anterior</button><span>{page} / {Math.max(1,Math.ceil(report.orders.length/50))}</span><button disabled={page*50>=report.orders.length} onClick={()=>setPage(n=>n+1)}>Siguiente</button></div>
   <h3 className="font-semibold">Reembolsos confirmados en el periodo</h3><p className="text-xs text-slate-400">Incluye pagos de periodos anteriores; la lista anterior muestra el estado de cada pedido al corte. Son dos vistas del mismo reembolso, no ingresos o salidas adicionales.</p><div className="max-h-72 overflow-auto" tabIndex={0}><table className="w-full text-left text-xs"><thead><tr>{['Pedido','Reembolso','Confirmación','Importe'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{report.confirmedRefunds.map(x=><tr key={x.refundId} className="border-t border-white/10"><td className="p-2 break-all">{x.orderId}</td><td className="p-2 break-all">{x.refundId}</td><td className="p-2">{date(x.confirmedEventAt)}</td><td className="p-2">{amount(x.amountCents,x.currency)}</td></tr>)}</tbody></table>{!report.confirmedRefunds.length&&<p className="p-3 text-sm">Sin reembolsos confirmados en este periodo.</p>}</div>
  </>}
 </section>;
}
