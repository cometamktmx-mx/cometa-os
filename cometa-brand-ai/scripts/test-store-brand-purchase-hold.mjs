// Actual handlers with fake DB/Stripe and identities: no network or real payment.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Stripe from 'stripe';

function load(file,deps,env={},extras={}) {
 const module={exports:{}};
 const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 vm.runInNewContext(js,{module,exports:module.exports,process:{env},Request,Response,URL,Date,Error,Set,console,...extras,require:n=>{assert.ok(n in deps,`Unmocked dependency: ${n}`);return deps[n];}},{filename:file});
 return module.exports;
}
class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const env={VERCEL_ENV:'production',STOREFRONT_PAYMENTS_MODE:'live',STOREFRONT_LIVE_ENABLED:'true',STOREFRONT_PURCHASE_BLOCKED_BRANDS:'fixture',STOREFRONT_LIVE_ONBOARDING_ENABLED:'true',STOREFRONT_LIVE_ONBOARDING_BRANDS:'fixture',STOREFRONT_LIVE_ONBOARDING_SECRET_KEY:'sk_live_synthetic_dedicated',STOREFRONT_ADMIN_ORIGIN:'https://admin.example.test'};
const runtime=load('packages/own-storefront/stripe-runtime.ts',{},env);
assert.throws(()=>runtime.storeStripeRuntime(env),/STORE_PAYMENT_KEY_MODE_MISMATCH/); // Dedicated onboarding key is not a checkout or webhook key.
assert.equal(runtime.storePurchasesBlocked('fixture',env),true);
assert.equal(runtime.storePurchasesBlocked('other',env),false);
assert.equal(runtime.storePurchasesBlocked('fixture',{...env,STOREFRONT_PURCHASE_BLOCKED_BRANDS:undefined}),false);
for(const value of ['',',','fixture,', '*','fixture,INVALID',Array(33).fill('fixture').join(',')])assert.equal(runtime.storePurchasesBlocked('other',{...env,STOREFRONT_PURCHASE_BLOCKED_BRANDS:value}),true);
assert.equal(runtime.storeExplicitPurchaseHold('fixture',env),true);
assert.equal(runtime.storeExplicitPurchaseHold('fixture',{...env,STOREFRONT_PURCHASE_BLOCKED_BRANDS:'fixture,*'}),false);
assert.equal(runtime.storePurchasesBlocked('',env),true);

const rows=new Map(),providerRequests=new Map();let creates=0,createCalls=0,links=0,syncs=0,activations=0,identity='authorized',bindFailsOnce=true;
const account={id:'acct_fixture',metadata:{store_brand_id:'brand',store_mode:'live'},charges_enabled:true,payouts_enabled:true,details_submitted:true};
const otherAccount={...account,id:'acct_other',metadata:{store_brand_id:'other-brand',store_mode:'live'}};
class StripeMock{
 constructor(key){assert.ok(['sk_live_synthetic_dedicated','sk_live_synthetic_other'].includes(key));}
 accounts={create:async(_payload,options)=>{createCalls++;assert.equal(options.idempotencyKey,'store-account:stable-request');if(!providerRequests.has(options.idempotencyKey)){providerRequests.set(options.idempotencyKey,account);creates++;}return providerRequests.get(options.idempotencyKey);},retrieve:async id=>{assert.ok([account.id,otherAccount.id].includes(id));return id===account.id?account:otherAccount;}};
 accountLinks={create:async payload=>{links++;assert.ok([account.id,otherAccount.id].includes(payload.account));return {url:'https://connect.stripe.com/synthetic',expires_at:123};}};
}
const db={from(table){assert.equal(table,'store_payment_accounts');const filters={};const q={select(){return q;},eq(k,v){filters[k]=v;return q;},async maybeSingle(){return {data:rows.get(filters.brand_id)??null,error:null};}};return q;},
 async rpc(name,args){
  if(name==='store_payment_prepare_m9'){const brandId=args.p_brand==='other'?'other-brand':'brand';let row=rows.get(brandId);if(!row){row={brand_id:brandId,mode:'live',country:'MX',stripe_account_id:null,request_key:'stable-request',request_started_at:new Date().toISOString(),active:false};rows.set(brandId,row);}return {data:{...row},error:null};}
  if(name==='store_payment_bind_m9'){if(bindFailsOnce){bindFailsOnce=false;return {error:{message:'synthetic failure'}};}rows.get('brand').stripe_account_id=args.p_account;return {data:{...rows.get('brand')},error:null};}
  if(name==='store_payment_sync_m9'){syncs++;return {data:null,error:null};}
  if(name==='store_payment_activate_m9'){activations++;return {data:null,error:null};}
  throw Error('Unexpected RPC '+name);
 }};
