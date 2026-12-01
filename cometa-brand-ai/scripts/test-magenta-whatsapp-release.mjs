// Exercise the real storefront handlers with isolated simulated dependencies; no network, reservations, or orders.
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';
const id='11111111-1111-4111-8111-111111111111',token='a'.repeat(64);let cookieReads=0,dbCalls=[],quoteCalls=0;
const order={id,status:'PENDING',payment_method:'WHATSAPP',request:{lines:[],contact:{}},expires_at:new Date(Date.now()+60000).toISOString()};
const db={rpc:async name=>{dbCalls.push(name);return {data:order,error:null};},from:()=>{throw Error('unexpected DB read');}};
const deps={
 'next/headers':{cookies:async()=>{cookieReads++;return {get:()=>({value:token}),set:()=>{}};}},
 'node:crypto':{randomBytes:()=>Buffer.from(token,'hex')},'node:util':{isDeepStrictEqual:()=>true},
 '../../../../../packages/own-storefront/checkout-contract':{checkoutContact:v=>v,checkoutLines:v=>v,purchaseEvent:()=>null},
 '../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},
 '../../../lib/checkout-server':{checkoutOrigin:()=> 'https://store.example',checkoutStore:()=>({slug:'fixture',db}),ownedOrder:async()=>order,ownerHash:()=> 'owner',continueOrder:async()=>({order,url:'https://wa.me/example'}),operationQuote:async()=>{quoteCalls++;return {ready:false};},safeOrder:o=>o,shippingRequestHash:()=> 'hash'}
};
const load=(file,dependencies)=>{const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:m,exports:m.exports,Request,Response,URL,Date,Buffer,require:n=>{assert.ok(n in dependencies,n);return dependencies[n];}});return m.exports;};
const route=load('apps/magenta-storefront/app/api/checkout/route.ts',deps),post=body=>route.POST(new Request('https://store.example/api/checkout',{method:'POST',headers:{origin:'https://store.example'},body:JSON.stringify(body)}));
for(const action of ['quote','pay']){const response=await post({action,method:'WHATSAPP',lines:[],attempt:id});assert.equal(response.status,409);assert.match((await response.json()).error,/no está disponible/);}assert.equal(cookieReads,0);assert.equal(dbCalls.length,0);assert.equal(quoteCalls,0);
for(const method of [['WHATSAPP'],{value:'WHATSAPP'},['STRIPE']])assert.equal((await post({action:'quote',method})).status,400);for(const delivery of [['PICKUP'],{value:'PICKUP'}])assert.equal((await post({action:'quote',delivery})).status,400);assert.equal(cookieReads,0);assert.equal(dbCalls.length,0);assert.equal(quoteCalls,0);
const resumed=await post({action:'resume',order:id});assert.equal(resumed.status,200);assert.equal((await resumed.json()).order.id,id);
const cancelled=await post({action:'cancel',order:id});assert.equal(cancelled.status,200);assert.ok(dbCalls.includes('store_order_resolve_m6'));
const storeDeps={'../../../lib/public-store':{publicStore:()=>({slug:'fixture',client:{rpc:async name=>name==='store_brand_context_m6'?{data:{brandId:'brand'}}:{data:{payments:{stripe:true,whatsapp:true}}}}})},'../../../lib/payment-availability':{paymentAvailability:async()=>({ready:false})}};
const settings=await load('apps/magenta-storefront/app/api/store-settings/route.ts',storeDeps).GET();assert.equal((await settings.json()).settings.payments.whatsapp,false);
console.log('PASS WhatsApp release gate: legacy true hidden, quote/pay blocked before cookies or DB, previous pending order can resume/cancel.');
