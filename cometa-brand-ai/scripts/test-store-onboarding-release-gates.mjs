// Integrated real modules with fake Stripe, DB and auth. No network or real credentials.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
function load(file,deps,env={},extras={}) {
  const module={exports:{}};
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  vm.runInNewContext(js,{module,exports:module.exports,process:{env},Request,Response,URL,Date,Error,Set,console,...extras,require:n=>{assert.ok(n in deps,`Unmocked dependency: ${n}`);return deps[n];}},{filename:file});
  return module.exports;
}
class ApiError extends Error { constructor(status,code,message){super(message);this.status=status;this.code=code;} }
const env={VERCEL_ENV:'production',STOREFRONT_PAYMENTS_MODE:'live',STOREFRONT_LIVE_ENABLED:'false',STOREFRONT_LIVE_ONBOARDING_ENABLED:'true',STOREFRONT_LIVE_ONBOARDING_BRANDS:'fixture',STOREFRONT_STRIPE_LIVE_SECRET_KEY:'sk_live_fixture',STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET:'whsec_fixture',STOREFRONT_ADMIN_ORIGIN:'https://admin.example.test'};
const runtime=load('packages/own-storefront/stripe-runtime.ts',{},env);
let rows=new Map(),writes=[],requests=[],identity='allowed',posMode='RETAIL',permissionDenied=false,adminDenied=false;
const account={id:'acct_fixture',metadata:{store_brand_id:'brand',store_mode:'live'},charges_enabled:true,payouts_enabled:true,details_submitted:true};
class StripeMock {
  constructor(key){assert.equal(key,'sk_live_fixture');}
  accounts={create:async(payload,options)=>{requests.push('stripe.create');assert.equal(payload.type,'standard');assert.equal(payload.country,'MX');assert.equal(payload.metadata.store_brand_id,'brand');assert.equal(payload.metadata.store_mode,'live');assert.ok(options.idempotencyKey);return account;},retrieve:async id=>{requests.push('stripe.retrieve');assert.equal(id,'acct_fixture');return account;},retrieveCurrent:async()=>{throw Error('Platform account must not be used');}};
  accountLinks={create:async payload=>{requests.push('stripe.link');assert.equal(payload.account,'acct_fixture');assert.equal(payload.type,'account_onboarding');assert.equal(payload.return_url,'https://admin.example.test/brand/fixture/pos/online-store?section=payments&connect=return');assert.equal(payload.refresh_url,'https://admin.example.test/brand/fixture/pos/online-store?section=payments&connect=refresh');return {url:'https://connect.stripe.com/synthetic-link',expires_at:123};}};
}
const db={
  from(table){assert.equal(table,'store_payment_accounts');const params={};const q={select(){return q;},eq(k,v){params[k]=v;return q;},async maybeSingle(){assert.ok(['brand','other-brand'].includes(params.brand_id));assert.ok(['live','test'].includes(params.mode));return {data:rows.get(params.brand_id)??null,error:null};}};return q;},
  async rpc(name,args){writes.push(name);assert.ok(args.p_brand==='fixture'||args.p_brand==='brand');assert.equal(args.p_mode,'live');
    if(name==='store_payment_prepare_m9'){let row=rows.get('brand');if(!row){row={brand_id:'brand',mode:'live',country:'MX',stripe_account_id:null,request_key:'stable-fixture',request_started_at:new Date().toISOString(),active:false,charges_enabled:false,payouts_enabled:false,details_submitted:false};rows.set('brand',row);}return {data:{...row},error:null};}
    if(name==='store_payment_bind_m9'){rows.get('brand').stripe_account_id=args.p_account;return {data:{...rows.get('brand')},error:null};}
    if(name==='store_payment_sync_m9'){Object.assign(rows.get('brand'),{charges_enabled:args.p_charges,payouts_enabled:args.p_payouts,details_submitted:args.p_details});return {data:null,error:null};}
    if(name==='store_payment_activate_m9'){rows.get('brand').active=true;return {data:null,error:null};}
    throw Error('Unexpected RPC '+name);
  }
};
const context={brand:{id:'brand',slug:'fixture'},user:{userId:'actor'},admin:db};
const otherContext={...context,brand:{id:'other-brand',slug:'foreign'}};
const access=async args=>{if(identity!=='allowed')throw new ApiError(identity==='unauthenticated'?401:403,'DENIED','Denied');if(args.brandSlug==='fixture')return context;if(args.brandSlug==='foreign')return otherContext;throw new ApiError(403,'DENIED','Wrong brand');};
const previewIsolation=load('src/lib/comu/magenta-preview-isolation.ts',{},env);
const store=load('src/lib/pos/store-payments.ts',{'server-only':{},stripe:StripeMock,'./server':{PosApiError:ApiError},'../comu/magenta-preview-isolation':previewIsolation,'../comu/magenta-preview-api':{isMagentaPreviewRuntimeConfigured:()=>false},'../../../packages/own-storefront/stripe-runtime':runtime},env);
const deps={
  stripe:StripeMock,'@/lib/pos/mutation-access':{requirePosMutationAccess:async args=>{assert.equal(args.operation,'settings.manage');return access(args);}},
  '@/lib/pos/access':{requirePosOperationalAccess:access},'@/lib/pos/product-web':{assertWebAdministrator:()=>{if(adminDenied)throw new ApiError(403,'DENIED','Admin required');}},
  '@/lib/pos/staff-server':{getPosMode:async()=>posMode,requireRetailPermission:async(_c,permission)=>{assert.equal(permission,'SETTINGS');if(permissionDenied)throw new ApiError(403,'DENIED','Settings required');}},
  '@/lib/pos/server':{PosApiError:ApiError,getBrandSlugFromUrl:r=>new URL(r.url).searchParams.get('brandSlug'),handlePosError:e=>Response.json({error:e.message,code:e.code},{status:e.status??500})},
  '@/lib/comu/magenta-preview-isolation':previewIsolation,
  '@/lib/pos/store-payments':store,'../../../../../../packages/own-storefront/stripe-runtime':runtime
};
const route=load('src/app/api/pos/online-store/payments/route.ts',deps,env);
const get=(brand='fixture')=>route.GET(new Request('https://admin.example.test/api?brandSlug='+brand));
const post=(action,brand='fixture')=>route.POST(new Request('https://admin.example.test/api?brandSlug='+brand,{method:'POST',body:JSON.stringify(action)}));

