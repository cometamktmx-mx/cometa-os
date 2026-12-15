import "server-only";
import { verifiedSkydropxQuotation, type VerifiedShippingOption } from "../../../packages/own-storefront/skydropx-rates";

// Quote-only adapter. It neither buys labels nor supplies fallback rates.
// Callers must obtain origin and packages from approved server-side settings.
export type QuoteAddress = {
  country_code:string; postal_code:string; area_level1:string; area_level2:string; area_level3:string;
};
export type QuoteParcel = { weightKg:number; lengthCm:number; widthCm:number; heightCm:number };
export type QuoteInput = { brandSlug:string; currency:string; origin:QuoteAddress; destination:QuoteAddress; parcels:QuoteParcel[] };
type QuoteConfig = { clientId:string; clientSecret:string; baseUrl:string };
type Fetcher = typeof fetch;

const unavailable=():never=>{throw Error("STORE_CARRIER_QUOTE_UNAVAILABLE");};
const isSlug=(value:string)=>value.length<=80&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const isText=(value:unknown):value is string=>typeof value==="string"&&value.length>0&&value.length<=160&&value.trim()===value&&!/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value);
function address(value:QuoteAddress):QuoteAddress {
  if (!value || typeof value!=="object" || Array.isArray(value)) return unavailable();
  const {country_code,postal_code,area_level1,area_level2,area_level3}=value;
  if (!isText(country_code)||!/^[A-Z]{2}$/.test(country_code)||![postal_code,area_level1,area_level2,area_level3].every(isText)) return unavailable();
  return {country_code,postal_code,area_level1,area_level2,area_level3};
}
function configuration(brandSlug:string,env:Record<string,string|undefined>):QuoteConfig {
  const id=env.STOREFRONT_SKYDROPX_CLIENT_ID,secret=env.STOREFRONT_SKYDROPX_CLIENT_SECRET;
  const environment=env.STOREFRONT_SKYDROPX_ENV;
  if (!isSlug(brandSlug)||env.STOREFRONT_SKYDROPX_BRAND_SLUG!==brandSlug||env.STOREFRONT_SKYDROPX_QUOTE_ENABLED!=="true"||!isText(id)||!isText(secret)||
    (environment!=="sandbox"&&environment!=="production")) return unavailable();
  if (env.VERCEL_ENV!=="production" && (environment!=="sandbox"||env.STOREFRONT_SKYDROPX_SANDBOX_ENABLED!=="true")) return unavailable();
  if (env.VERCEL_ENV==="production"&&environment!=="production") return unavailable();
  return {clientId:id,clientSecret:secret,baseUrl:environment==="production"?"https://api-pro.skydropx.com":"https://sb-pro.skydropx.com"};
}
function object(value:unknown):Record<string,unknown> {
  if (!value||typeof value!=="object"||Array.isArray(value)) return unavailable();
  return value as Record<string,unknown>;
}
async function json(response:Response):Promise<Record<string,unknown>> {
  if (!response.ok) return unavailable();
  try { return object(await response.json()); } catch { return unavailable(); }
}

export async function requestSkydropxQuotes(
  input:QuoteInput,
  env:Record<string,string|undefined>=process.env,
  transport:Fetcher=fetch,
  delay:(milliseconds:number)=>Promise<void>=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds)),
):Promise<{quotationId:string;options:VerifiedShippingOption[]}> {
  const config=configuration(input.brandSlug,env);
  if (!/^(?:MXN|USD|EUR)$/.test(input.currency)||!Array.isArray(input.parcels)||!input.parcels.length||input.parcels.length>100) return unavailable();
  const origin=address(input.origin),destination=address(input.destination);
  const parcels=input.parcels.map(parcel=>{
    if (!parcel||![parcel.weightKg,parcel.lengthCm,parcel.widthCm,parcel.heightCm].every(value=>typeof value==="number"&&Number.isFinite(value)&&value>0)) return unavailable();
    return {weight:parcel.weightKg,length:parcel.lengthCm,width:parcel.widthCm,height:parcel.heightCm};
  });
  const auth=await json(await transport(config.baseUrl+"/api/v1/oauth/token",{
    method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},cache:"no-store",signal:AbortSignal.timeout(15000),
    body:new URLSearchParams({grant_type:"client_credentials",client_id:config.clientId,client_secret:config.clientSecret}),
  }));
  if (!isText(auth.access_token)) return unavailable();
  const headers={authorization:"Bearer "+auth.access_token,"content-type":"application/json"};
  let response=await json(await transport(config.baseUrl+"/api/v1/quotations",{
    method:"POST",headers,cache:"no-store",signal:AbortSignal.timeout(15000),
    body:JSON.stringify({quotation:{address_from:origin,address_to:destination,parcels}}),
  }));
  const id=response.id;
  if (!isText(id)||!/^[A-Za-z0-9_-]+$/.test(id)) return unavailable();
  for(let attempt=0;attempt<10&&response.is_completed!==true;attempt++){
    await delay(1500);
    response=await json(await transport(config.baseUrl+"/api/v1/quotations/"+encodeURIComponent(id),{
      headers:{authorization:"Bearer "+auth.access_token},cache:"no-store",signal:AbortSignal.timeout(15000),
    }));
    if(response.id!==id) return unavailable();
  }
  const verified=verifiedSkydropxQuotation(response,input.currency,id);
  if(!verified) return unavailable();
  return verified;
}