const context={brand:{id:'brand',slug:'fixture'},user:{userId:'actor'},admin:db};
const other={...context,brand:{id:'other-brand',slug:'other'}};
const access=async args=>{if(identity!=='authorized')throw new ApiError(identity==='anonymous'?401:403,'DENIED','Denied');return args.brandSlug==='fixture'?context:other;};
const preview={isMagentaLaunchPreview:()=>false};
const store=load('src/lib/pos/store-payments.ts',{'server-only':{},stripe:StripeMock,'./server':{PosApiError:ApiError},'../comu/magenta-preview-isolation':preview,'../comu/magenta-preview-api':{isMagentaPreviewRuntimeConfigured:()=>false},'../../../packages/own-storefront/stripe-runtime':runtime},env);
const route=load('src/app/api/pos/online-store/payments/route.ts',{
 stripe:StripeMock,'@/lib/pos/mutation-access':{requirePosMutationAccess:access},'@/lib/pos/access':{requirePosOperationalAccess:access},
 '@/lib/pos/product-web':{assertWebAdministrator:()=>{}},'@/lib/pos/staff-server':{getPosMode:async()=>'RETAIL',requireRetailPermission:async()=>{}},
 '@/lib/pos/server':{PosApiError:ApiError,getBrandSlugFromUrl:r=>new URL(r.url).searchParams.get('brandSlug'),handlePosError:e=>Response.json({code:e.code},{status:e.status??500})},
 '@/lib/comu/magenta-preview-isolation':preview,'@/lib/pos/store-payments':store,'../../../../../../packages/own-storefront/stripe-runtime':runtime
},env);
const post=(action,brand='fixture')=>route.POST(new Request('https://admin.example.test/api?brandSlug='+brand,{method:'POST',body:JSON.stringify(action)}));
let state=await store.storePaymentState(context);assert.equal(state.onboardingSupported,true);assert.equal(state.activationSupported,false);assert.equal(state.configurationReady,false);
const safeStatus=await route.GET(new Request('https://admin.example.test/api?brandSlug=fixture'));assert.equal(safeStatus.status,200);const statusBody=await safeStatus.json();assert.equal(statusBody.onboardingIsolated,true);assert.equal(statusBody.onboardingSupported,true);assert.equal(JSON.stringify(statusBody).includes('sk_live_'),false);
identity='anonymous';assert.equal((await post({action:'create',country:'MX'})).status,401);identity='forbidden';assert.equal((await post({action:'create',country:'MX'})).status,403);identity='authorized';
for(const action of [{action:'create',country:'MX'},{action:'onboard'},{action:'sync'}])assert.equal((await post(action,'other')).status,503);
assert.equal(createCalls,0);assert.equal(links,0);assert.equal(syncs,0);
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='fixture,*';
for(const action of [{action:'create',country:'MX'},{action:'onboard'},{action:'sync'}])assert.equal((await post(action)).status,503);
assert.equal(createCalls,0);assert.equal(links,0);assert.equal(syncs,0);
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='fixture';
for(const invalid of [{STOREFRONT_LIVE_ONBOARDING_BRANDS:'fixture,*'},{STOREFRONT_LIVE_ONBOARDING_BRANDS:'fixture,fixture'},{STOREFRONT_LIVE_ONBOARDING_BRANDS:'other'},{STOREFRONT_LIVE_ONBOARDING_ENABLED:'false'},{STOREFRONT_LIVE_ONBOARDING_SECRET_KEY:undefined},{STOREFRONT_LIVE_ONBOARDING_SECRET_KEY:'sk_test_synthetic'},{STOREFRONT_LIVE_ONBOARDING_SECRET_KEY:'rk_live_synthetic'},{VERCEL_ENV:'preview'},{STOREFRONT_LIVE_ENABLED:'false'}]){
 const before={...env};Object.assign(env,invalid);for(const action of [{action:'create',country:'MX'},{action:'onboard'},{action:'sync'}])assert.equal((await post(action)).status,503);Object.assign(env,before);
}
assert.equal(createCalls,0);assert.equal(links,0);assert.equal(syncs,0);
env.STOREFRONT_STRIPE_LIVE_SECRET_KEY='sk_live_synthetic_other';const savedDedicated=env.STOREFRONT_LIVE_ONBOARDING_SECRET_KEY;delete env.STOREFRONT_LIVE_ONBOARDING_SECRET_KEY;
assert.equal((await post({action:'create',country:'MX'})).status,503);assert.equal(createCalls,0);assert.equal(links,0);assert.equal(syncs,0);env.STOREFRONT_LIVE_ONBOARDING_SECRET_KEY=savedDedicated;delete env.STOREFRONT_STRIPE_LIVE_SECRET_KEY;
env.STOREFRONT_STRIPE_LIVE_SECRET_KEY='sk_live_synthetic_other';delete env.STOREFRONT_PURCHASE_BLOCKED_BRANDS;assert.equal(store.requireStoreOnboardingRuntime('other').key,'sk_live_synthetic_other'); // Existing shared runtime remains unchanged when hold is absent.
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='fixture';assert.equal(store.requireStoreOnboardingRuntime('other').key,'sk_live_synthetic_other'); // Dedicated key is never selected for another brand.
delete env.STOREFRONT_STRIPE_LIVE_SECRET_KEY;
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='fixture';
assert.equal((await post({action:'create',country:'MX'})).status,503);assert.equal(rows.get('brand').stripe_account_id,null);
assert.equal((await post({action:'create',country:'MX'})).status,200);assert.equal((await post({action:'create',country:'MX'})).status,200);assert.equal(createCalls,2);assert.equal(creates,1);assert.equal(rows.get('brand').active,false);
assert.equal((await post({action:'onboard'})).status,200);assert.equal((await post({action:'onboard'})).status,200);assert.equal(links,2);
const syncBefore=syncs;assert.equal((await post({action:'activate'})).status,409);assert.equal(syncs,syncBefore);assert.equal(activations,0);
rows.get('brand').active=true;state=await store.storePaymentState(context);assert.equal(state.ready,false);assert.equal(state.activationSupported,false); // Independent of active=false.
env.STOREFRONT_STRIPE_LIVE_SECRET_KEY='sk_live_synthetic_other';env.STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET='whsec_synthetic';
rows.set('other-brand',{brand_id:'other-brand',mode:'live',country:'MX',stripe_account_id:'acct_other',active:false});
state=await store.storePaymentState(other);assert.equal(state.activationSupported,true);assert.equal(state.onboardingSupported,true);
for(const action of [{action:'create',country:'MX'},{action:'onboard'},{action:'sync'}])assert.equal((await post(action,'other')).status,200); // Valid webhook preserves other brands' existing workflow.
assert.equal((await post({action:'activate'},'other')).status,200);assert.equal(activations,1); // Other tenant retains existing activation behavior.

