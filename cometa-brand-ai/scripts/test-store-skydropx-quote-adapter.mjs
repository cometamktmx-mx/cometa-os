// Synthetic transport only: no credentials, provider calls, or purchase.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(file,deps={}) {
 const loaded={exports:{}},source=fs.readFileSync(file,"utf8");
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {module:loaded,exports:loaded.exports,process:{env:{}},URLSearchParams,AbortSignal,setTimeout,require:name=>{assert.ok(name in deps,name);return deps[name];}});
 return loaded.exports;
}
const rates=load("packages/own-storefront/skydropx-rates.ts");
const adapter=load("apps/magenta-storefront/lib/skydropx-quote.ts",{"server-only":{},"../../../packages/own-storefront/skydropx-rates":rates});
const env={VERCEL_ENV:"preview",STOREFRONT_SKYDROPX_ENV:"sandbox",STOREFRONT_SKYDROPX_SANDBOX_ENABLED:"true",STOREFRONT_SKYDROPX_QUOTE_ENABLED:"true",
 STOREFRONT_SKYDROPX_BRAND_SLUG:"fixture-brand",STOREFRONT_SKYDROPX_CLIENT_ID:"synthetic-client",STOREFRONT_SKYDROPX_CLIENT_SECRET:"synthetic-secret"};
const addr={country_code:"MX",postal_code:"00000",area_level1:"Estado",area_level2:"Ciudad",area_level3:"Colonia"};
const input={brandSlug:"fixture-brand",currency:"MXN",origin:addr,destination:addr,parcels:[{weightKg:1,lengthCm:20,widthCm:15,heightCm:10}]};
const rate={id:"rate_1",success:true,provider_service_code:"S",provider_service_name:"Servicio",provider_display_name:"Proveedor",currency_code:"MXN",total:"125.50",days:3,requires_origin_verification:false};
let calls=[];
const transport=async(url,init)=>{
 calls.push({url,init});
 if(url.endsWith("/oauth/token"))return Response.json({access_token:"synthetic-token"});
 if(url.endsWith("/quotations"))return Response.json({id:"quote_1",is_completed:false});
 if(url.endsWith("/quotations/quote_1"))return Response.json({id:"quote_1",is_completed:true,rates:[rate]});
 throw Error("Unexpected endpoint");
};
const result=await adapter.requestSkydropxQuotes(input,env,transport,async()=>{});
assert.equal(result.quotationId,"quote_1");assert.equal(result.options[0].costCents,12550);
assert.equal(calls.length,3);assert.ok(calls.every(call=>call.url.startsWith("https://sb-pro.skydropx.com/")));
assert.deepEqual(JSON.parse(calls[1].init.body).quotation.parcels,[{weight:1,length:20,width:15,height:10}]);
assert.equal(calls.some(call=>call.url.includes("shipments")),false);
for(const broken of [
 {...env,STOREFRONT_SKYDROPX_BRAND_SLUG:"other"},
 {...env,STOREFRONT_SKYDROPX_ENV:"production"},
 {...env,STOREFRONT_SKYDROPX_SANDBOX_ENABLED:"false"},
 {...env,STOREFRONT_SKYDROPX_QUOTE_ENABLED:undefined},
 {...env,STOREFRONT_SKYDROPX_CLIENT_SECRET:undefined},
]) {calls=[];await assert.rejects(()=>adapter.requestSkydropxQuotes(input,broken,transport,async()=>{}),/STORE_CARRIER_QUOTE_UNAVAILABLE/);assert.equal(calls.length,0);}
calls=[];await assert.rejects(()=>adapter.requestSkydropxQuotes({...input,origin:{...addr,area_level3:""}},env,transport,async()=>{}),/STORE_CARRIER_QUOTE_UNAVAILABLE/);assert.equal(calls.length,0);
calls=[];await assert.rejects(()=>adapter.requestSkydropxQuotes({...input,parcels:[{...input.parcels[0],weightKg:0}]},env,transport,async()=>{}),/STORE_CARRIER_QUOTE_UNAVAILABLE/);assert.equal(calls.length,0);
let count=0;const wrongId=async()=>{count++;return count===1?Response.json({access_token:"synthetic-token"}):count===2?Response.json({id:"quote_1",is_completed:false}):Response.json({id:"different",is_completed:true,rates:[rate]});};
await assert.rejects(()=>adapter.requestSkydropxQuotes(input,env,wrongId,async()=>{}),/STORE_CARRIER_QUOTE_UNAVAILABLE/);
let timeoutCount=0;const pending=async()=>{timeoutCount++;return timeoutCount===1?Response.json({access_token:"synthetic-token"}):Response.json({id:"quote_1",is_completed:false});};
await assert.rejects(()=>adapter.requestSkydropxQuotes(input,env,pending,async()=>{}),/STORE_CARRIER_QUOTE_UNAVAILABLE/);assert.equal(timeoutCount,12);
console.log("PASS quote-only Skydropx adapter: fixture sandbox, exact brand, address/package, pending/identity failure; no provider or label purchase.");
