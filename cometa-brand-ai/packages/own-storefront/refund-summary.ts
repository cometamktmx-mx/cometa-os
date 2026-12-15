// Only the aggregate of provider-verified observations leaves the server.
// Unknown data never becomes a zero refund or a confirmation.
export type RefundSummary = { state:'unknown' } | {
  state:'known'; confirmedCents:number; pendingCents:number; actionCents:number; reviewCents:number;
  failedCents:number; canceledCents:number;
};
export const unknownRefundSummary = ():RefundSummary => ({state:'unknown'});

// Avoid losing a cent when a large safe integer is divided as a floating point.
export function formatRefundCents(cents:number,currency:string):string {
 if(!Number.isSafeInteger(cents)||cents<0||!/^[A-Z]{3}$/.test(currency))return 'Importe no disponible';
 const amount=BigInt(cents),hundred=BigInt(100),whole=amount/hundred,fraction=String(amount%hundred).padStart(2,'0');
 try{return new Intl.NumberFormat('es-MX',{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2})
  .formatToParts(whole).map(part=>part.type==='fraction'?fraction:part.value).join('');}
 catch{return 'Importe no disponible';}
}

export function summarizeRefunds(value:unknown,totalCents:unknown,currency:unknown):RefundSummary {
 if(!Number.isSafeInteger(totalCents)||Number(totalCents)<=0||typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency)||
    !value||typeof value!=='object'||Array.isArray(value))return unknownRefundSummary();
 // The ledger starts as {} for pre-existing orders too. Without a separately
 // verified coverage marker an empty object does not establish a zero refund.
 const entries=Object.entries(value);if(entries.length===0||entries.length>100)return unknownRefundSummary();
 const sums={confirmedCents:0,pendingCents:0,actionCents:0,reviewCents:0,failedCents:0,canceledCents:0};
 for(const [id,raw] of entries){
  if(!/^re_[A-Za-z0-9]+$/.test(id)||!raw||typeof raw!=='object'||Array.isArray(raw))return unknownRefundSummary();
  const refund=raw as Record<string,unknown>,amount=refund.amountCents,created=refund.eventCreated;
  if(!Number.isSafeInteger(amount)||Number(amount)<=0||Number(amount)>Number(totalCents)||refund.currency!==currency||
    !Number.isSafeInteger(created)||Number(created)<=0||typeof refund.status!=='string')return unknownRefundSummary();
  const field=refund.status==='succeeded'?'confirmedCents':refund.status==='pending'?'pendingCents':refund.status==='requires_action'?'actionCents':
   refund.status==='reconcile'?'reviewCents':refund.status==='failed'?'failedCents':refund.status==='canceled'?'canceledCents':null;
  if(!field)return unknownRefundSummary();
  if(refund.status==='succeeded'&&(!Number.isSafeInteger(refund.confirmedEventCreated)||Number(refund.confirmedEventCreated)<=0||Number(refund.confirmedEventCreated)>Number(created)))return unknownRefundSummary();
  sums[field]+=Number(amount);if(!Number.isSafeInteger(sums[field]))return unknownRefundSummary();
 }
 if(sums.confirmedCents+sums.pendingCents+sums.actionCents+sums.reviewCents>Number(totalCents))return unknownRefundSummary();
 return {state:'known',...sums};
}

export function refundMessages(summary:RefundSummary|undefined,refundRequired:boolean,totalCents:number,format:(cents:number)=>string):string[] {
 if(!summary||summary.state!=='known')return [refundRequired?
  'Inventario reintegrado. No se pudo confirmar el estado del reembolso; consulta al proveedor.':
  'No se pudo consultar el estado de los reembolsos; verifica con el proveedor.'];
 const messages:string[]=[];
 if(refundRequired)messages.push('Inventario reintegrado. El estado del reembolso se confirma por separado.');
 if(summary.confirmedCents)messages.push(`Reembolso confirmado: ${format(summary.confirmedCents)}.`);
 if(summary.pendingCents)messages.push(`Reembolso en proceso: ${format(summary.pendingCents)}.`);
 if(summary.actionCents)messages.push(`Reembolso que requiere gestión: ${format(summary.actionCents)}.`);
 if(summary.reviewCents)messages.push(`Reembolso pendiente de conciliación: ${format(summary.reviewCents)}.`);
 if(summary.failedCents)messages.push(`Intentos de reembolso fallidos: ${format(summary.failedCents)}.`);
 if(summary.canceledCents)messages.push(`Intentos de reembolso cancelados: ${format(summary.canceledCents)}.`);
 messages.push('El historial completo de reembolsos está pendiente de conciliación.');
 if(refundRequired&&Number.isSafeInteger(totalCents)&&totalCents>summary.confirmedCents)
  messages.push(`Importe aún no confirmado como reembolsado: ${format(totalCents-summary.confirmedCents)}.`);
 return messages;
}