env.STOREFRONT_BRAND_SLUG='fixture';
const availability=load('apps/magenta-storefront/lib/payment-availability.ts',{'./checkout-server':{checkoutStore:()=>({db}),stripePayments:()=>new StripeMock('sk_live_synthetic_other'),storeStripeRuntime:()=>runtime.storeStripeRuntime(env)},'../../../packages/own-storefront/stripe-runtime':runtime},env);
assert.equal((await availability.paymentAvailability('brand')).ready,false); // Still blocked even with an active, capable account.
env.STOREFRONT_BRAND_SLUG='other';rows.get('other-brand').active=true;
assert.equal((await availability.paymentAvailability('other-brand')).ready,true);

let slug='fixture',existing=null,created=0,continued=0,quoteCalls=0;const orderId='00000000-0000-4000-8000-000000000001',attempt='00000000-0000-4000-8000-000000000002';
const purchaseDb={rpc:async name=>{if(name==='store_orders_expire_m6')return {error:null};if(name==='store_order_create_m7'){created++;return {data:{id:orderId},error:null};}throw Error('Unexpected RPC '+name);}};
const server={checkoutOrigin:()=> 'https://store.example.test',checkoutStore:()=>({slug,db:purchaseDb}),ownerHash:()=> 'owner',ownedOrder:async(_owner,_id,_attempt)=>existing,continueOrder:async order=>{continued++;return {order,url:'https://checkout.stripe.com/synthetic'};},operationQuote:async()=>{quoteCalls++;return {ready:true,quoteId:'quote'};},safeOrder:o=>o,shippingRequestHash:()=> 'hash'};
const cookieJar={get:()=>({value:'a'.repeat(64)}),set:()=>{}};
const checkout=load('apps/magenta-storefront/app/api/checkout/route.ts',{
 'next/headers':{cookies:async()=>cookieJar},'node:crypto':{randomBytes:()=>{throw Error('Unexpected random');}},'node:util':{isDeepStrictEqual:()=>true},
 '../../../../../packages/own-storefront/checkout-contract':{checkoutLines:v=>v,checkoutContact:v=>v,purchaseEvent:()=>null},
 '../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},'../../../../../packages/own-storefront/stripe-runtime':runtime,'../../../lib/carrier-quote-guard':{carrierQuoteRequired:()=>false,carrierIntegrationEnabled:()=>false},'../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>false},'../../../lib/payment-availability':{paymentAvailability:async()=>({ready:true,message:''})},'../../../../../packages/own-storefront/refund-summary':{summarizeRefunds:()=>({state:'unknown'}),unknownRefundSummary:()=>({state:'unknown'})},'../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false},'../../../lib/checkout-server':server
},env);
const purchase=(action,method='STRIPE')=>checkout.POST(new Request('https://store.example.test/api/checkout',{method:'POST',headers:{origin:'https://store.example.test'},body:JSON.stringify({action,method,lines:[],contact:{},attempt,order:orderId})}));
assert.equal((await purchase('pay')).status,409);assert.equal(created,0);assert.equal(quoteCalls,0);
assert.equal((await purchase('pay','WHATSAPP')).status,409);assert.equal(created,0);
assert.equal((await purchase('quote','WHATSAPP')).status,409);
existing={id:orderId,status:'PENDING',request:{lines:[],contact:{}},delivery_method:'SHIPPING',payment_method:'STRIPE'};
assert.equal((await purchase('pay')).status,200);assert.equal((await purchase('resume')).status,200);assert.equal(continued,2);assert.equal(created,0);
existing.payment_method='WHATSAPP';assert.equal((await purchase('pay','WHATSAPP')).status,200);assert.equal(continued,3);assert.equal(created,0);
existing=null;slug='other';assert.equal((await purchase('pay')).status,200);assert.equal(created,1);assert.equal(quoteCalls,1);

