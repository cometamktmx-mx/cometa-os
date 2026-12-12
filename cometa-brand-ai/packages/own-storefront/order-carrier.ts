import type {OrderCarrierSelection} from './operations-contract';
const label=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=160&&value===value.trim()&&!/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value);
/** Project only service labels from a quote whose identity was verified. */
export function parseOrderCarrierQuote(value:unknown,brandId:string,id:string,ownerHash?:string):OrderCarrierSelection|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const row=value as Record<string,unknown>,metadata=row.quote_metadata;
 if(row.id!==id||row.brand_id!==brandId||(ownerHash!==undefined&&row.owner_hash!==ownerHash)||row.provider!=='SKYDROPX'||!metadata||typeof metadata!=='object'||Array.isArray(metadata))return null;
 const m=metadata as Record<string,unknown>;
 if(m.version!==1||m.delivery!=='SHIPPING'||!label(m.carrier)||!label(m.serviceName)||!Number.isSafeInteger(m.etaDays)||Number(m.etaDays)<0||Number(m.etaDays)>365)return null;
 return {carrier:m.carrier,serviceName:m.serviceName,etaDays:Number(m.etaDays)};
}
