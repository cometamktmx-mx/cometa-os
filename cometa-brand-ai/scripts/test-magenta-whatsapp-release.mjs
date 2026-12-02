// Exercise the real storefront handlers with isolated simulated dependencies; no network, reservations, or orders.
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const id='11111111-1111-4111-8111-111111111111',token='a'.repeat(64);let cookieReads=0,dbCalls=[],quoteCalls=0,requestToken=token;
const order={id,status:'PENDING',currency:'MXN',total_cents:10000,payment_method:'WHATSAPP',request:{lines:[],contact:{}},expires_at:new Date(Date.now()+60000).toISOString()};
let settings={payments:{whatsapp:false},whatsapp:'15555550101'};
const db={rpc:async name=>{dbCalls.push(name);return {data:name==='store_public_settings_m7'?settings:order,error:null};},from:()=>{throw Error('unexpected DB read');}};
const load=(file,dependencies)=>{const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:m,exports:m.exports,Request,Response,URL,Date,Buffer,process:{env:{STOREFRONT_BRAND_SLUG:'fixture',STOREFRONT_SUPABASE_URL:'https://fixture.invalid',STOREFRONT_SUPABASE_SERVICE_ROLE_KEY:'fixture'}},require:n=>{assert.ok(n in dependencies,n);return dependencies[n];}});return m.exports;};
const server=load('apps/magenta-storefront/lib/checkout-server.ts',{'server-only':{},'@supabase/supabase-js':{createClient:()=>db},stripe:class {},'node:crypto':{createHash},'./payment-availability':{},'../../../packages/own-storefront/stripe-runtime':{}});
const deps={
 'next/headers':{cookies:async()=>{cookieReads++;return {get:()=>({value:requestToken}),set:()=>{}};}},
 'node:crypto':{randomBytes:()=>Buffer.from(token,'hex')},'node:util':{isDeepStrictEqual:()=>true},
 '../../../../../packages/own-storefront/checkout-contract':{checkoutContact:v=>v,checkoutLines:v=>v,purchaseEvent:()=>null},
 '../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},
 '../../../lib/checkout-server':{checkoutOrigin:()=> 'https://store.example',checkoutStore:()=>({slug:'fixture',db}),ownedOrder:async owner=>owner===token?order:null,ownerHash:value=>value,continueOrder:server.continueOrder,operationQuote:async()=>{quoteCalls++;return {ready:false};},safeOrder:o=>o,shippingRequestHash:()=> 'hash'}
};
const route=load('apps/magenta-storefront/app/api/checkout/route.ts',deps),post=body=>route.POST(new Request('https://store.example/api/checkout',{method:'POST',headers:{origin:'https://store.example'},body:JSON.stringify(body)}));
for(const action of ['quote','pay']){const response=await post({action,method:'WHATSAPP',lines:[],attempt:id});assert.equal(response.status,409);assert.match((await response.json()).error,/no está disponible/);}assert.equal(cookieReads,0);assert.equal(dbCalls.length,0);assert.equal(quoteCalls,0);
for(const method of [['WHATSAPP'],{value:'WHATSAPP'},['STRIPE']])assert.equal((await post({action:'quote',method})).status,400);for(const delivery of [['PICKUP'],{value:'PICKUP'}])assert.equal((await post({action:'quote',delivery})).status,400);assert.equal(cookieReads,0);assert.equal(dbCalls.length,0);assert.equal(quoteCalls,0);
const resumed=await post({action:'resume',order:id});assert.equal(resumed.status,200);const resumedData=await resumed.json();assert.equal(resumedData.order.id,id);assert.equal(new URL(resumedData.url).hostname,'wa.me');
settings={payments:{whatsapp:false},whatsapp:''};const missing=await post({action:'resume',order:id});assert.equal(missing.status,200);const missingData=await missing.json();assert.equal(missingData.order.id,id);assert.equal(missingData.url,null);assert.match(missingData.notice,/No hay un contacto/);
requestToken='b'.repeat(64);assert.equal((await post({action:'resume',order:id})).status,404);requestToken=token;
order.expires_at=new Date(Date.now()-1000).toISOString();const expired=await server.continueOrder(order);assert.equal(expired.url,null);order.expires_at=new Date(Date.now()+60000).toISOString();
const cancelled=await post({action:'cancel',order:id});assert.equal(cancelled.status,200);assert.ok(dbCalls.includes('store_order_resolve_m6'));
const storeDeps={'../../../lib/public-store':{publicStore:()=>({slug:'fixture',client:{rpc:async name=>name==='store_brand_context_m6'?{data:{brandId:'brand'}}:{data:{payments:{stripe:true,whatsapp:true}}}}})},'../../../lib/payment-availability':{paymentAvailability:async()=>({ready:false})}};
const publicSettings=await load('apps/magenta-storefront/app/api/store-settings/route.ts',storeDeps).GET();assert.equal((await publicSettings.json()).settings.payments.whatsapp,false);
console.log('PASS WhatsApp release gate: new purchases blocked, real recovery handles disabled method and missing number, foreign owner rejected, cancellation available.');
