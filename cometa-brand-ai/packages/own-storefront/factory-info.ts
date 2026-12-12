export type FactoryProductInfo = {available:false} | {available:true; minimumPieces:number; currency:string; variants:Record<string,{regularCents:number;unitCents:number}>};

// RPC output is untrusted at the presentation boundary; invalid data fails closed.
export function factoryProductInfo(value:unknown):FactoryProductInfo {
  if (!value || typeof value !== "object") return {available:false};
  const v=value as Record<string,unknown>;
  if (v.available!==true || !Number.isInteger(v.minimumPieces) || Number(v.minimumPieces)<1 || Number(v.minimumPieces)>99 || typeof v.currency!=="string" || !/^[A-Z]{3}$/.test(v.currency) || !v.variants || typeof v.variants!=="object" || Array.isArray(v.variants)) return {available:false};
  const variants:Record<string,{regularCents:number;unitCents:number}>={};
  for(const [id,entry] of Object.entries(v.variants)) {
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!entry||typeof entry!=="object") return {available:false};
    const e=entry as Record<string,unknown>;
    if(!Number.isSafeInteger(e.regularCents)||!Number.isSafeInteger(e.unitCents)||Number(e.unitCents)<=0||Number(e.unitCents)>Number(e.regularCents)) return {available:false};
    variants[id]={regularCents:Number(e.regularCents),unitCents:Number(e.unitCents)};
  }
  return Object.keys(variants).length ? {available:true,minimumPieces:Number(v.minimumPieces),currency:v.currency,variants} : {available:false};
}