assert.throws(()=>runtime.storeStripeRuntime(env),/STORE_LIVE_RELEASE_NOT_APPROVED/);
for(const broken of [
  {...env,VERCEL_ENV:'preview'}, {...env,VERCEL_ENV:'preview',STOREFRONT_LIVE_ENABLED:'true'},
  {...env,STOREFRONT_LIVE_ONBOARDING_ENABLED:'false'}, {...env,STOREFRONT_LIVE_ONBOARDING_ENABLED:undefined},
  {...env,STOREFRONT_LIVE_ONBOARDING_BRANDS:undefined}, {...env,STOREFRONT_LIVE_ONBOARDING_BRANDS:'*'},
  {...env,STOREFRONT_LIVE_ONBOARDING_BRANDS:'fixture,*'}, {...env,STOREFRONT_LIVE_ONBOARDING_BRANDS:'fixture,../other'},
  {...env,STOREFRONT_LIVE_ONBOARDING_BRANDS:'Fixture'},
  {...env,STOREFRONT_STRIPE_LIVE_SECRET_KEY:'sk_test_fixture'}
]) assert.throws(()=>store.storeOnboardingRuntime('fixture',broken));
assert.throws(()=>store.storeOnboardingRuntime('foreign',env));
assert.equal(store.storeOnboardingRuntime('fixture',env).mode,'live');
const existingLive={...env,STOREFRONT_LIVE_ENABLED:'true',STOREFRONT_LIVE_ONBOARDING_ENABLED:undefined,STOREFRONT_LIVE_ONBOARDING_BRANDS:undefined};
assert.equal(store.storeOnboardingRuntime('foreign',existingLive).mode,'live'); // Existing live-release flow remains unchanged.
const existingTest={...env,STOREFRONT_PAYMENTS_MODE:'test',STOREFRONT_STRIPE_TEST_SECRET_KEY:'sk_test_fixture',STOREFRONT_LIVE_ONBOARDING_ENABLED:undefined,STOREFRONT_LIVE_ONBOARDING_BRANDS:undefined};
assert.equal(store.storeOnboardingRuntime('foreign',existingTest).mode,'test'); // Existing test flow outside isolated Preview remains unchanged.

