// Real Stripe SDK signature validation, synthetic provider/DB only. No network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Stripe from 'stripe';

const secret='whsec_synthetic_fixture';
const stripe=new Stripe('sk_test_synthetic');
const brand='10000000-0000-4000-8000-000000000001';
const orderId='30000000-0000-4000-8000-000000000001';
const refund={id:'re_fixture',object:'refund',payment_intent:'pi_fixture',charge:'ch_fixture',amount:2000,currency:'mxn',status:'pending'};
const session={id:'cs_fixture',livemode:false,payment_intent:'pi_fixture',amount_total:15000,currency:'mxn',client_reference_id:orderId,metadata:{store_brand_id:brand,store_order_id:orderId}};
let latest={...refund},sessions=[{...session}],hasMore=false;
let order={id:orderId,status:'PAID',currency:'MXN',total_cents:15000,stripe_session_id:'cs_fixture',stripe_account_ref:'acct_fixture',payment_intent_id:'pi_fixture',finance_refunds_v1:{}};
let chargeCalls=0,providerFailure=false,hasHistory=true;
stripe.refunds.retrieve=async(id,_params,options)=>{assert.equal(id,'re_fixture');assert.equal(options.stripeAccount,'acct_fixture');if(providerFailure)throw Error('PRIVATE');return {...latest};};
stripe.checkout.sessions.list=async(params,options)=>{assert.equal(params.payment_intent,'pi_fixture');assert.equal(options.stripeAccount,'acct_fixture');return {data:sessions,has_more:hasMore};};
stripe.charges.retrieve=async(id,_params,options)=>{chargeCalls++;assert.equal(id,'ch_fixture');assert.equal(options.stripeAccount,'acct_fixture');return {payment_intent:'pi_fixture'};};
const writes=[];
const db={
 from(table){const q={select(){return q;},eq(){return q;},async limit(){assert.equal(table,'store_orders');return {data:hasHistory?[{id:orderId}]:[],error:null};},async maybeSingle(){
  if(table==='brands')return {data:{id:brand},error:null};
  if(table==='store_orders')return {data:order,error:null};
  throw Error('unexpected table '+table);
 }};return q;},
 async rpc(name,args){assert.equal(name,'store_record_stripe_refund_v1');writes.push(args);return {data:{recorded:true},error:null};},
};
const dependencies={
 './checkout-server':{checkoutStore:()=>({slug:'test-brand',db}),stripePayments:()=>stripe,storeStripeRuntime:()=>({mode:'test',live:false,webhook:secret,connectWebhook:secret})},
 '../../../packages/own-storefront/stripe-runtime':{assertStoreAccount:()=>{}},
};
const loaded={exports:{}};
const source=ts.transpileModule(fs.readFileSync('apps/magenta-storefront/lib/payment-webhook.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(source,{module:loaded,exports:loaded.exports,Response,Number,Error,require:name=>{assert.ok(name in dependencies,name);return dependencies[name];}});
const send=async(overrides={},validSignature=true)=>{
 const event={id:'evt_fixture',object:'event',type:'refund.created',created:1700000000,livemode:false,account:'acct_fixture',data:{object:{...refund}},...overrides};
 const payload=JSON.stringify(event),signature=validSignature?stripe.webhooks.generateTestHeaderString({payload,secret}):'invalid';
 return loaded.exports.paymentWebhook(new Request('https://fixture.example/api',{method:'POST',headers:{'stripe-signature':signature},body:payload}),true);
};
let response=await send();
assert.equal(response.status,200);
assert.equal(writes.length,1);
assert.equal(writes[0].p_brand,'test-brand');assert.equal(writes[0].p_order,orderId);
assert.equal(writes[0].p_account,'acct_fixture');assert.equal(writes[0].p_intent,'pi_fixture');
assert.equal(writes[0].p_refund,'re_fixture');assert.equal(writes[0].p_amount,2000);assert.equal(writes[0].p_status,'pending');
const before=writes.length;
assert.equal((await send({},false)).status,400);
assert.equal((await send({livemode:true})).status,400);
providerFailure=true;assert.equal((await send()).status,503);providerFailure=false;
hasHistory=false;assert.equal((await send({account:'acct_other'})).status,200);hasHistory=true;
latest={...refund,amount:2001};assert.equal((await send()).status,503);latest={...refund};
sessions=[];assert.equal((await send()).status,503);sessions=[{...session}];
hasMore=true;assert.equal((await send()).status,503);hasMore=false;
sessions=[{...session},{...session,id:'cs_other'}];assert.equal((await send()).status,503);sessions=[{...session}];
sessions=[{...session,metadata:{...session.metadata,store_brand_id:'other-brand'}}];assert.equal((await send()).status,200);sessions=[{...session}];
order={...order,status:'PENDING',payment_intent_id:null};assert.equal((await send()).status,503);order={...order,status:'PAID',payment_intent_id:'pi_fixture'};
order={...order,stripe_account_ref:'acct_other'};assert.equal((await send()).status,503);order={...order,stripe_account_ref:'acct_fixture'};
latest={...refund,status:'succeeded'};assert.equal((await send()).status,503);
order={...order,finance_refunds_v1:{re_fixture:{eventCreated:1700000001}}};assert.equal((await send()).status,200);
latest={...refund,payment_intent:null};order={...order,finance_refunds_v1:{}};
assert.equal((await send({data:{object:{...refund,payment_intent:null}}})).status,200);
assert.equal(chargeCalls,1);
assert.equal(writes.length,before+2);
console.log('PASS signed refund webhook: account/brand/intent/amount/mode, pending payment race, stale status retry, foreign brand, charge fallback; synthetic provider and DB only.');
