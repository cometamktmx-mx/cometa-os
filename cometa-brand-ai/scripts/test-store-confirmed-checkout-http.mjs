import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file,deps){
 const module={exports:{}};
 const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(js,{module,exports:module.exports,Request,Response,URL,Date,Error,console,require:name=>{assert.ok(name in deps,`Unexpected dependency ${name}`);return deps[name];}},{filename:file});
 return module.exports;
}
const id='00000000-0000-4000-8000-000000000001',attempt='00000000-0000-4000-8000-000000000002',quote='00000000-0000-4000-8000-000000000003';
const lines=[{productId:id,variantId:id,quantity:50}],contact={name:'Test',email:'test@example.invalid',phone:'1234567890',line1:'Calle',line2:'',city:'Ciudad',state:'Estado',postalCode:'12345',country:'MX',district:'Colonia'};
const hash='a'.repeat(64),fingerprint='b'.repeat(64);let calls=[],errorAt='',blocked=false,confirmed=true,replay=null,paymentReady=true;
const db={rpc:async(name,args)=>{calls.push({name,args});if(name===errorAt)return {error:{code:'synthetic'}};
 if(name==='store_request_hash_v1')return {data:hash};
 if(name==='store_shipping_quote_register_v1')return {data:[{id:quote}]};
 if(name==='store_cart_pos_v1')return {data:{items:[],subtotalCents:100}};
 if(name==='store_quote_confirm_v1')return {data:{brandId:id,quoteId:quote,fingerprint,ready:true,blockers:[]}};
 if(name==='store_order_create_confirmed_v1')return {data:{id}};
 if(name==='store_orders_expire_m6')return {data:null};
 throw Error('Unexpected RPC '+name);
},from:name=>{assert.equal(name,'brands');return {select:()=>({eq:()=>({maybeSingle:async()=>({data:{id},error:null})})})};}};
const jar={get:()=>({value:'c'.repeat(64)}),set:()=>{}};
const server={checkoutOrigin:()=> 'https://store.example.test',checkoutStore:()=>({slug:'magenta-preview',db}),ownerHash:()=> 'd'.repeat(64),ownedOrder:async(_owner,_id,requestAttempt)=>requestAttempt?replay:null,continueOrder:async order=>({order,url:'https://checkout.stripe.com/synthetic'}),safeOrder:o=>o,operationQuote:async()=>{throw Error('Unexpected legacy quote');},shippingRequestHash:()=>{throw Error('Unexpected legacy hash');}};
const deps={'next/headers':{cookies:async()=>jar},'node:crypto':{randomBytes:()=>{throw Error('Unexpected random');}},'node:util':{isDeepStrictEqual:()=>true},
 '../../../../../packages/own-storefront/checkout-contract':{checkoutLines:v=>v,checkoutContact:v=>v,purchaseEvent:()=>null},
 '../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},'../../../../../packages/own-storefront/stripe-runtime':{storePurchasesBlocked:()=>blocked},
 '../../../lib/carrier-quote-guard':{carrierIntegrationEnabled:()=>true,carrierQuoteRequired:()=>true},'../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>confirmed},'../../../lib/payment-availability':{paymentAvailability:async()=>({ready:paymentReady,message:'Cuenta o webhook no disponible.'})},'../../../../../packages/own-storefront/refund-summary':{summarizeRefunds:()=>({state:'unknown'}),unknownRefundSummary:()=>({state:'unknown'})},'../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false},'../../../lib/checkout-server':server};
const checkout=load('apps/magenta-storefront/app/api/checkout/route.ts',deps);
const call=(action,extra={})=>checkout.POST(new Request('https://store.example.test/api/checkout',{method:'POST',headers:{origin:'https://store.example.test'},body:JSON.stringify({action,lines,contact,delivery:'SHIPPING',method:'STRIPE',attempt,...extra})}));
let response=await call('quote',{delivery:'PICKUP'});assert.equal(response.status,200);assert.equal((await response.json()).fingerprint,fingerprint);
assert.deepEqual(calls.map(c=>c.name),['store_orders_expire_m6','store_request_hash_v1','store_shipping_quote_register_v1','store_quote_confirm_v1']);
assert.equal(calls[1].args.p_delivery,'PICKUP');assert.equal(calls[1].args.p_method,'STRIPE');assert.equal(calls[2].args.p_hash,hash);assert.equal(calls[3].args.p_hash,hash);
calls=[];response=await call('quote',{quoteId:quote});assert.equal(response.status,200);assert.equal(calls.at(-1).args.p_quote,quote);assert.equal(calls.at(-1).args.p_hash,hash);
calls=[];errorAt='store_quote_confirm_v1';response=await call('quote',{quoteId:quote});assert.equal(response.status,409);assert.equal((await response.json()).code,'STORE_QUOTE_CHANGED');errorAt='';
calls=[];response=await call('pay',{quoteId:quote,fingerprint});assert.equal(response.status,200);assert.equal(calls.at(-1).name,'store_order_create_confirmed_v1');assert.equal(calls.at(-1).args.p_hash,hash);assert.equal(calls.at(-1).args.p_expected_fingerprint,fingerprint);
paymentReady=false;calls=[];response=await call('quote',{quoteId:quote});assert.equal(response.status,200);assert.equal((await response.json()).ready,false);
calls=[];response=await call('pay',{quoteId:quote,fingerprint});assert.equal(response.status,409);assert.equal((await response.json()).code,'STORE_PAYMENT_UNAVAILABLE');assert.ok(!calls.some(c=>c.name==='store_order_create_confirmed_v1'));paymentReady=true;
calls=[];errorAt='store_order_create_confirmed_v1';response=await call('pay',{quoteId:quote,fingerprint});assert.equal(response.status,409);assert.equal((await response.json()).code,'STORE_QUOTE_CHANGED');errorAt='';
calls=[];blocked=true;response=await call('pay',{quoteId:quote,fingerprint});assert.equal(response.status,409);assert.ok(!calls.some(c=>c.name==='store_order_create_confirmed_v1'));
replay={id,request:{lines,contact},delivery_method:'SHIPPING',payment_method:'STRIPE'};response=await call('pay',{quoteId:quote,fingerprint});assert.equal(response.status,200);blocked=false;replay=null;
calls=[];response=await call('quote',{contact:undefined});assert.equal(response.status,200);assert.equal((await response.json()).ready,false);assert.equal(calls.at(-1).name,'store_cart_pos_v1');
response=await checkout.POST(new Request('https://store.example.test/api/checkout',{method:'POST',headers:{origin:'https://other.example.test'},body:'{}'}));assert.equal(response.status,403);
console.log('PASS confirmed checkout HTTP: DB canonical hash, pickup/shipping, stale quote, purchase hold, replay and origin. Mocked DB; no real payment or provider.');
