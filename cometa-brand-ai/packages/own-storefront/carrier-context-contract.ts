import {uuidPattern} from './product-contract';

export type CarrierOrigin={countryCode:string;postalCode:string;state:string;city:string;district:string};
export type CarrierProfile={productId:string;maxPieces:number;unitWeightGrams:number;packagingWeightGrams:number;lengthMm:number;widthMm:number;heightMm:number};
export type CarrierContext={locationId:string;origin:CarrierOrigin;profiles:CarrierProfile[];packingMode:'per-product'};
export type SavedCarrierContext=CarrierContext&{revision:number};

const fail=():never=>{throw Error('STORE_CARRIER_CONTEXT_INVALID');};
function object(value:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return fail();
 const result=value as Record<string,unknown>,actual=Object.keys(result);
 if(actual.length!==keys.length||actual.some(key=>!keys.includes(key)))return fail();
 return result;
}
function text(value:unknown):string{
 if(typeof value!=='string'||!value.length||value.length>160||value.trim()!==value||/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value))return fail();
 return value;
}
function integer(value:unknown,min:number,max:number):number{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)return fail();return value;
}
export function parseCarrierContext(value:unknown):CarrierContext{
 const input=object(value,['locationId','origin','profiles','packingMode']);
 if(input.packingMode!=='per-product'||!uuidPattern.test(text(input.locationId))||!Array.isArray(input.profiles)||!input.profiles.length||input.profiles.length>100)return fail();
 const o=object(input.origin,['countryCode','postalCode','state','city','district']);
 const origin={countryCode:text(o.countryCode),postalCode:text(o.postalCode),state:text(o.state),city:text(o.city),district:text(o.district)};
 if(!/^[A-Z]{2}$/.test(origin.countryCode))return fail();
 const ids=new Set<string>();
 const profiles=input.profiles.map(value=>{
  const p=object(value,['productId','maxPieces','unitWeightGrams','packagingWeightGrams','lengthMm','widthMm','heightMm']),productId=text(p.productId);
  if(!uuidPattern.test(productId)||ids.has(productId.toLowerCase()))return fail();ids.add(productId.toLowerCase());
  return {productId,maxPieces:integer(p.maxPieces,1,99),unitWeightGrams:integer(p.unitWeightGrams,1,1000000),packagingWeightGrams:integer(p.packagingWeightGrams,0,1000000),lengthMm:integer(p.lengthMm,1,1000000),widthMm:integer(p.widthMm,1,1000000),heightMm:integer(p.heightMm,1,1000000)};
 });
 return {locationId:input.locationId as string,origin,profiles,packingMode:'per-product'};
}
export function parseSavedCarrierContext(value:unknown):SavedCarrierContext|null{
 if(value===null)return null;
 const row=object(value,['locationId','origin','profiles','packingMode','revision']);
 // The last successful save can reach the largest int4 revision. It must
 // remain readable even though the API refuses another increment.
 const revision=integer(row.revision,1,2147483647);
 return {...parseCarrierContext({locationId:row.locationId,origin:row.origin,profiles:row.profiles,packingMode:row.packingMode}),revision};
}
