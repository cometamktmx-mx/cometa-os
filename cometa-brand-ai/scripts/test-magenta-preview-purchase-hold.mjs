// Runs the actual hold helper and checkout handler with synthetic dependencies.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Stripe from 'stripe';

const load=(file,deps={},env={})=>{
 const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,Request,Response,URL,Date,Buffer,process:{env},require:name=>{assert.ok(Object.hasOwn(deps,name),name);return deps[name];}});
 return module.exports;
};
const runtime=load('packages/own-storefront/stripe-runtime.ts');
const preview=(value)=>({VERCEL_ENV:'preview',...(value===undefined?{}:{STOREFRONT_PURCHASE_BLOCKED_BRANDS:value})});
for(const value of [undefined,'','bad slug','other','magenta-preview,','magenta-preview']){
 assert.equal(runtime.storePurchasesBlocked('magenta-preview',preview(value)),true,`preview Magenta hold ${String(value)}`);
}
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview(undefined)),false);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview('other')),false);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview('bad slug')),false);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview('magenta-preview')),true);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview('other,magenta-preview')),true);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview([...Array(31).fill('other'),'magenta-preview'].join(','))),true);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview([...Array(32).fill('other'),'magenta-preview'].join(','))),false);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview('a'.repeat(80)+',magenta-preview')),true);
assert.equal(runtime.storeExplicitPurchaseHold('magenta-preview',preview('a'.repeat(81)+',magenta-preview')),false);
assert.equal(runtime.storePurchasesBlocked('other',preview(undefined)),false);
assert.equal(runtime.storePurchasesBlocked('other',preview('magenta-preview')),false);
assert.equal(runtime.storePurchasesBlocked('other',preview('other')),true);
assert.equal(runtime.storePurchasesBlocked('other',preview('bad slug')),true);
assert.equal(runtime.storePurchasesBlocked('magenta-preview',{VERCEL_ENV:'production'}),false);
assert.equal(runtime.storePurchasesBlocked('magenta-preview',{VERCEL_ENV:'production',STOREFRONT_PURCHASE_BLOCKED_BRANDS:'other'}),false);
assert.equal(runtime.storePurchasesBlocked('magenta-preview',{VERCEL_ENV:'production',STOREFRONT_PURCHASE_BLOCKED_BRANDS:'magenta-preview'}),true);

const id='11111111-1111-4111-8111-111111111111', token='a'.repeat(64);
let env=preview(undefined),slug='magenta-preview',orderPresent=false,quoteCalls=0,continued=0,calls=[];
const order={id,status:'PENDING',payment_method:'STRIPE',delivery_method:'PICKUP',request:{lines:[],contact:{}}};
const db={rpc:async(name)=>{calls.push(name);return {data:order,error:null};}};
const deps={
 'next/headers':{cookies:async()=>({get:()=>({value:token}),set:()=>{}})},
 'node:crypto':{randomBytes:()=>Buffer.from(token,'hex')},
 'node:util':{isDeepStrictEqual:(a,b)=>JSON.stringify(a)===JSON.stringify(b)},
 '../../../../../packages/own-storefront/checkout-contract':{checkoutLines:x=>x,checkoutContact:x=>x,purchaseEvent:()=>null},
 '../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},
 '../../../../../packages/own-storefront/stripe-runtime':{storePurchasesBlocked:s=>runtime.storePurchasesBlocked(s,env)},
 '../../../lib/carrier-quote-guard':{carrierIntegrationEnabled:()=>false,carrierQuoteRequired:()=>false},
 '../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>false},
 '../../../lib/payment-availability':{paymentAvailability:async()=>({ready:true})},
 '../../../../../packages/own-storefront/refund-summary':{},
 '../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false},
 '../../../lib/checkout-server':{checkoutOrigin:()=> 'https://store.example',checkoutStore:()=>({slug,db}),ownerHash:x=>x,ownedOrder:async()=>orderPresent?order:null,continueOrder:async o=>{continued++;return {order:o,url:null};},operationQuote:async()=>{quoteCalls++;return {ready:false,blockers:['fixture']};},safeOrder:o=>o,shippingRequestHash:()=> 'fixture'}
};
const route=load('apps/magenta-storefront/app/api/checkout/route.ts',deps);
const post=body=>route.POST(new Request('https://store.example/api/checkout',{method:'POST',headers:{origin:'https://store.example'},body:JSON.stringify(body)}));
const pay={action:'pay',method:'STRIPE',delivery:'PICKUP',lines:[],contact:{},attempt:id};
for(const value of [undefined,'','bad slug','other','magenta-preview']){
 env=preview(value);calls=[];quoteCalls=0;
 const response=await post(pay);
 assert.equal(response.status,409);assert.match((await response.json()).error,/nuevos pedidos/);
 assert.equal(quoteCalls,0);assert.deepEqual(calls,['store_orders_expire_m6']);
}
// Existing attempts, explicit recovery and cancellation remain available under hold.
env=preview(undefined);orderPresent=true;calls=[];
assert.equal((await post(pay)).status,200);assert.equal(continued,1);
assert.equal((await post({action:'resume',order:id})).status,200);assert.equal(continued,2);
assert.equal((await post({action:'cancel',order:id})).status,200);
assert.ok(calls.includes('store_order_resolve_m6'));assert.ok(!calls.includes('store_order_create_m7'));
// Unheld production and another brand retain their pre-existing path.
orderPresent=false;env=preview(undefined);slug='other';quoteCalls=0;await post(pay);assert.equal(quoteCalls,1);
env={VERCEL_ENV:'production'};slug='magenta-preview';quoteCalls=0;await post(pay);assert.equal(quoteCalls,1);

// A signed payment event for an existing order is processed even while held.
env=preview(undefined);slug='magenta-preview';
const stripe=new Stripe('sk_test_synthetic_no_network'),secret='whsec_synthetic_local_fixture';
stripe.accounts.retrieveCurrent=async()=>({id:'acct_fixture'});
const webhookDb={
 from:table=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='brands'?{id}:table==='store_orders'?{id,stripe_session_id:'cs_test_fixture',stripe_account_ref:'acct_fixture'}:null,error:null})};return q;},
 rpc:async(name,args)=>{assert.equal(name,'store_order_resolve_m6');assert.equal(args.p_order,id);assert.equal(args.p_action,'PAID');calls.push(name);return {data:{id,status:'PAID'},error:null};}
};
const webhook=load('apps/magenta-storefront/lib/payment-webhook.ts',{
 './checkout-server':{checkoutStore:()=>({slug,db:webhookDb}),stripePayments:()=>stripe,storeStripeRuntime:()=>({mode:'test',live:false,webhook:secret})},
 '../../../packages/own-storefront/stripe-runtime':runtime
});
const event={id:'evt_synthetic',type:'checkout.session.completed',livemode:false,data:{object:{id:'cs_test_fixture',livemode:false,payment_status:'paid',client_reference_id:id,metadata:{store_order_id:id,store_brand_id:id},payment_intent:'pi_synthetic',amount_total:100,currency:'mxn'}}};
const payload=JSON.stringify(event),signature=stripe.webhooks.generateTestHeaderString({payload,secret});
const send=signature=>webhook.paymentWebhook(new Request('https://store.example/api/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload}));
calls=[];assert.equal((await send('invalid')).status,400);assert.deepEqual(calls,[]);
assert.equal((await send(signature)).status,200);assert.deepEqual(calls,['store_order_resolve_m6']);
console.log('PASS isolated Magenta Preview hold: absent/malformed/missing brand blocked; recovery, cancellation and signed webhook preserved; other scopes unchanged.');