// Real Stripe SDK signature verification with an in-memory synthetic ledger.
// It checks handler behavior but does not establish database RPC idempotence.
const stripe=new Stripe('sk_test_synthetic_no_network'),secret='whsec_synthetic_only';
const eventId='evt_synthetic',sessionId='cs_test_synthetic',accountId='acct_synthetic',eventLedger=new Set();let saleEffects=0;
stripe.accounts.retrieveCurrent=async()=>({id:accountId});
const webhookDb={from(table){const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='brands'?{id:'brand'}:table==='store_orders'?{id:orderId,stripe_session_id:sessionId,stripe_account_ref:accountId}:null,error:null})};return q;},
 async rpc(name,args){assert.equal(name,'store_order_resolve_m6');if(args.p_amount!==7500||args.p_currency!=='mxn')return {error:{message:'invalid amount'}};if(!eventLedger.has(args.p_event)){eventLedger.add(args.p_event);saleEffects++;}return {error:null};}};
const testEnv={...env,VERCEL_ENV:'preview',STOREFRONT_PAYMENTS_MODE:'test',STOREFRONT_LIVE_ENABLED:'false',STOREFRONT_STRIPE_TEST_SECRET_KEY:'sk_test_synthetic',STOREFRONT_STRIPE_TEST_WEBHOOK_SECRET:secret};
const webhook=load('apps/magenta-storefront/lib/payment-webhook.ts',{'./checkout-server':{checkoutStore:()=>({slug:'fixture',db:webhookDb}),stripePayments:()=>stripe,storeStripeRuntime:()=>runtime.storeStripeRuntime(testEnv)},'../../../packages/own-storefront/stripe-runtime':runtime},testEnv);
const event={id:eventId,type:'checkout.session.completed',livemode:false,data:{object:{id:sessionId,livemode:false,payment_status:'paid',client_reference_id:orderId,metadata:{store_order_id:orderId,store_brand_id:'brand'},payment_intent:'pi_synthetic',amount_total:7500,currency:'mxn'}}};
const send=(item,bad=false)=>{const payload=JSON.stringify(item),signature=bad?'invalid':stripe.webhooks.generateTestHeaderString({payload,secret});return webhook.paymentWebhook(new Request('https://store.example.test/api',{method:'POST',headers:{'stripe-signature':signature},body:payload}));};
assert.equal((await send(event,true)).status,400);
assert.equal((await send({...event,livemode:true})).status,400);
assert.equal((await send({...event,data:{object:{...event.data.object,amount_total:7501}}})).status,503);
const deliveries=await Promise.all([send(event),send(event)]);assert.ok(deliveries.every(response=>response.status===200));assert.equal(saleEffects,1);assert.equal(eventLedger.size,1);

console.log('PASS brand purchase hold: mocked admin authorization, one account + continuation, no activation even when bound/active, other brand unchanged, new purchase denied, existing attempts recoverable; signed webhook validation and duplicate handling with fake ledger. Synthetic DB/provider; no actual Preview, network or payment.');
