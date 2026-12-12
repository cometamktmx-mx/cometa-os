// Actual payments handler; all authorization, database and Stripe transport are synthetic.
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';
class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const env={STOREFRONT_ONBOARDING_SINGLE_ATTEMPT_BRANDS:'fixture'},account={id:'acct_fixture',metadata:{store_brand_id:'brand',store_mode:'test'}};
const row={brand_id:'brand',mode:'test',stripe_account_id:null,request_key:'11111111-1111-4111-8111-111111111111',country:'MX'};
let exists=false,hold=true,bindFailure=false,providerFailure=false,providerCalls=0,optionsSeen=[],claimCalls=0,legacyCalls=0,runtimeMode='test';
const context={brand:{id:'brand',slug:'fixture'},user:{userId:'actor'},admin:{rpc:async(name)=>{
 if(name==='store_payment_claim_once_v1'){claimCalls++;const claimed=!exists;exists=true;return {data:{claimed,binding:{...row}}};}
 if(name==='store_payment_bind_m9'){if(bindFailure)return {error:{message:'fixture'}};row.stripe_account_id=account.id;return {data:{}};}
 if(name==='store_payment_prepare_m9'){legacyCalls++;return {data:{...row,request_started_at:new Date().toISOString()}};}
 throw Error(name);
}}};
const guard=async()=>context;
const policyModule={exports:{}};const policyDeps={'server-only':{},stripe:class{},'./server':{PosApiError:ApiError},'../comu/magenta-preview-isolation':{},'../comu/magenta-preview-api':{},'../../../packages/own-storefront/stripe-runtime':{storeExplicitPurchaseHold:()=>hold}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/pos/store-payments.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{module:policyModule,exports:policyModule.exports,URL,process:{env},require:name=>{assert.ok(name in policyDeps,name);return policyDeps[name];}});
const deps={
 stripe:class{accounts={create:async(_payload,options)=>{providerCalls++;optionsSeen.push(options);if(providerFailure)throw Error('fixture');return account;}};},
 '@/lib/pos/mutation-access':{requirePosMutationAccess:guard},'@/lib/pos/access':{requirePosOperationalAccess:guard},'@/lib/pos/product-web':{assertWebAdministrator:()=>{}},
 '@/lib/pos/staff-server':{getPosMode:async()=> 'RETAIL',requireRetailPermission:async()=>{}},'@/lib/comu/magenta-preview-isolation':{isMagentaLaunchPreview:()=>false},
 '@/lib/pos/server':{getBrandSlugFromUrl:()=> 'fixture',handlePosError:e=>Response.json({code:e.code},{status:e.status??500}),PosApiError:ApiError},
 '@/lib/pos/store-payments':{storeSingleAttemptCreationPolicy:policyModule.exports.storeSingleAttemptCreationPolicy,requireStoreOnboardingOrigin:()=>new URL('https://fixture.test'),requireStoreOnboardingRuntime:()=>({key:'sk_test_fixture',mode:runtimeMode}),requireStoreStripeRuntime:()=>({key:'sk_test_fixture',mode:'test'}),storePaymentState:async()=>({}),syncStorePayment:async()=>({}),previewTestActivationWindow:()=>false,previewTestBindingVisible:()=>false},
 '../../../../../../packages/own-storefront/stripe-runtime':{storeExplicitPurchaseHold:()=>hold,storePurchasesBlocked:()=>true,assertStoreAccount:a=>assert.equal(a.id,account.id),hasStoreConnectWebhook:()=>false},
};
const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/api/pos/online-store/payments/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{module,exports:module.exports,Request,Response,URL,Date,process:{env},require:name=>{assert.ok(name in deps,name);return deps[name];}});
const post=()=>module.exports.POST(new Request('https://fixture.test/api?brandSlug=fixture',{method:'POST',body:JSON.stringify({action:'create',country:'MX'})}));
hold=false;assert.equal((await post()).status,503);assert.equal(claimCalls,0);hold=true;
// Two concurrent callers: only the atomic claimant can contact Stripe.
let replies=await Promise.all([post(),post()]);assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);assert.equal(providerCalls,1);assert.equal(optionsSeen[0].maxNetworkRetries,0);assert.equal(row.stripe_account_id,account.id);
assert.equal((await post()).status,200);assert.equal(providerCalls,1,'bound account must be reused');
// The response may be lost after the provider accepted or before bind; never retry automatically.
row.stripe_account_id=null;exists=false;providerFailure=true;assert.equal((await post()).status,503);providerFailure=false;assert.equal((await post()).status,409);assert.equal(providerCalls,2);
row.stripe_account_id=null;exists=false;bindFailure=true;assert.equal((await post()).status,503);bindFailure=false;assert.equal((await post()).status,409);assert.equal(providerCalls,3);
for(const [field,bad] of [['brand_id','other-brand'],['mode','live'],['country','US'],['request_key','not-a-uuid'],['stripe_account_id','acct_wrong!']]){row.stripe_account_id=null;exists=false;const original=row[field];row[field]=bad;assert.equal((await post()).status,503,`reject invalid ${field} from RPC`);assert.equal(providerCalls,3,'malformed or foreign row never reaches Stripe');row[field]=original;}
env.STOREFRONT_ONBOARDING_SINGLE_ATTEMPT_BRANDS='another';exists=false;row.stripe_account_id=account.id;assert.equal((await post()).status,200);assert.equal(legacyCalls,1,'non-opted brand preserves the previous route');
context.brand.slug='magenta-fitwear';runtimeMode='live';assert.equal((await post()).status,503,'Magenta LIVE must never fall back when its opt-in is missing');assert.equal(legacyCalls,1);assert.equal(providerCalls,3);
console.log('PASS synthetic handler: one claimant, no provider retry, ambiguous result and bind failure require reconciliation; other brand unchanged.');
