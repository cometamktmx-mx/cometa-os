// Real parsers/handler; authentication and transport are simulated, no network.
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const fakeEnv={};const require=createRequire(import.meta.url),load=(file,deps={})=>{const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:m,exports:m.exports,URL,Response,Request,process:{env:fakeEnv},require:n=>deps[n]??require(n)});return m.exports;};
const product=load('packages/own-storefront/product-contract.ts'),contract=load('packages/own-storefront/operations-contract.ts',{'./product-contract':product});
const id='11111111-1111-4111-8111-111111111111',doc={...contract.emptyStoreSettings(),name:'Fixture',locationId:id};
assert.equal(contract.parseStoreSettings(doc).name,'Fixture');
const formatted={...doc,whatsapp:'+52 (55) 0000-0000',payments:{stripe:false,whatsapp:true},tiers:[{productId:'',minQuantity:3,mode:'PERCENT_OFF',value:10}]};
assert.equal(contract.parseStoreSettings(formatted).whatsapp,'525500000000');assert.equal(formatted.whatsapp,'+52 (55) 0000-0000');
try{contract.parseStoreSettings({...formatted,whatsapp:'',tiers:[{productId:'',minQuantity:0,mode:'PERCENT_OFF',value:100}]});assert.fail('validation expected');}catch(e){assert.ok(e instanceof contract.StoreSettingsValidationError);assert.ok(e.fields.whatsapp);assert.ok(e.fields['tiers.0.minQuantity']);assert.ok(e.fields['tiers.0.value']);}
for(const bad of [{...doc,locationId:'bad'},{...doc,secret:'bad'},{...doc,recipients:['bad']},{...doc,payments:{stripe:false,whatsapp:true}},{...doc,shipping:{...doc.shipping,enabled:true,postalPrefixes:[]}},{...doc,tiers:[{productId:'',minQuantity:2,mode:'PERCENT_OFF',value:100}]}])assert.throws(()=>contract.parseStoreSettings(bad));
const futureCarrierDoc={...doc,shipping:{...doc.shipping,enabled:true,postalPrefixes:[],feeCents:987,freeFromCents:1234}};
assert.throws(()=>contract.parseStoreSettings(futureCarrierDoc));
class ApiError extends Error{constructor(status,code,message,details){super(message);this.status=status;this.code=code;this.details=details;}}
let denied=0,calls=0,error=null,lastRpc='',lastArgs=null,brandId=id,shippingState=null,currentSettings=null;const guard=async({brandSlug})=>{if(denied)throw new ApiError(denied,'DENIED','Denied');if(!['fixture','magenta-fitwear','magenta-preview'].includes(brandSlug))throw new ApiError(403,'DENIED','Foreign');return {user:{userId:id,isAdmin:true},brand:{id:brandId,slug:brandSlug},admin:{rpc:async(name,args)=>{if(name==='store_notification_list_m7'&&brandSlug!=='fixture')return shippingState??{data:{},error:null};lastRpc=name;lastArgs=args;calls++;return {data:{revision:1},error};},from:()=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:currentSettings,error:null})};return q;}}};};
let paymentState=null;
// GET metadata transport: profile reads must be limited to authorized recipient IDs.
const foreignId='22222222-2222-4222-8222-222222222222';let profileIds=[],profileFailure=false;
const settingsGuard=async args=>{const c=await guard(args);c.admin.from=table=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,in:(column,ids)=>{if(table==='user_profiles'){assert.equal(column,'user_id');profileIds=ids;}return q;},maybeSingle:()=>q,then:resolve=>resolve(table==='user_profiles'?{data:[{user_id:id,email:'owner@example.test',full_name:'Responsable de pruebas'}],error:profileFailure?{message:'PRIVATE'}:null}:table==='user_brand_access'?{data:[{user_id:id,access_role:'owner'}],error:null}:table==='store_settings'?{data:{revision:1,document:doc},error:null}:{data:[],error:null})};return q;};return c;};
const stripeRuntime=load('packages/own-storefront/stripe-runtime.ts'),capability=load('src/lib/pos/quoted-shipping-capability.ts');
const route=load('src/app/api/pos/online-store/operations/route.ts',{'../../../../../../packages/own-storefront/stripe-runtime':stripeRuntime,'@/lib/pos/quoted-shipping-capability':capability,'@/lib/pos/carrier-context-access':{carrierContextEnabled:()=>false},'@/lib/pos/order-carrier':{readOrderCarrierSelection:async()=>null},'@/lib/pos/store-payments':{storePaymentState:async()=>{if(paymentState)return paymentState;throw Error('TEST_UNCONFIGURED');}},'@/lib/pos/order-presentation':{presentOrderItems:async(c,items)=>items},'@/lib/pos/access':{requirePosOperationalAccess:settingsGuard},'@/lib/pos/mutation-access':{requirePosMutationAccess:guard},'@/lib/pos/product-web':{assertWebAdministrator:()=>{}},'@/lib/pos/staff-server':{getPosMode:async()=>'RETAIL',requireRetailPermission:async()=>{}},'@/lib/pos/server':{PosApiError:ApiError,getBrandSlugFromUrl:r=>new URL(r.url).searchParams.get('brandSlug'),uuidValue:v=>{if(!product.uuidPattern.test(v))throw new ApiError(400,'INVALID','UUID');return v;},handlePosError:e=>Response.json({error:e.message,code:e.code},{status:e.status??500})},'../../../../../../packages/own-storefront/operations-contract':contract,'../../../../../../packages/own-storefront/refund-summary':{summarizeRefunds:()=>({state:'unknown'}),unknownRefundSummary:()=>({state:'unknown'})},'../../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false}});
const post=(body,brand='fixture')=>route.POST(new Request('http://local/api?brandSlug='+brand,{method:'POST',body:JSON.stringify(body)}));
for(const status of [401,403]){denied=status;assert.equal((await post({})).status,status);}denied=0;assert.equal((await post({},'foreign')).status,403);assert.equal(calls,0);
for(const body of [{action:'settings',document:doc,revision:-1},{action:'settings',document:{...doc,locationId:'x'},revision:0},{action:'settings',document:futureCarrierDoc,revision:0,carrierQuotesOnly:true},{action:'settings',document:futureCarrierDoc,revision:0},{action:'SHIP',order:id,revision:0,tracking:3},{action:'PAID',order:id,revision:0}])assert.equal((await post(body)).status,400);
assert.equal(calls,0);for(const brand of ['magenta-fitwear','magenta-preview']){const disabled=await post({action:'settings',document:formatted,revision:0},brand);assert.equal(disabled.status,409);assert.match((await disabled.json()).error,/WhatsApp/);}assert.equal(calls,0);assert.equal((await post({action:'settings',document:doc,revision:0})).status,200);
const stripeMissing=await post({action:'settings',document:{...doc,payments:{stripe:true,whatsapp:false}},revision:1});assert.equal(stripeMissing.status,409);assert.equal(calls,1);
error={message:'POS_WEB_CONFLICT'};assert.equal((await post({action:'CANCEL',order:id,revision:0})).status,409);
error={message:'PRIVATE_DATABASE_DETAIL'};const failure=await post({action:'CANCEL',order:id,revision:0});assert.equal(failure.status,503);assert.equal((await failure.text()).includes('PRIVATE_DATABASE_DETAIL'),false);
error=null;
for(const status of [401,403]){denied=status;assert.equal((await route.GET(new Request('http://local/api?brandSlug=fixture&view=notifications&includeRead=1'))).status,status);}denied=0;
assert.equal((await route.GET(new Request('http://local/api?brandSlug=foreign&view=notifications&includeRead=1'))).status,403);
assert.equal((await route.GET(new Request('http://local/api?brandSlug=fixture&view=notifications&includeRead=1'))).status,200);assert.equal(lastRpc,'store_notification_history_m8');
assert.equal((await route.GET(new Request('http://local/api?brandSlug=fixture&view=notifications'))).status,200);assert.equal(lastRpc,'store_notification_list_m7');
console.log('PASS operations parser/actual API: auth, foreign brand, bounded settings, invalid actions, missing Stripe test, conflict and safe errors. Auth/transport simulated.');

paymentState={mode:'test',runtime:{mode:'test',live:false},configurationReady:true,ready:false,account:null,binding:{active:true,stripe_account_id:'acct_revoked'}};
const beforeRevoked=calls;assert.equal((await post({action:'settings',document:{...doc,payments:{stripe:true,whatsapp:false}},revision:1})).status,409);assert.equal(calls,beforeRevoked);console.log('PASS revoked connected account cannot silently fall back to platform on settings save.');

const metadata=await route.GET(new Request('http://local/api?brandSlug=fixture'));assert.equal(metadata.status,200);const details=await metadata.json();assert.deepEqual(Array.from(profileIds),[id]);assert.ok(!profileIds.includes(foreignId));assert.equal(details.recipientDetails[0].name,'Responsable de pruebas');assert.equal(details.recipientDetails[0].email,'owner@example.test');assert.equal(details.recipientDetails[0].role,'owner');profileFailure=true;const unavailable=await route.GET(new Request('http://local/api?brandSlug=fixture'));assert.equal(unavailable.status,503);assert.equal((await unavailable.text()).includes('PRIVATE'),false);console.log('PASS recipient identities scoped to authorized brand membership; safe profile lookup failure.');
profileFailure=false;paymentState={mode:'live',runtime:{mode:'live',live:true},configurationReady:false,onboardingSupported:true,ready:false,account:null,binding:null};
const onboardingMeta=await route.GET(new Request('http://local/api?brandSlug=fixture'));assert.equal(onboardingMeta.status,200);const onboardingPayment=(await onboardingMeta.json()).payment;assert.equal(onboardingPayment.onboardingSupported,true);assert.equal(onboardingPayment.status,'NOT_CONFIGURED');assert.equal(onboardingPayment.account,null);
const beforeOnboardingOnlySave=calls;assert.equal((await post({action:'settings',document:{...doc,payments:{stripe:true,whatsapp:false}},revision:1})).status,409);assert.equal(calls,beforeOnboardingOnlySave);console.log('PASS onboarding-only operations status does not enable card payments.');
// The Magenta launch restriction does not disable an unrelated brand's existing setting.
const otherTenant=await post({action:'settings',document:formatted,revision:2});assert.equal(otherTenant.status,200);console.log('PASS WhatsApp release restriction is scoped to Magenta and its isolated test brand.');

// Quoted mode is established by the server for the exact brand identity; it
// cannot be supplied by the caller. Legacy fields must remain unchanged.
const previewId='e3e98412-4ece-4cea-bd92-377ebc68a4e7';brandId=previewId;
const quoted={...doc,shipping:{...doc.shipping,enabled:true}};
assert.throws(()=>contract.parseStoreSettings(quoted));
assert.equal(contract.parseStoreSettings(quoted,{quotedShipping:true}).shipping.postalPrefixes.length,0);
assert.throws(()=>contract.parseStoreSettings({...quoted,shipping:{...quoted.shipping,postalPrefixes:['???']}},{quotedShipping:true}));
currentSettings={revision:3,document:doc};shippingState={data:{shippingCapability:{brandId:previewId,mode:'QUOTED'}},error:null};
let quotedBefore=calls;assert.equal((await post({action:'settings',document:quoted,revision:3},'magenta-preview')).status,200);assert.equal(calls,quotedBefore+1);assert.equal(lastRpc,'store_settings_save_m7');
for(const shipping of [{...quoted.shipping,country:'US'},{...quoted.shipping,postalPrefixes:['06']},{...quoted.shipping,feeCents:1},{...quoted.shipping,freeFromCents:1},{...quoted.shipping,minDays:2},{...quoted.shipping,maxDays:6}])assert.notEqual((await post({action:'settings',document:{...quoted,shipping},revision:3},'magenta-preview')).status,200);
assert.equal((await post({action:'settings',document:quoted,revision:2},'magenta-preview')).status,409);
assert.equal((await post({action:'settings',document:quoted,revision:3,shippingCapability:'QUOTED'},'magenta-preview')).status,400);
assert.equal((await post({action:'settings',document:{...quoted,shipping:{...quoted.shipping,quotedShipping:true}},revision:3},'magenta-preview')).status,400);
for(const state of [{data:null,error:null},{data:{},error:null},{data:{shippingCapability:{brandId:foreignId,mode:'QUOTED'}},error:null},{data:null,error:{message:'PRIVATE'}}]){
 shippingState=state;quotedBefore=calls;const response=await post({action:'settings',document:{...quoted,shipping:{...quoted.shipping,postalPrefixes:['06']}},revision:3},'magenta-preview');assert.equal(response.status,409);assert.match((await response.json()).error,/protección de envíos cotizados/);assert.equal(calls,quotedBefore);
}
brandId=foreignId;shippingState={data:{shippingCapability:{brandId:foreignId,mode:'QUOTED'}},error:null};assert.equal((await post({action:'settings',document:quoted,revision:3},'magenta-preview')).status,409);
brandId=id;assert.equal((await post({action:'settings',document:{...doc,shipping:{...doc.shipping,enabled:true,postalPrefixes:['06']}},revision:3},'fixture')).status,200,'unrelated brand retains legacy settings');
console.log('PASS quoted settings: matching RPC, preserved fields, manipulated payload, missing guard and unrelated brand; DB/auth simulated.');

// The protective operation sends only identity and revision to the server;
// the RPC alone obtains the saved document and the account under its locks.
brandId='e3e98412-4ece-4cea-bd92-377ebc68a4e7';
Object.assign(fakeEnv,{NEXT_PUBLIC_SUPABASE_URL:'https://ephmrsjnpkcgddulvckj.supabase.co',VERCEL_ENV:'preview',VERCEL_PROJECT_ID:'prj_ecEVtItINKExbKMjTCfterMj1tJy',VERCEL_GIT_COMMIT_REF:'fix/magenta-launch-preview',STOREFRONT_PURCHASE_BLOCKED_BRANDS:'magenta-preview'});
const beforeClose=calls,close=await post({action:'closeShipping',revision:7},'magenta-preview');
assert.equal(close.status,200);assert.equal(calls,beforeClose+1);assert.equal(lastRpc,'store_shipping_disable_preview_v1');
assert.deepEqual(JSON.parse(JSON.stringify(lastArgs)),{p_brand:'magenta-preview',p_actor:id,p_revision:7});
const beforeReject=calls;
for(const body of [{action:'closeShipping',revision:-1},{action:'closeShipping',revision:2147483647},{action:'closeShipping',revision:7,document:doc},{action:'closeShipping',revision:7,protective:true}])assert.notEqual((await post(body,'magenta-preview')).status,200);
assert.equal(calls,beforeReject);
for(const status of [401,403]){denied=status;assert.equal((await post({action:'closeShipping',revision:7},'magenta-preview')).status,status);}denied=0;
for(const [field,bad] of [['NEXT_PUBLIC_SUPABASE_URL','https://other.invalid'],['VERCEL_ENV','production'],['VERCEL_PROJECT_ID','other'],['VERCEL_GIT_COMMIT_REF','other'],['STOREFRONT_PURCHASE_BLOCKED_BRANDS','other']]){
 const saved=fakeEnv[field];fakeEnv[field]=bad;assert.equal((await post({action:'closeShipping',revision:7},'magenta-preview')).status,403);fakeEnv[field]=saved;
}
brandId=foreignId;assert.equal((await post({action:'closeShipping',revision:7},'magenta-preview')).status,403);brandId='e3e98412-4ece-4cea-bd92-377ebc68a4e7';
assert.equal((await post({action:'closeShipping',revision:7},'magenta-fitwear')).status,403);
for(const [message,status,code] of [['STORE_CONNECT_ACCOUNT_MISMATCH PRIVATE',409,'POS_WEB_CONFLICT'],['POS_VALIDATION_ERROR PRIVATE',400,'POS_VALIDATION_ERROR'],['POS_WEB_CONFLICT PRIVATE',409,'POS_WEB_CONFLICT'],['STORE_PROTECTIVE_CLOSE_MISMATCH PRIVATE',503,'POS_WEB_SAVE_FAILED'],['PRIVATE_DATABASE_DETAIL',503,'POS_WEB_SAVE_FAILED']]){
 error={message};const response=await post({action:'closeShipping',revision:7},'magenta-preview');assert.equal(response.status,status);const body=await response.json();assert.equal(body.code,code);assert.equal(JSON.stringify(body).includes('PRIVATE'),false);
}
error=null;console.log('PASS scoped protective close: actor, revision, brand, environment, hold and safe errors; RPC and auth simulated.');