env.STOREFRONT_LIVE_ONBOARDING_ENABLED='false';
let deniedResponse=await get();assert.equal(deniedResponse.status,200);assert.equal((await deniedResponse.json()).onboardingSupported,false);
assert.equal((await post({action:'create',country:'MX'})).status,503);assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
env.STOREFRONT_LIVE_ONBOARDING_ENABLED='true';
env.VERCEL_ENV='preview';
const previewStatus=await get();assert.equal(previewStatus.status,200);assert.equal((await previewStatus.json()).onboardingSupported,false);
assert.equal((await post({action:'create',country:'MX'})).status,503);assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
env.STOREFRONT_PAYMENTS_MODE='test';env.STOREFRONT_STRIPE_TEST_SECRET_KEY='sk_test_fixture';env.STOREFRONT_STRIPE_TEST_CONNECT_WEBHOOK_SECRET='whsec_fixture';env.STOREFRONT_STRIPE_LIVE_SECRET_KEY='PREVIEW_DISABLED';env.STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET='PREVIEW_DISABLED';env.MAGENTA_PREVIEW_ISOLATION_REQUIRED='true';
const isolatedTestStatus=await get();assert.equal(isolatedTestStatus.status,200);const isolatedState=await isolatedTestStatus.json();assert.equal(isolatedState.onboardingSupported,false);assert.equal(isolatedState.configurationReady,true);assert.equal(isolatedState.activationSupported,false);assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
for(const action of [{action:'create',country:'MX'},{action:'onboard'},{action:'sync'},{action:'activate'}]){
 const blocked=await post(action);assert.equal(blocked.status,503);assert.equal((await blocked.json()).code,'MAGENTA_PREVIEW_API_DISABLED');
 assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
}
for(const who of ['unauthenticated','unauthorized']){identity=who;assert.equal((await post({action:'create',country:'MX'})).status,who==='unauthenticated'?401:403);}identity='allowed';
permissionDenied=true;assert.equal((await post({action:'create',country:'MX'})).status,403);permissionDenied=false;
adminDenied=true;assert.equal((await post({action:'create',country:'MX'})).status,403);adminDenied=false;
posMode='FOOD';assert.equal((await post({action:'create',country:'MX'})).status,409);posMode='RETAIL';
assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
env.VERCEL_ENV='production';
env.STOREFRONT_PAYMENTS_MODE='live';env.STOREFRONT_STRIPE_LIVE_SECRET_KEY='sk_live_fixture';env.STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET='whsec_fixture';
for(const invalidOrigin of [undefined,'http://evil.example.test','https://user:pass@admin.example.test','https://admin.example.test/path','https://admin.example.test/?next=x']) {
  env.STOREFRONT_ADMIN_ORIGIN=invalidOrigin;
  const invalidStatus=await get();assert.equal(invalidStatus.status,200);assert.equal((await invalidStatus.json()).onboardingSupported,false);
  assert.equal((await post({action:'create',country:'MX'})).status,503);assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
}
env.STOREFRONT_ADMIN_ORIGIN='https://admin.example.test';
let response=await get();assert.equal(response.status,200);let status=await response.json();
assert.equal(status.connected,false);assert.equal(status.onboardingSupported,true);assert.equal(status.configurationReady,false);assert.equal(status.activationSupported,false);
assert.deepEqual(writes,[]);assert.deepEqual(requests,[]); // GET on an unbound brand has no mutation or Stripe call.
for(const who of ['unauthenticated','unauthorized']){identity=who;assert.equal((await post({action:'create',country:'MX'})).status,who==='unauthenticated'?401:403);}identity='allowed';
assert.equal((await get('foreign-denied')).status,403);assert.equal((await post({action:'create',country:'MX'},'foreign-denied')).status,403);
const otherStatus=await get('foreign');assert.equal(otherStatus.status,200);assert.equal((await otherStatus.json()).onboardingSupported,false);
for(const action of [{action:'create',country:'MX'},{action:'onboard'},{action:'sync'}]) {
  assert.equal((await post(action,'foreign')).status,503); // Valid role, brand outside allowlist.
  assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
}
permissionDenied=true;assert.equal((await post({action:'create',country:'MX'})).status,403);permissionDenied=false;
adminDenied=true;assert.equal((await post({action:'create',country:'MX'})).status,403);adminDenied=false;
posMode='FOOD';assert.equal((await post({action:'create',country:'MX'})).status,409);posMode='RETAIL';
assert.deepEqual(writes,[]);assert.deepEqual(requests,[]);
response=await post({action:'create',country:'MX'});assert.equal(response.status,200);assert.equal(rows.get('brand').active,false);
response=await get();status=await response.json();assert.equal(status.connected,true);assert.equal(status.onboardingSupported,true);assert.equal(status.configurationReady,false);assert.equal(status.active,false);
assert.ok(requests.includes('stripe.retrieve'));assert.equal(writes.includes('store_payment_sync_m9'),false); // GET is read-only, even bound.
env.STOREFRONT_ADMIN_ORIGIN='http://evil.example.test';
const beforeInvalidOnboardWrites=writes.length,beforeInvalidOnboardRequests=requests.length;
assert.equal((await post({action:'onboard'})).status,503);assert.equal(writes.length,beforeInvalidOnboardWrites);assert.equal(requests.length,beforeInvalidOnboardRequests);
env.STOREFRONT_ADMIN_ORIGIN='https://admin.example.test';
response=await post({action:'onboard'});assert.equal(response.status,200);assert.match((await response.json()).url,/^https:\/\/connect\.stripe\.com\//);assert.equal(rows.get('brand').active,false);
const beforeActivateWrites=writes.length,beforeActivateRequests=requests.length;
response=await post({action:'activate'});assert.equal(response.status,503);assert.equal(rows.get('brand').active,false);assert.equal(writes.length,beforeActivateWrites);assert.equal(requests.length,beforeActivateRequests); // No partial sync on failed activate.

const checkoutDeps={'./checkout-server':{checkoutStore:()=>{throw Error('Checkout DB must stay untouched');},stripePayments:()=>{throw Error('Checkout Stripe must stay untouched');},storeStripeRuntime:()=>runtime.storeStripeRuntime(env)},'../../../packages/own-storefront/stripe-runtime':runtime};
const availability=load('apps/magenta-storefront/lib/payment-availability.ts',checkoutDeps,env);
assert.equal((await availability.paymentAvailability('brand')).ready,false);
const webhook=load('apps/magenta-storefront/lib/payment-webhook.ts',checkoutDeps,env);
assert.equal((await webhook.paymentWebhook(new Request('https://store.example.test/api',{method:'POST',headers:{'stripe-signature':'synthetic'},body:'{}'}),true)).status,400);
const checkout=load('apps/magenta-storefront/lib/checkout-server.ts',{
  'server-only':{},stripe:StripeMock,'@supabase/supabase-js':{createClient:()=>{throw Error('Checkout DB must stay untouched');}},
  'node:crypto':{createHash:()=>{throw Error('Checkout hash must stay untouched');}},
  './payment-availability':{paymentAvailability:availability.paymentAvailability},'../../../packages/own-storefront/stripe-runtime':runtime
},env);
await assert.rejects(()=>checkout.payOrder({status:'PENDING',payment_method:'STRIPE',expires_at:new Date(Date.now()+60000).toISOString()}),/STORE_LIVE_RELEASE_NOT_APPROVED/);

async function checkMount(marker='') {
  const slots=[],effects=[],calls=[];let cursor=0,tree,url='https://admin.example.test/brand/fixture/pos/online-store'+marker;
  const react={useState:init=>{const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return [slots[i],v=>slots[i]=typeof v==='function'?v(slots[i]):v];},useRef:init=>{const i=cursor++;return slots[i]??(slots[i]={current:init});},useCallback:f=>f,useEffect:f=>effects.push(f)};
  const window={location:{get href(){return url;},assign:()=>{throw Error('Unexpected automatic navigation');}},history:{replaceState:(_a,_b,value)=>{url='https://admin.example.test'+value;}}};
  const fetch=async(_url,options)=>{const body=options.body?JSON.parse(options.body):null;calls.push(body?.action??'GET');return {ok:true,json:async()=>({mode:'live',connected:true,active:false,chargesEnabled:true,payoutsEnabled:true,detailsSubmitted:true,configurationReady:false,onboardingSupported:true,onboardingIsolated:true})};};
  const ui=load('src/app/brand/[brandSlug]/pos/online-store/payment-onboarding.tsx',{'react':react,'react/jsx-runtime':require('react/jsx-runtime'),'../../../../../../packages/own-storefront/settings-presentation':{countryCodes:['MX'],countryName:()=> 'Mexico'}},env,{window,fetch});
  function render(){cursor=0;effects.length=0;tree=ui.PaymentOnboarding({brandSlug:'fixture',dirty:false});}
  function nodes(n,out=[]){if(Array.isArray(n)){n.forEach(x=>nodes(x,out));return out;}if(!n||typeof n!=='object')return out;out.push(n);nodes(n.props?.children,out);return out;}
  render();effects[0]();for(let i=0;i<100;i++)await Promise.resolve();render();
  assert.deepEqual(calls,['GET'],'Mount/return must not trigger automatic sync, onboarding or other mutations');
  const resume=nodes(tree).find(n=>n.type==='button'&&n.props.children==='Completar configuración');assert.ok(resume);assert.equal(resume.props.disabled,false);
  const activate=nodes(tree).find(n=>n.type==='button'&&n.props.children==='Habilitar cuenta para la tienda');assert.ok(activate);assert.equal(activate.props.disabled,true);
}
await checkMount();await checkMount('?connect=return');await checkMount('?connect=refresh');
console.log('PASS LIVE onboarding isolation: production-only opt-in, no writes on GET/mount, trusted origin, brand/RBAC, account creation and link simulated, no automatic activation, checkout/webhook blocked while LIVE is false. No network or charge.');
