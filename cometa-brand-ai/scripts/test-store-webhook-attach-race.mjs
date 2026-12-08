// Actual relay + actual webhook handler, Stripe SDK signatures; no network.
// DB and Stripe provider state are synthetic and do not prove a real delivery.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Stripe from 'stripe';
import {relay} from '../supabase/preview/stripe-test-relay/relay.mjs';

const secret='whsec_syntheticonly',brand='11111111-1111-4111-8111-111111111111';
const order='22222222-2222-4222-8222-222222222222',session='cs_fixture',account='acct_Fixture';
const stripe=new Stripe('sk_test_synthetic_only');let attached=null,deliveries=0,sales=0;
const events=new Set();
const db={from(table){const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='brands'?{id:brand}:table==='store_orders'?{id:order,stripe_session_id:attached,stripe_account_ref:account}:null,error:null})};return q;},
 async rpc(name,args){assert.equal(name,'store_order_resolve_m6');assert.equal(args.p_order,order);assert.equal(args.p_session,session);assert.equal(args.p_action,'PAID');assert.equal(args.p_amount,325000);assert.equal(args.p_currency,'mxn');deliveries++;if(!events.has(args.p_event)){events.add(args.p_event);sales++;}return {error:null};}};
const deps={'./checkout-server':{checkoutStore:()=>({slug:'magenta-preview',db}),stripePayments:()=>stripe,storeStripeRuntime:()=>({mode:'test',live:false,connectWebhook:secret})},'../../../packages/own-storefront/stripe-runtime':{assertStoreAccount:()=>{}}};
const loaded={exports:{}},source=fs.readFileSync('apps/magenta-storefront/lib/payment-webhook.ts','utf8');
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:loaded,exports:loaded.exports,Response,Error,Number,require:name=>{assert.ok(name in deps,name);return deps[name];}});
const env={MAGENTA_TEST_RELAY_ENABLED:'true',MAGENTA_PREVIEW_STRIPE_SIGNING_SECRET:secret,MAGENTA_PREVIEW_VERCEL_BYPASS_SECRET:'synthetic-only-no-real-bypass',MAGENTA_TEST_CONNECTED_ACCOUNT:account,MAGENTA_TEST_BRAND_ID:brand,MAGENTA_TEST_RELAY_EXPIRES_AT:new Date(Date.now()+60_000).toISOString()};
const event={id:'evt_fixture',object:'event',type:'checkout.session.completed',livemode:false,account,data:{object:{id:session,object:'checkout.session',livemode:false,payment_status:'paid',client_reference_id:order,metadata:{store_brand_id:brand,store_order_id:order},payment_intent:'pi_fixture',amount_total:325000,currency:'mxn'}}};
const payload=JSON.stringify(event),signature=stripe.webhooks.generateTestHeaderString({payload,secret});
let receiverStatus=null;
const send=()=>relay(new Request('https://edge.example.test/relay',{method:'POST',headers:{'stripe-signature':signature},body:payload}),env,async(url,options)=>{const response=await loaded.exports.paymentWebhook(new Request(url,options),true);receiverStatus=response.status;return response;});
assert.equal((await send()).status,503);assert.equal(receiverStatus,503);assert.equal(deliveries,0);assert.equal(sales,0);
attached='cs_other';assert.equal((await send()).status,503);assert.equal(receiverStatus,503);assert.equal(deliveries,0);
attached=session;assert.equal((await send()).status,204,`receiver status: ${receiverStatus}; RPC deliveries: ${deliveries}`);assert.equal(sales,1);
assert.equal((await send()).status,204);assert.equal(deliveries,2);assert.equal(sales,1);
console.log('PASS attached-session race: signed relay preserves retryable 503 before attachment, then 204 and one synthetic SALE after attachment and duplicate delivery; provider, retry and DB simulated.');
