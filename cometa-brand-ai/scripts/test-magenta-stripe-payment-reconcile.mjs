// Actual server module and Stripe SDK call shapes; DB and Stripe are synthetic.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const brand='11111111-1111-4111-8111-111111111111',location='22222222-2222-4222-8222-222222222222',orderId='33333333-3333-4333-8333-333333333333';
const baseOrder={id:orderId,brand_id:brand,location_id:location,status:'PENDING',payment_method:'STRIPE',stripe_session_id:'cs_test_123',stripe_account_ref:'acct_Merchant',total_cents:10000,currency:'MXN'};
const baseBinding={brand_id:brand,mode:'test',stripe_account_id:'acct_Merchant'};
const session={object:'checkout.session',id:'cs_test_123',created:1800000000,livemode:false,payment_status:'paid',client_reference_id:orderId,metadata:{store_order_id:orderId,store_brand_id:brand},amount_total:10000,currency:'mxn',payment_intent:'pi_123'};
const initialPayment={object:'payment_intent',id:'pi_123',livemode:false,status:'succeeded',amount:10000,amount_received:10000,currency:'mxn',latest_charge:'ch_123'};
const initialCharge={object:'charge',id:'ch_123',livemode:false,status:'succeeded',paid:true,captured:true,amount:10000,amount_captured:10000,currency:'mxn',payment_intent:'pi_123',refunded:false,amount_refunded:0,disputed:false};
const event={id:'evt_123',created:1800000001,livemode:false,account:'acct_Merchant',type:'checkout.session.completed',data:{object:session}};
const scope={brandId:brand,locationId:location,orderId,mode:'test'};
let row,binding,providerSession,payment,charge,refunds,disputes,pages,calls,sales,jobs,committed,failCommit,accounts,slug;
function reset(){row={...baseOrder};binding={...baseBinding};providerSession=structuredClone(session);payment={...initialPayment};charge={...initialCharge};refunds={data:[],has_more:false};disputes={data:[],has_more:false};pages=[{data:[structuredClone(event)],has_more:false}];calls=[];sales=0;jobs=0;committed=false;failCommit=false;accounts=[];slug='magenta-preview';}
reset();
const reads={currentAccount:async()=> 'acct_Platform',readSession:async(id,acct)=>{accounts.push(['session',id,acct]);return providerSession;},readIntent:async(id,acct)=>{accounts.push(['intent',id,acct]);return payment;},readCharge:async(id,acct)=>{accounts.push(['charge',id,acct]);return charge;},readRefunds:async(id,acct)=>{accounts.push(['refunds',id,acct]);return refunds;},readDisputes:async(id,acct)=>{accounts.push(['disputes',id,acct]);return disputes;},listEvents:async(from,cursor,acct)=>{accounts.push(['events',from,cursor,acct]);return pages.shift()??{data:[],has_more:false};}};
const resolve=async args=>{calls.push(JSON.parse(JSON.stringify(args)));if(!committed){committed=true;sales++;jobs++;}if(failCommit)throw Error('synthetic ACK lost');return {data:{id:orderId,status:'PAID'},error:null};};
const ports=()=>({...reads,loadOrder:async()=>row,loadAccountBinding:async()=>binding,resolve});
const db={from(table){const q={select:()=>q,eq:()=>q,maybeSingle:async()=>table==='brands'?{data:{id:brand},error:null}:table==='store_orders'?{data:row,error:null}:table==='store_payment_accounts'?{data:binding,error:null}:{data:null,error:{}}};return q;},rpc:async(name,args)=>{assert.equal(name,'store_order_resolve_m6');return resolve(args);}};
const stripe={accounts:{retrieveCurrent:async()=>({id:'acct_Platform'})},checkout:{sessions:{retrieve:async(id,_params,options)=>reads.readSession(id,options.stripeAccount)}},paymentIntents:{retrieve:async(id,_params,options)=>reads.readIntent(id,options.stripeAccount)},charges:{retrieve:async(id,_params,options)=>reads.readCharge(id,options.stripeAccount)},refunds:{list:async(params,options)=>reads.readRefunds(params.payment_intent,options.stripeAccount)},disputes:{list:async(params,options)=>reads.readDisputes(params.payment_intent,options.stripeAccount)},events:{list:async(params,options)=>{assert.deepEqual(Array.from(params.types),['checkout.session.completed','checkout.session.async_payment_succeeded']);return reads.listEvents(params.created.gte,params.starting_after,options.stripeAccount);}}};
const source=ts.transpileModule(readFileSync('apps/magenta-storefront/lib/stripe-payment-reconcile.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={exports:{}};vm.runInNewContext(source,{module:mod,exports:mod.exports,Object,Array,Number,Set,Error,require:name=>name==='server-only'?{}:name==='./checkout-server'?{checkoutStore:()=>({slug,db}),stripePayments:()=>stripe,storeStripeRuntime:()=>({mode:'test'})}:null});
const {reconcileStripePaidOrder,reconcileMagentaStripeOrder}=mod.exports;
assert.equal(await reconcileMagentaStripeOrder({brandId:brand,locationId:location,orderId}),'RECOVERED');
assert.equal(sales,1);assert.equal(jobs,1);assert.equal(calls[0].p_event,'evt_123');assert.equal(calls[0].p_intent,'pi_123');
assert.equal(accounts.length,6);assert.ok(accounts.every(x=>x.at(-1)==='acct_Merchant'));
// Missing event.account is accepted only with reads explicitly scoped to the
// already bound connected account; a different explicit account is rejected.
reset();const {account:_omitted,...withoutAccount}=structuredClone(event);pages=[{data:[withoutAccount],has_more:false}];
assert.equal(await reconcileMagentaStripeOrder({brandId:brand,locationId:location,orderId}),'RECOVERED');assert.equal(accounts.length,6);assert.ok(accounts.every(x=>x.at(-1)==='acct_Merchant'));
// ACK lost after synthetic commit; a later scan and same event never double-applies.
reset();failCommit=true;assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(sales,1);assert.equal(jobs,1);
failCommit=false;pages=[{data:[structuredClone(event)],has_more:false}];assert.equal(await reconcileStripePaidOrder(scope,ports()),'RECOVERED');assert.equal(sales,1);assert.equal(jobs,1);assert.deepEqual(calls[0],calls[1]);
for(const mutate of [()=>row.brand_id='bad',()=>row.location_id='bad',()=>binding.mode='live',()=>binding.stripe_account_id='acct_Other',()=>providerSession.amount_total++,()=>providerSession.currency='usd',()=>providerSession.livemode=true,()=>providerSession.payment_status='unpaid',()=>providerSession.metadata.store_order_id='other',()=>providerSession.payment_intent='pi_other']){
 reset();mutate();assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
}
for(const mutate of [()=>payment.status='processing',()=>payment.amount_received=9000,()=>charge.amount_refunded=1,()=>charge.refunded=true,()=>charge.disputed=true,()=>refunds.data.push({id:'re_pending'}),()=>refunds.has_more=true,()=>disputes.data.push({id:'dp_open'}),()=>disputes.has_more=true,()=>refunds=null]){
 reset();mutate();assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
}
reset();pages=[{data:[{...event,account:'acct_Other'}],has_more:false}];assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
reset();pages=[{data:[{...event,account:''}],has_more:false}];assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
reset();pages=[{data:[{...event,livemode:true}],has_more:false}];assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
reset();const later={...event,id:'evt_later',created:event.created+10};pages=[{data:[later],has_more:true},{data:[structuredClone(event)],has_more:false}];
assert.equal(await reconcileStripePaidOrder(scope,ports()),'RECOVERED');assert.equal(calls[0].p_event,'evt_123');
reset();assert.equal(await reconcileStripePaidOrder(scope,{...ports(),resolve:async()=>({data:{id:orderId,status:'PAYMENT_REVIEW'},error:null})}),'PAYMENT_REVIEW');
reset();pages=[{data:[],has_more:true}];assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
reset();pages=Array.from({length:10},(_,i)=>({data:[{...event,id:'evt_'+i}],has_more:true}));assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
reset();pages=[{data:[],has_more:false}];assert.equal(await reconcileStripePaidOrder(scope,ports()),'REVIEW_REQUIRED');assert.equal(calls.length,0);
reset();slug='other';assert.equal(await reconcileMagentaStripeOrder({brandId:brand,locationId:location,orderId}),'REVIEW_REQUIRED');assert.equal(calls.length,0);
console.log('PASS: server Stripe event recovery, scoped binding, paginated source, lost ACK and no duplicate synthetic stock/job effects');
