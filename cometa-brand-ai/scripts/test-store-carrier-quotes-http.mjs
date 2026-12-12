import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(file,deps){const module={exports:{}};const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(js,{module,exports:module.exports,Request,Response,URL,Date,Error,console,require:name=>{assert.ok(name in deps,`Unexpected dependency ${name}`);return deps[name];}},{filename:file});return module.exports;}
const id='00000000-0000-4000-8000-000000000001',quote='00000000-0000-4000-8000-000000000002',hash='a'.repeat(64);
const lines=[{productId:id,variantId:id,quantity:1}],contact={district:'Colonia'},calls=[];let enabled=true,authenticated=true,confirmed=true,providerOptions=[],failure='';
const db={rpc:async(name,args)=>{calls.push({name,args});if(name===failure)return {error:{code:'synthetic'}};if(name==='store_request_hash_v1')return {data:hash};if(name==='store_carrier_quote_claim_v1')return {data:null};if(name==='store_carrier_context_get_v1')return {data:{currency:'MXN',contextFingerprint:'f'.repeat(64),context:{}}};if(name==='store_shipping_quote_register_v1')return {data:[{id:quote,amountCents:1234}]};throw Error('Unexpected RPC '+name);}};
const route=load('apps/magenta-storefront/app/api/checkout/shipping-quotes/route.ts',{
 'next/headers':{cookies:async()=>({get:()=>authenticated?{value:'b'.repeat(64)}:undefined})},
 '../../../../../../packages/own-storefront/checkout-contract':{checkoutLines:v=>v,checkoutContact:v=>v},
 '../../../../lib/carrier-quote-guard':{carrierIntegrationEnabled:()=>enabled},
 '../../../../lib/carrier-packages':{carrierPackages:()=>({origin:{},parcels:[{}]})},
 '../../../../lib/skydropx-quote':{requestSkydropxQuotes:async()=>({quotationId:'quotation',options:providerOptions})},
 '../../../../lib/checkout-server':{checkoutOrigin:()=> 'https://store.example.test',checkoutStore:()=>({slug:'magenta-preview',db}),ownerHash:()=> 'c'.repeat(64)},
 '../../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>confirmed}
});
const call=(body={lines,contact},origin='https://store.example.test')=>route.POST(new Request('https://store.example.test/api/checkout/shipping-quotes',{method:'POST',headers:{origin},body:JSON.stringify(body)}));
let response=await call(undefined,'https://other.example.test');assert.equal(response.status,403);assert.equal(calls.length,0);
authenticated=false;response=await call();assert.equal(response.status,403);authenticated=true;
enabled=false;response=await call();assert.equal(response.status,503);enabled=true;
confirmed=false;response=await call();assert.equal(response.status,503);confirmed=true;
response=await call({lines,contact:{}});assert.equal(response.status,400);
const option={rateId:'r1',carrier:'Carrier',serviceCode:'standard',serviceName:'Standard',etaDays:3,costCents:1234,originVerificationRequired:false,providerExpiresAt:new Date(Date.now()+60000).toISOString()};
providerOptions=[{...option,providerExpiresAt:null},{...option,providerExpiresAt:new Date(Date.now()-1000).toISOString()},{...option,originVerificationRequired:true}];calls.length=0;response=await call();assert.equal(response.status,503);assert.ok(!calls.some(c=>c.name==='store_shipping_quote_register_v1'));
providerOptions=[option];calls.length=0;response=await call();assert.equal(response.status,200);assert.equal((await response.json()).options[0].id,quote);assert.deepEqual(calls.map(c=>c.name),['store_request_hash_v1','store_carrier_quote_claim_v1','store_carrier_context_get_v1','store_shipping_quote_register_v1']);assert.equal(calls[0].args.p_delivery,'SHIPPING');assert.equal(calls[0].args.p_method,'STRIPE');assert.equal(calls.at(-1).args.p_hash,hash);assert.equal(calls.at(-1).args.p_options[0].amountCents,1234);
failure='store_carrier_quote_claim_v1';calls.length=0;response=await call();assert.equal(response.status,503);assert.ok(!calls.some(c=>c.name==='store_carrier_context_get_v1'));
console.log('PASS carrier quotes HTTP: origin, owner, opt-in, rate limit, expiry, verified origin and DB canonical hash. Mocked provider and DB.');
