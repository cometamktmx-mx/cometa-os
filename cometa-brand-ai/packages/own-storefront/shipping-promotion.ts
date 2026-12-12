// Pure calculation only. A caller must supply a verified provider quote and
// authoritative cart; this module neither fetches nor enables a promotion.
export type ShippingPromotionLimits = {
 maxPackages:number|null;
 maxWeightGrams:number|null;
 maxLengthMm:number|null;
 maxWidthMm:number|null;
 maxHeightMm:number|null;
};
export type ShippingPromotionRule = {
 version:string;
 enabled:boolean;
 currency:string;
 minimumSubtotalCents:number;
 maximumSubtotalCents:number;
 eligibleServiceCodes:string[]|null;
 packageLimits:ShippingPromotionLimits|null;
};
export type ShippingPromotionQuote = {
 currency:string;
 merchandiseBeforeDiscountCents:number;
 discountCents:number;
 providerTotalCents:number;
 serviceCode:string;
 packages:{weightGrams:number;lengthMm:number;widthMm:number;heightMm:number}[];
};
export type ShippingPromotionResult = {
 ruleVersion:string;
 subtotalAfterDiscountCents:number;
 providerTotalCents:number;
 buyerShippingCents:number;
 merchantShippingSubsidyCents:number;
 eligible:boolean;
};

const invalid=():never=>{throw Error('STORE_SHIPPING_PROMOTION_INVALID');};
function record(value:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return invalid();
 const actual=Object.keys(value);
 if(actual.length!==keys.length||actual.some(key=>!keys.includes(key)))return invalid();
 return value as Record<string,unknown>;
}
function nonnegative(value:unknown):number{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)return invalid();
 return value;
}
function positive(value:unknown):number{
 const n=nonnegative(value);if(n===0)return invalid();return n;
}
function text(value:unknown):string{
 if(typeof value!=='string'||!value.length||value.length>100||value!==value.trim()||/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value))return invalid();
 return value;
}
function currency(value:unknown):string{
 const code=text(value);if(!/^(?:MXN|USD|EUR)$/.test(code))return invalid();return code;
}
function limit(value:unknown):number|null{return value===null?null:positive(value);}

export function evaluateShippingPromotion(ruleValue:unknown,quoteValue:unknown):ShippingPromotionResult{
 const r=record(ruleValue,['version','enabled','currency','minimumSubtotalCents','maximumSubtotalCents','eligibleServiceCodes','packageLimits']);
 const q=record(quoteValue,['currency','merchandiseBeforeDiscountCents','discountCents','providerTotalCents','serviceCode','packages']);
 const version=text(r.version),ruleCurrency=currency(r.currency),quoteCurrency=currency(q.currency);
 if(typeof r.enabled!=='boolean'||ruleCurrency!==quoteCurrency)return invalid();
 const minimum=nonnegative(r.minimumSubtotalCents),maximum=nonnegative(r.maximumSubtotalCents);
 if(minimum>maximum)return invalid();
 const before=nonnegative(q.merchandiseBeforeDiscountCents),discount=nonnegative(q.discountCents),cost=positive(q.providerTotalCents),service=text(q.serviceCode);
 if(discount>before)return invalid();
 let allowed:string[]|null=null;
 if(r.eligibleServiceCodes!==null){
  if(!Array.isArray(r.eligibleServiceCodes)||!r.eligibleServiceCodes.length)return invalid();
  allowed=r.eligibleServiceCodes.map(text);
  if(new Set(allowed).size!==allowed.length)return invalid();
 }
 let limits:ShippingPromotionLimits|null=null;
 if(r.packageLimits!==null){
  const l=record(r.packageLimits,['maxPackages','maxWeightGrams','maxLengthMm','maxWidthMm','maxHeightMm']);
  limits={maxPackages:limit(l.maxPackages),maxWeightGrams:limit(l.maxWeightGrams),maxLengthMm:limit(l.maxLengthMm),maxWidthMm:limit(l.maxWidthMm),maxHeightMm:limit(l.maxHeightMm)};
 }
 if(!Array.isArray(q.packages)||!q.packages.length)return invalid();
 const packages=q.packages.map(value=>{
  const p=record(value,['weightGrams','lengthMm','widthMm','heightMm']);
  return {weightGrams:positive(p.weightGrams),lengthMm:positive(p.lengthMm),widthMm:positive(p.widthMm),heightMm:positive(p.heightMm)};
 });
 const subtotal=before-discount;
 let packagesEligible=true;
 if(limits){
  const applied=limits;
  packagesEligible=(applied.maxPackages===null||packages.length<=applied.maxPackages)&&packages.every(p=>
   (applied.maxWeightGrams===null||p.weightGrams<=applied.maxWeightGrams)&&
   (applied.maxLengthMm===null||p.lengthMm<=applied.maxLengthMm)&&
   (applied.maxWidthMm===null||p.widthMm<=applied.maxWidthMm)&&
   (applied.maxHeightMm===null||p.heightMm<=applied.maxHeightMm));
 }
 const eligible=r.enabled&&subtotal>=minimum&&subtotal<=maximum&&(!allowed||allowed.includes(service))&&packagesEligible;
 return {ruleVersion:version,subtotalAfterDiscountCents:subtotal,providerTotalCents:cost,buyerShippingCents:eligible?0:cost,merchantShippingSubsidyCents:eligible?cost:0,eligible};
}
