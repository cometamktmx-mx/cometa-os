"use client";

import {useId} from 'react';

// Server-owned options only. Amount is the buyer's confirmed shipping charge;
// this component does not fetch, quote, calculate subsidies or select a default.
export type ShippingOption = {
 id:string;
 carrierName:string;
 serviceName:string;
 currency:string;
 amountCents:number;
 providerCostCents:number;
 merchantSubsidyCents:number;
 promotionVersion:string|null;
 originVerificationRequired:boolean;
 deliveryDays:number;
};
export type ShippingOptionsProps = {
 status:'idle'|'loading'|'ready'|'error';
 options:readonly ShippingOption[];
 selectedId:string|null;
 onSelect:(id:string)=>void;
};

function validText(value:unknown):value is string{
 return typeof value==='string'&&value.length>0&&value.length<=200&&value===value.trim()&&!/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value);
}
function validOption(value:ShippingOption):boolean{
 return !!value&&validText(value.id)&&validText(value.carrierName)&&validText(value.serviceName)&&
  typeof value.currency==='string'&&/^(?:MXN|USD|EUR)$/.test(value.currency)&&
  Number.isSafeInteger(value.amountCents)&&value.amountCents>=0&&
  Number.isSafeInteger(value.providerCostCents)&&value.providerCostCents>0&&
  Number.isSafeInteger(value.merchantSubsidyCents)&&value.merchantSubsidyCents>=0&&
  value.amountCents<=value.providerCostCents&&value.merchantSubsidyCents===value.providerCostCents-value.amountCents&&
  (value.promotionVersion===null||validText(value.promotionVersion))&&
  (value.amountCents!==0||validText(value.promotionVersion))&&
  // This is only a provider-reported prerequisite, not proof of verification.
  value.originVerificationRequired===false&&
  Number.isSafeInteger(value.deliveryDays)&&value.deliveryDays>=0;
}
function formatCents(cents:number,currency:string):string{
 // Format the whole amount as BigInt and replace only its decimal fraction, so
 // even large safe-integer cent values cannot lose a cent through division.
 const whole=BigInt(Math.floor(cents/100)),fraction=String(cents%100).padStart(2,'0');
 return new Intl.NumberFormat('es-MX',{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2})
  .formatToParts(whole).map(part=>part.type==='fraction'?fraction:part.value).join('');
}

export function ShippingOptions({status,options,selectedId,onSelect}:ShippingOptionsProps){
 const groupId=useId();
 if(status==='idle')return <p>Consulta el envío para ver las opciones disponibles.</p>;
 if(status==='loading')return <p role="status">Consultando opciones de envío…</p>;
 if(status==='error')return <p role="alert">No se pudieron consultar las opciones de envío.</p>;
 if(status!=='ready'||!Array.isArray(options)||typeof onSelect!=='function'||(selectedId!==null&&!validText(selectedId)))return <p role="alert">No se pueden mostrar las opciones de envío.</p>;
 if(!options.length)return <p role="status">No hay opciones de envío disponibles.</p>;
 if(options.some(option=>!validOption(option))||new Set(options.map(option=>option.id)).size!==options.length)return <p role="alert">No se pueden mostrar las opciones de envío.</p>;
 return <fieldset>
  <legend>Opciones de envío</legend>
  {options.map(option=><label key={option.id} style={{display:'flex',alignItems:'center',gap:12,minHeight:48,padding:'12px',cursor:'pointer'}}>
   <input type="radio" name={groupId} value={option.id} checked={selectedId===option.id} onChange={()=>onSelect(option.id)} style={{width:20,height:20,flexShrink:0}} />
   <span><strong>{option.carrierName} · {option.serviceName}</strong><br />{formatCents(option.amountCents,option.currency)} · Plazo estimado: {option.deliveryDays} {option.deliveryDays===1?'día':'días'}</span>
  </label>)}
 </fieldset>;
}
