import { cookies } from "next/headers";
import { checkoutContact, checkoutLines } from "../../../../../../packages/own-storefront/checkout-contract";
import { carrierIntegrationEnabled } from "../../../../lib/carrier-quote-guard";
import { carrierPackages } from "../../../../lib/carrier-packages";
import { quoteSnapshotConfiguration, sealQuoteSnapshot } from "../../../../lib/carrier-quote-snapshot";
import { requestSkydropxQuotes } from "../../../../lib/skydropx-quote";
import { checkoutOrigin, checkoutStore, ownerHash } from "../../../../lib/checkout-server";
import { confirmedCheckoutEnabled } from "../../../../lib/confirmed-checkout";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const unavailable=()=>reply({code:"STORE_CARRIER_QUOTE_UNAVAILABLE",error:"No fue posible consultar el envío. Intenta de nuevo o elige recolección."},503);
export async function POST(request:Request){
 try{
  if(!carrierIntegrationEnabled())return unavailable();
  if(request.headers.get("origin")!==checkoutOrigin())return reply({error:"Origen no autorizado."},403);
  if(!await confirmedCheckoutEnabled())return unavailable();
  const token=(await cookies()).get("store_checkout_owner")?.value;
  if(!token||!/^[0-9a-f]{64}$/.test(token))return reply({error:"Inicia de nuevo la revisión de tu bolsa."},403);
  const text=await request.text();if(text.length>40000)return reply({error:"Solicitud inválida."},400);
  const input:unknown=JSON.parse(text);if(!input||typeof input!=="object"||Array.isArray(input))return reply({error:"Solicitud inválida."},400);
  const body=input as Record<string,unknown>;
  if(Object.keys(body).some(k=>!["lines","contact"].includes(k)))return reply({error:"Solicitud inválida."},400);
  const lines=checkoutLines(body.lines),contact=checkoutContact(body.contact);
  if(!contact.district)return reply({error:"Completa tu colonia para consultar el envío."},400);
  const {slug,db}=checkoutStore();
  // Magenta's opening requires an immutable, encrypted package snapshot for
  // every quoted option. Missing configuration or RPC fails closed: it must
  // never silently create a quote that an automatic worker cannot verify.
  const snapshotConfig=['magenta-preview','magenta-fitwear'].includes(slug)?quoteSnapshotConfiguration(process.env):null;
  const owner=ownerHash(token);
  const requestHash=await db.rpc("store_request_hash_v1",{p_lines:lines,p_contact:contact,p_delivery:"SHIPPING",p_method:"STRIPE"});
  if(requestHash.error||typeof requestHash.data!=="string"||!/^[0-9a-f]{64}$/.test(requestHash.data))return unavailable();
  const hash=requestHash.data;
  const claim=await db.rpc("store_carrier_quote_claim_v1",{p_brand:slug,p_owner:owner,p_hash:hash});
  if(claim.error)return unavailable();
  const current=await db.rpc("store_carrier_context_get_v1",{p_brand:slug});
  if(current.error||!current.data||typeof current.data.contextFingerprint!=="string"||typeof current.data.currency!=="string")return unavailable();
  const packed=carrierPackages(current.data.context,lines);
  const destination={country_code:contact.country,postal_code:contact.postalCode,area_level1:contact.state,area_level2:contact.city,area_level3:contact.district};
  const quoted=await requestSkydropxQuotes({brandSlug:slug,currency:current.data.currency,origin:packed.origin,
   destination,
   parcels:packed.parcels});
  // Never invent expiry, currency or an origin-verification decision.
  const options=quoted.options.filter(option=>option.originVerificationRequired===false&&option.providerExpiresAt!==null&&Date.parse(option.providerExpiresAt)>Date.now())
   .map(option=>({providerQuoteId:quoted.quotationId,providerRateId:option.rateId,carrier:option.carrier,
    serviceCode:option.serviceCode,serviceName:option.serviceName,etaDays:option.etaDays,amountCents:option.costCents,
    originVerificationRequired:false,providerExpiresAt:option.providerExpiresAt}));
  if(!options.length)return unavailable();
  const persistedOptions=snapshotConfig?options.map(option=>{
   if(!option.providerExpiresAt)throw Error('STORE_CARRIER_QUOTE_UNAVAILABLE');
   const snapshot=sealQuoteSnapshot({brandSlug:slug,ownerHash:owner,requestHash:hash,contextFingerprint:current.data.contextFingerprint,
    carrierAccountKey:snapshotConfig.carrierAccountKey,carrierEnvironment:snapshotConfig.carrierEnvironment,currency:current.data.currency,
    providerQuoteId:option.providerQuoteId,providerRateId:option.providerRateId,providerCostCents:option.amountCents,providerExpiresAt:option.providerExpiresAt},
    {origin:packed.origin,destination,parcels:packed.parcels},snapshotConfig.keys,snapshotConfig.keyId);
   return {option,snapshot};
  }):options;
  const registered=await db.rpc(snapshotConfig?"store_magenta_shipping_quote_register_v2":"store_shipping_quote_register_v1",{p_brand:slug,p_owner:owner,p_hash:hash,
   p_delivery:"SHIPPING",p_context_fingerprint:current.data.contextFingerprint,p_options:persistedOptions});
  if(registered.error||!Array.isArray(registered.data))return unavailable();
  return reply({options:registered.data});
 }catch{return unavailable();}
}
