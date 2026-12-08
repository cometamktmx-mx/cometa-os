import "server-only";
import { uuidPattern } from "../../../packages/own-storefront/product-contract";
import type { BagLine } from "../../../packages/own-storefront/bag";
import type { QuoteAddress, QuoteParcel } from "./skydropx-quote";

const invalid=():never=>{throw Error("STORE_CARRIER_CONTEXT_UNAVAILABLE");};
const integer=(value:unknown,min:number,max:number):number=>{
 if(typeof value!=="number"||!Number.isSafeInteger(value)||value<min||value>max)return invalid();
 return value;
};
const record=(value:unknown):Record<string,unknown>=>{
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid();
 return value as Record<string,unknown>;
};
const text=(value:unknown):string=>{
 if(typeof value!=="string"||value.length<1||value.length>160||value!==value.trim()||
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value))return invalid();
 return value;
};

/** Build only packages whose origin and dimensions were explicitly configured. */
export function carrierPackages(value:unknown,lines:readonly BagLine[]):{origin:QuoteAddress;parcels:QuoteParcel[]}{
 const context=record(value),origin=record(context.origin);
 if(context.packingMode!=="per-product"||!Array.isArray(context.profiles)||!context.profiles.length||context.profiles.length>100||
  !Array.isArray(lines)||!lines.length||lines.length>100)return invalid();
 const country=text(origin.countryCode);
 if(!/^[A-Z]{2}$/.test(country))return invalid();
 const address:QuoteAddress={country_code:country,postal_code:text(origin.postalCode),area_level1:text(origin.state),area_level2:text(origin.city),area_level3:text(origin.district)};
 const profiles=new Map<string,{maxPieces:number;unitWeightGrams:number;packagingWeightGrams:number;lengthMm:number;widthMm:number;heightMm:number}>();
 for(const value of context.profiles){
  const p=record(value),id=text(p.productId);
  if(!uuidPattern.test(id)||profiles.has(id))return invalid();
  profiles.set(id,{maxPieces:integer(p.maxPieces,1,99),unitWeightGrams:integer(p.unitWeightGrams,1,1000000),
   packagingWeightGrams:integer(p.packagingWeightGrams,0,1000000),lengthMm:integer(p.lengthMm,1,1000000),
   widthMm:integer(p.widthMm,1,1000000),heightMm:integer(p.heightMm,1,1000000)});
 }
 const quantities=new Map<string,number>(),variants=new Set<string>();
 for(const line of lines){
  if(!line||!uuidPattern.test(line.productId)||!uuidPattern.test(line.variantId)||variants.has(line.variantId))return invalid();
  variants.add(line.variantId);
  const quantity=integer(line.quantity,1,99),total=(quantities.get(line.productId)??0)+quantity;
  if(!Number.isSafeInteger(total)||!profiles.has(line.productId))return invalid();
  quantities.set(line.productId,total);
 }
 const parcels:QuoteParcel[]=[];
 for(const [id,total] of [...quantities].sort(([a],[b])=>a.localeCompare(b))){
  const p=profiles.get(id);if(!p)return invalid();
  let remaining=total;
  while(remaining>0){
   const pieces=Math.min(p.maxPieces,remaining),weight=p.packagingWeightGrams+p.unitWeightGrams*pieces;
   if(!Number.isSafeInteger(weight)||weight<=0||parcels.length>=100)return invalid();
   parcels.push({weightKg:weight/1000,lengthCm:p.lengthMm/10,widthCm:p.widthMm/10,heightCm:p.heightMm/10});
   remaining-=pieces;
  }
 }
 return {origin:address,parcels};
}
