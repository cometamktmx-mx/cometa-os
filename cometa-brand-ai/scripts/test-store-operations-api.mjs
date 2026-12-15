// Real parsers/handler; authentication and transport are simulated, no network.
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const fakeEnv={};const require=createRequire(import.meta.url),load=(file,deps={})=>{const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:m,exports:m.exports,URL,Response,Request,process:{env:fakeEnv},require:n=>deps[n]??require(n)});return m.exports;};
const product=load('packages/own-storefront/product-contract.ts'),contract=load('packages/own-storefront/operations-contract.ts',{'./product-contract':product}),orderPresentation=load('packages/own-storefront/order-presentation.ts'),capability=load('src/lib/pos/quoted-shipping-capability.ts'),stripeRuntime=load('packages/own-storefront/stripe-runtime.ts');
const id='11111111-1111-4111-8111-111111111111',doc={...contract.emptyStoreSettings(),name:'Fixture',locationId:id};
assert.equal(contract.parseStoreSettings(doc).name,'Fixture');
const formatted={...doc,whatsapp:'+52 (55) 0000-0000',payments:{stripe:false,whatsapp:true},tiers:[{productId:'',minQuantity:3,mode:'PERCENT_OFF',value:10}]};
assert.equal(contract.parseStoreSettings(formatted).whatsapp,'525500000000');assert.equal(formatted.whatsapp,'+52 (55) 0000-0000');
try{contract.parseStoreSettings({...formatted,whatsapp:'',tiers:[{productId:'',minQuantity:0,mode:'PERCENT_OFF',value:100}]});assert.fail('validation expected');}catch(e){assert.ok(e instanceof contract.StoreSettingsValidationError);assert.ok(e.fields.whatsapp);assert.ok(e.fields['tiers.0.minQuantity']);assert.ok(e.fields['tiers.0.value']);}
for(const bad of [{...doc,locationId:'bad'},{...doc,secret:'bad'},{...doc,recipients:['bad']},{...doc,payments:{stripe:false,whatsapp:true}},{...doc,shipping:{...doc.shipping,enabled:true,postalPrefixes:[]}},{...doc,tiers:[{productId:'',minQuantity:2,mode:'PERCENT_OFF',value:100}]}])assert.throws(()=>contract.parseStoreSettings(bad));
const futureCarrierDoc={...doc,shipping:{...doc.shipping,enabled:true,postalPrefixes:[],feeCents:987,freeFromCents:1234}};
assert.throws(()=>contract.parseStoreSettings(futureCarrierDoc));
assert.equal(contract.parseStoreSettings(futureCarrierDoc,{quotedShipping:true}).shipping.postalPrefixes.length,0);
assert.throws(()=>contract.parseStoreSettings({...futureCarrierDoc,shipping:{...futureCarrierDoc.shipping,postalPrefixes:['???']}},{quotedShipping:true}));
class ApiError extends Error{constructor(status,code,message,details){super(message);this.status=status;this.code=code;this.details=details;}}
let denied=0,calls=0,error=null,lastRpc='',lastArgs=null,shippingState=null,currentSettings=null,brandId=id,reconcileResponse={data:{outcome:'FENCED',revision:8},error:null};
let scopedResponse=null, scopedError=null;
let operatorSession={id,locationId:null,staff:{id,locationId:null}},deviceContext=null;
const guard=async({brandSlug})=>{if(denied)throw new ApiError(denied,'DENIED','Denied');if(!['fixture','magenta-fitwear','magenta-preview'].includes(brandSlug))throw new ApiError(403,'DENIED','Foreign');return {user:{userId:id,authSessionId:id,isAdmin:true},brand:{id:brandId,slug:brandSlug},device:deviceContext,admin:{rpc:async(name,args)=>{lastRpc=name;lastArgs=args;if(name==='store_settings_reconcile_fence_v1'){calls++;return reconcileResponse;}if(name.startsWith('store_location_')){calls++;return {data:scopedResponse,error:scopedError};}if(name==='store_notification_list_m7'&&brandSlug!=='fixture')return shippingState??{data:{},error:null};calls++;return {data:{revision:1},error};},from:()=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:currentSettings,error:null})};return q;}}};};
let paymentState=null;
// GET metadata transport: profile reads must be limited to authorized recipient IDs.
const foreignId='22222222-2222-4222-8222-222222222222';let profileIds=[],profileFailure=false;
let listMode=false,listOps=[],listCount=60,listError=null,fixtureRows=null;
const settingsGuard=async args=>{const c=await guard(args);c.admin.from=table=>{if(table==='store_orders'&&listMode){
 const predicates=[];let bounds=null;
 const q={then:resolve=>{
  if(fixtureRows===null)return resolve({data:[],count:listCount,error:listError});
  const matching=fixtureRows.filter(row=>predicates.every(p=>p(row)));
  return resolve({data:bounds?matching.slice(bounds[0],bounds[1]+1):matching,count:matching.length,error:listError});
 }};
 for(const name of ['select','eq','in','gte','lte','ilike','order','range','limit'])q[name]=(...values)=>{
  listOps.push([name,...values]);
  if(fixtureRows!==null&&name==='eq')predicates.push(row=>row[values[0]]===values[1]);
  if(fixtureRows!==null&&name==='in')predicates.push(row=>values[1].includes(row[values[0]]));
  if(name==='range')bounds=values;
  return q;
 };
 return q;
 }const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,in:(column,ids)=>{if(table==='user_profiles'){assert.equal(column,'user_id');profileIds=ids;}return q;},maybeSingle:()=>q,then:resolve=>resolve(table==='user_profiles'?{data:[{user_id:id,email:'owner@example.test',full_name:'Responsable de pruebas'}],error:profileFailure?{message:'PRIVATE'}:null}:table==='user_brand_access'?{data:[{user_id:id,access_role:'owner'}],error:null}:table==='store_settings'?{data:{revision:1,document:doc},error:null}:{data:[],error:null})};return q;};return c;};
const carrier=load('packages/own-storefront/order-carrier.ts');const refunds={summarizeRefunds:()=>({state:'unknown'}),unknownRefundSummary:()=>({state:'unknown'})};const scopedProjection=load('src/lib/pos/scoped-store-order.ts',{'server-only':{},'../../../packages/own-storefront/order-carrier':carrier,'../../../packages/own-storefront/refund-summary':refunds});
const bell=load('packages/own-storefront/store-bell.ts');
const route=load('src/app/api/pos/online-store/operations/route.ts',{'../../../../../../packages/own-storefront/store-bell':bell,'@/lib/pos/scoped-store-order':scopedProjection,'@/lib/pos/quoted-shipping-capability':capability,'@/lib/pos/carrier-context-access':{carrierContextEnabled:()=>false},'@/lib/pos/order-carrier':{readOrderCarrierSelection:async()=>null},'@/lib/pos/store-payments':{storePaymentState:async()=>{if(paymentState)return paymentState;throw Error('TEST_UNCONFIGURED');}},'@/lib/pos/order-presentation':{presentOrderItems:async(c,items)=>items},'@/lib/pos/access':{requirePosOperationalAccess:settingsGuard},'@/lib/pos/mutation-access':{requirePosMutationAccess:guard},'@/lib/pos/product-web':{assertWebAdministrator:()=>{}},'@/lib/pos/staff-server':{getPosMode:async()=>'RETAIL',requireRetailPermission:async()=>operatorSession},'@/lib/pos/server':{PosApiError:ApiError,getBrandSlugFromUrl:r=>new URL(r.url).searchParams.get('brandSlug'),uuidValue:v=>{if(!product.uuidPattern.test(v))throw new ApiError(400,'INVALID','UUID');return v;},handlePosError:e=>Response.json({error:e.message,code:e.code,details:e.details??null},{status:e.status??500})},'../../../../../../packages/own-storefront/operations-contract':contract,'../../../../../../packages/own-storefront/order-presentation':orderPresentation,'../../../../../../packages/own-storefront/stripe-runtime':stripeRuntime,'../../../../../../packages/own-storefront/refund-summary':{summarizeRefunds:()=>({state:'unknown'}),unknownRefundSummary:()=>({state:'unknown'})},'../../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false}});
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
assert.equal('settingsActor' in details,false,'other brands keep their response contract');profileFailure=false;
const actorStaff='22222222-2222-4222-8222-222222222222',actorSession='33333333-3333-4333-8333-333333333333',actorDevice='44444444-4444-4444-8444-444444444444';operatorSession={id:actorSession,locationId:id,staff:{id:actorStaff,locationId:id}};deviceContext={id:actorDevice,locationId:id};
const scopedMetadata=await route.GET(new Request('http://local/api?brandSlug=magenta-preview'));assert.equal(scopedMetadata.status,200);assert.deepEqual((await scopedMetadata.json()).settingsActor,{brand:'magenta-preview',host:id,session:actorSession,staff:actorStaff,staffLocation:id,location:id,device:actorDevice});operatorSession={id,locationId:null,staff:{id,locationId:null}};deviceContext=null;
console.log('PASS settings actor comes from the server-authorized context; other tenants unchanged.');
profileFailure=false;paymentState={mode:'live',runtime:{mode:'live',live:true},configurationReady:false,onboardingSupported:true,ready:false,account:null,binding:null};
const onboardingMeta=await route.GET(new Request('http://local/api?brandSlug=fixture'));assert.equal(onboardingMeta.status,200);const onboardingPayment=(await onboardingMeta.json()).payment;assert.equal(onboardingPayment.onboardingSupported,true);assert.equal(onboardingPayment.status,'NOT_CONFIGURED');assert.equal(onboardingPayment.account,null);
const beforeOnboardingOnlySave=calls;assert.equal((await post({action:'settings',document:{...doc,payments:{stripe:true,whatsapp:false}},revision:1})).status,409);assert.equal(calls,beforeOnboardingOnlySave);console.log('PASS onboarding-only operations status does not enable card payments.');
// The Magenta launch restriction does not disable an unrelated brand's existing setting.
const otherTenant=await post({action:'settings',document:formatted,revision:2});assert.equal(otherTenant.status,200);console.log('PASS WhatsApp release restriction is scoped to Magenta and its isolated test brand.');

// Quoted mode is established again on the server using the authorized RPC,
// never a body flag; the database write guard is covered separately.
shippingState={data:{shippingCapability:{brandId:id,mode:'QUOTED'}},error:null};
currentSettings={revision:3,document:doc};
const quoted={...doc,shipping:{...doc.shipping,enabled:true}};
assert.equal((await post({action:'settings',document:quoted,revision:3},'magenta-preview')).status,200);
assert.equal((await post({action:'settings',document:{...quoted,shipping:{...quoted.shipping,feeCents:1}},revision:3},'magenta-preview')).status,409);
assert.equal((await post({action:'settings',document:{...quoted,shipping:{...quoted.shipping,country:'US'}},revision:3},'magenta-preview')).status,409);
assert.equal((await post({action:'settings',document:quoted,revision:2},'magenta-preview')).status,409);
assert.equal((await post({action:'settings',document:quoted,revision:3,shippingCapability:'QUOTED'},'magenta-preview')).status,400);
assert.equal((await post({action:'settings',document:{...quoted,shipping:{...quoted.shipping,quotedShipping:true}},revision:3},'magenta-preview')).status,400);
shippingState={data:{shippingCapability:{brandId:foreignId,mode:'QUOTED'}},error:null};
assert.notEqual((await post({action:'settings',document:quoted,revision:3},'magenta-preview')).status,200);
shippingState={data:null,error:{message:'PRIVATE'}};
const beforeUnavailable=calls,unknownGuard=await post({action:'settings',document:quoted,revision:3},'magenta-preview');
assert.equal(unknownGuard.status,409);assert.match((await unknownGuard.json()).error,/protección de envíos cotizados/);assert.equal(calls,beforeUnavailable);
assert.equal((await post({action:'settings',document:{...quoted,extra:'invalid'},revision:3},'magenta-preview')).status,409);assert.equal(calls,beforeUnavailable);
assert.notEqual((await post({action:'settings',document:{...quoted,shipping:{...quoted.shipping,postalPrefixes:['06']}},revision:3},'magenta-preview')).status,200);
assert.equal(await capability.readShippingMode({id,slug:'fixture'},()=>{throw Error('unexpected RPC');}),'LEGACY');
assert.equal(await capability.readShippingMode({id:'e3e98412-4ece-4cea-bd92-377ebc68a4e7',slug:'renamed'},()=>{throw Error('unexpected RPC');}),'UNAVAILABLE');
console.log('PASS quoted settings with mocked guard: empty prefixes, preserved legacy fields, forged mode, wrong brand, stale revision, and fail closed.');

// Only Preview's exact close request invokes the service-only atomic RPC.
// The caller cannot provide an account reference or an exception flag.
const previewId='e3e98412-4ece-4cea-bd92-377ebc68a4e7';brandId=previewId;
Object.assign(fakeEnv,{NEXT_PUBLIC_SUPABASE_URL:'https://ephmrsjnpkcgddulvckj.supabase.co',VERCEL_ENV:'preview',VERCEL_PROJECT_ID:'prj_ecEVtItINKExbKMjTCfterMj1tJy',VERCEL_GIT_COMMIT_REF:'fix/magenta-apertura-acotada-20261215',STOREFRONT_PURCHASE_BLOCKED_BRANDS:'magenta-preview'});
operatorSession={id:actorSession,locationId:id,staff:{id:actorStaff,locationId:id}};deviceContext={id:actorDevice,locationId:id};
const reconcileActor={brand:'magenta-preview',host:id,session:actorSession,staff:actorStaff,staffLocation:id,location:id,device:actorDevice};
const reconcileBody={action:'reconcileSettings',revision:7,actor:reconcileActor},beforeFence=calls;
const reconciled=await post(reconcileBody,'magenta-preview');assert.equal(reconciled.status,200);assert.deepEqual(await reconciled.json(),{result:{outcome:'FENCED',revision:8}});assert.equal(lastRpc,'store_settings_reconcile_fence_v1');assert.deepEqual(JSON.parse(JSON.stringify(lastArgs)),{p_brand:'magenta-preview',p_host:id,p_session:actorSession,p_device:actorDevice,p_auth_session:id,p_revision:7});
for(const body of [{...reconcileBody,actor:{...reconcileActor,staff:'55555555-5555-4555-8555-555555555555'}},{...reconcileBody,actor:{...reconcileActor,session:foreignId}},{...reconcileBody,actor:{...reconcileActor,location:foreignId}},{...reconcileBody,actor:{...reconcileActor,device:foreignId}},{...reconcileBody,actor:{...reconcileActor,extra:'forged'}},{...reconcileBody,revision:-1}])assert.notEqual((await post(body,'magenta-preview')).status,200);
assert.equal(calls,beforeFence+1,'client identity never authorizes an RPC');reconcileResponse={data:null,error:{message:'PRIVATE'}};assert.equal((await post(reconcileBody,'magenta-preview')).status,503,'missing fence fails closed');reconcileResponse={data:{outcome:'FENCED',revision:8},error:null};
operatorSession={id:actorSession,locationId:id,staff:{id:actorStaff,locationId:foreignId}};assert.equal((await post(reconcileBody,'magenta-preview')).status,403,'staff branch cannot diverge from session');operatorSession={id:actorSession,locationId:id,staff:{id:actorStaff,locationId:id}};
assert.equal((await post(reconcileBody,'magenta-fitwear')).status,403,'production brand is excluded');operatorSession={id,locationId:null,staff:{id,locationId:null}};deviceContext=null;
console.log('PASS explicit settings reconciliation requires live server actor, Preview hold and installed fence; failures remain closed.');
const enabled={...doc,shipping:{...doc.shipping,enabled:true,postalPrefixes:['06']},payments:{stripe:true,whatsapp:false}};
const closed={...enabled,shipping:{...enabled.shipping,enabled:false}};
currentSettings={revision:7,document:enabled};shippingState={data:null,error:{message:'UNAVAILABLE'}};
const beforeClose=calls,close=await post({action:'closeShipping',revision:7},'magenta-preview');
assert.equal(close.status,200);assert.equal(calls,beforeClose+1);assert.equal(lastRpc,'store_shipping_disable_preview_v1');
assert.deepEqual(JSON.parse(JSON.stringify(lastArgs)),{p_brand:'magenta-preview',p_actor:id,p_revision:7});
const beforeReject=calls;
for(const body of [
 {action:'closeShipping',revision:-1},
 {action:'closeShipping',revision:7,document:closed},
 {action:'closeShipping',revision:7,protective:true},
 {action:'settings',document:closed,revision:7},
 {action:'settings',document:{...closed,name:'Alterado'},revision:7},
 {action:'settings',document:enabled,revision:7},
])assert.notEqual((await post(body,'magenta-preview')).status,200);
assert.equal(calls,beforeReject);
assert.equal((await post({action:'settings',document:{...closed,payments:{stripe:false,whatsapp:false}},revision:7},'magenta-preview')).status,200);
assert.equal(lastRpc,'store_settings_save_m7','a changed payment setting must follow the normal settings path');
denied=403;assert.equal((await post({action:'closeShipping',revision:7},'magenta-preview')).status,403);denied=0;
error={message:'POS_WEB_CONFLICT'};assert.equal((await post({action:'closeShipping',revision:6},'magenta-preview')).status,409);error=null;
for(const [privateError,status,code,fragment] of [
 ['STORE_CONNECT_ACCOUNT_MISMATCH PRIVATE',409,'POS_WEB_CONFLICT','cuenta de prueba'],
 ['POS_VALIDATION_ERROR PRIVATE',400,'POS_VALIDATION_ERROR','configuración existente'],
 ['STORE_PROTECTIVE_CLOSE_MISMATCH PRIVATE',503,'POS_WEB_SAVE_FAILED','cierre de envío'],
 ['PRIVATE_DATABASE_DETAIL',503,'POS_WEB_SAVE_FAILED','confirmar'],
]){error={message:privateError};const response=await post({action:'closeShipping',revision:7},'magenta-preview');const body=await response.json();assert.equal(response.status,status);assert.equal(body.code,code);assert.ok(body.error.includes(fragment));assert.equal(JSON.stringify(body).includes('PRIVATE'),false);}error=null;
fakeEnv.NEXT_PUBLIC_SUPABASE_URL='https://other-project.supabase.co';
assert.equal((await post({action:'closeShipping',revision:7},'magenta-preview')).status,403);
fakeEnv.NEXT_PUBLIC_SUPABASE_URL='https://ephmrsjnpkcgddulvckj.supabase.co';brandId=foreignId;
assert.equal((await post({action:'closeShipping',revision:7},'magenta-preview')).status,403);
brandId=previewId;assert.equal((await post({action:'closeShipping',revision:7},'magenta-fitwear')).status,403);
fakeEnv.STOREFRONT_PURCHASE_BLOCKED_BRANDS='other';assert.equal((await post({action:'closeShipping',revision:7},'magenta-preview')).status,403);
console.log('PASS protective close API routing: exact Preview identity, actor/revision, bounded payload and client flags rejected. RPC and auth simulated; normal settings retain their existing path.');

// The order list applies brand, state and search before count/range. The
// historical unpaged endpoint remains available for existing consumers.
listMode=true;brandId=id;listOps=[];
const listGet=(q='',brand='fixture')=>route.GET(new Request('http://local/api?brandSlug='+brand+'&view=orders&list=1'+q));
const listResponse=await listGet('&page=2&filter=to_prepare&search=Ana');
assert.equal(listResponse.status,200);assert.deepEqual(await listResponse.json(),{orders:[],pagination:{page:2,pageSize:25,total:60}});
const plainOps=JSON.parse(JSON.stringify(listOps));
assert.ok(plainOps.some(x=>x[0]==='select'&&x[2]?.count==='exact'));
assert.ok(plainOps.some(x=>x[0]==='eq'&&x[1]==='brand_id'&&x[2]===id));
assert.ok(plainOps.some(x=>x[0]==='eq'&&x[1]==='status'&&x[2]==='PAID'));
assert.ok(plainOps.some(x=>x[0]==='in'&&x[1]==='preparation_status'&&JSON.stringify(x[2])==='["NEW","PREPARING"]'));
assert.ok(plainOps.some(x=>x[0]==='ilike'&&x[1]==='contact->>name'&&x[2]==='%Ana%'));
assert.ok(plainOps.findIndex(x=>x[0]==='ilike')<plainOps.findIndex(x=>x[0]==='range'));
assert.ok(plainOps.some(x=>x[0]==='range'&&x[1]===25&&x[2]===49));
listOps=[];assert.equal((await listGet('&search=%23AB12&filter=ready')).status,200);
assert.ok(listOps.some(x=>x[0]==='gte'&&x[1]==='id'&&x[2]==='ab120000-0000-0000-0000-000000000000'));
assert.ok(listOps.some(x=>x[0]==='lte'&&x[1]==='id'&&x[2]==='ab12ffff-ffff-ffff-ffff-ffffffffffff'));
assert.ok(listOps.some(x=>x[0]==='eq'&&x[1]==='preparation_status'&&x[2]==='READY'));
for(const [filter,field,value] of [['in_transit','delivery_status','SHIPPED'],['issues','status','PAYMENT_REVIEW']]){listOps=[];assert.equal((await listGet('&filter='+filter)).status,200);assert.ok(listOps.some(x=>x[0]==='eq'&&x[1]===field&&x[2]===value));}
for(const q of ['&page=0','&page=1&page=2','&filter=SHIPPED','&search=%23xyz']){listOps=[];assert.equal((await listGet(q)).status,400);assert.equal(listOps.length,0);}
denied=403;listOps=[];assert.equal((await listGet()).status,403);assert.equal(listOps.length,0);denied=0;
assert.equal((await route.GET(new Request('http://local/api?brandSlug=foreign&view=orders&list=1'))).status,403);
listCount=null;const missingCount=await listGet();assert.equal(missingCount.status,503);listCount=60;
listError={message:'PRIVATE_DATABASE_DETAIL'};const listFailed=await listGet();assert.equal(listFailed.status,503);assert.equal((await listFailed.text()).includes('PRIVATE_DATABASE_DETAIL'),false);listError=null;
listOps=[];assert.equal((await route.GET(new Request('http://local/api?brandSlug=fixture&view=orders'))).status,200);assert.ok(listOps.some(x=>x[0]==='limit'&&x[1]===100));
console.log('PASS order-list API: server-side brand, filters, UUID folio/name search, exact count, paging, validation, permissions and legacy contract. Transport/auth simulated.');

// Magenta uses authenticated server context and scoped RPCs, never legacy fallbacks.
const branchA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',branchB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const scopedList=(q='',brand='magenta-preview')=>listGet(q,brand);
operatorSession={id,locationId:branchA,staff:{locationId:branchA}};deviceContext={id,locationId:branchA};
scopedResponse={orders:[],pagination:{page:1,pageSize:25,total:0}};scopedError=null;
for(const brand of ['magenta-preview','magenta-fitwear']){const response=await scopedList('&locationId='+branchB,brand);assert.equal(response.status,200);assert.equal(lastRpc,'store_location_order_read_v1');assert.equal(lastArgs.p_device,id);assert.equal(lastArgs.p_session,id);assert.equal(lastArgs.p_host,id);assert.equal(lastArgs.p_auth_session,id);assert.equal(Object.hasOwn(lastArgs,'locationId'),false);}
const projectedOrder={id,status:'PAID',payment_method:'STRIPE',delivery_method:'SHIPPING',preparation_status:'NEW',delivery_status:'PENDING',tracking:null,refund_required:false,operation_revision:2,currency:'MXN',total_cents:100,subtotal_cents:90,shipping_cents:10,created_at:'2026-12-12T00:00:00Z',contact:{name:'Ficticio'},delivery_snapshot:{},finance_refunds_v1:'PRIVATE_REFUND',owner_hash:'PRIVATE_OWNER'};
const quoteId='33333333-3333-4333-8333-333333333333',owner='a'.repeat(64);
scopedResponse={orders:[projectedOrder],items:[],events:[],__serverOnly:{refunds:[],quoteId,ownerHash:owner,carrierQuote:{id:quoteId,brand_id:brandId,owner_hash:owner,provider:'SKYDROPX',quote_metadata:{version:1,delivery:'SHIPPING',carrier:'Carrier',serviceName:'Servicio',etaDays:2}}}};
const detail=await route.GET(new Request('http://local/api?brandSlug=magenta-preview&view=orders&order='+id));assert.equal(detail.status,200);const detailText=await detail.text();assert.equal(detailText.includes('PRIVATE'),false);assert.equal(detailText.includes(owner),false);assert.equal(JSON.parse(detailText).orders[0].carrierSelection.serviceName,'Servicio');
scopedResponse={orders:[projectedOrder],items:[],events:[],__serverOnly:{refunds:[],quoteId,ownerHash:owner,carrierQuote:{id:quoteId,brand_id:brandId,owner_hash:'b'.repeat(64),provider:'SKYDROPX',quote_metadata:{version:1,delivery:'SHIPPING',carrier:'Carrier',serviceName:'Servicio',etaDays:2}}}};const alienQuote=await route.GET(new Request('http://local/api?brandSlug=magenta-preview&view=orders&order='+id));assert.equal((await alienQuote.json()).orders[0].carrierSelection,null);
scopedResponse={orders:[projectedOrder],items:[],events:[],__serverOnly:null};const malformed=await route.GET(new Request('http://local/api?brandSlug=magenta-preview&view=orders&order='+id));assert.equal(malformed.status,503);
scopedResponse={...projectedOrder,brand_id:brandId};const action=await post({action:'PREPARE',order:id,revision:2},'magenta-preview');assert.equal(action.status,200);assert.equal(lastRpc,'store_location_order_action_v1');assert.equal((await action.text()).includes('PRIVATE'),false);
scopedResponse={orders:[],pagination:{page:1,pageSize:25,total:0}};
scopedError={code:'PGRST202',message:'PRIVATE_MISSING_FUNCTION'};const unavailableScoped=await scopedList();assert.equal(unavailableScoped.status,503);assert.equal((await unavailableScoped.text()).includes('PRIVATE'),false);assert.equal(lastRpc,'store_location_order_read_v1');scopedError=null;
scopedResponse={orders:[],pagination:{page:1,pageSize:25,total:0},__serverOnly:{secret:'PRIVATE'}};const projected=await scopedList();assert.equal((await projected.text()).includes('PRIVATE'),false);
scopedResponse={count:0,notifications:[],historicalOmitted:true,privateField:'must-not-leak'};const inboxResponse=await route.GET(new Request('http://local/api?brandSlug=magenta-preview&view=notifications'));assert.equal(inboxResponse.status,200);assert.equal(lastRpc,'store_location_notifications_v1');const inboxBody=await inboxResponse.json();assert.equal(inboxBody.historicalOmitted,true);assert.equal(Object.hasOwn(inboxBody,'privateField'),false);
scopedResponse=null;assert.equal((await post({action:'read',event:id},'magenta-preview')).status,200);assert.equal(lastRpc,'store_location_notification_read_v1');assert.equal(lastArgs.p_session,id);assert.equal(lastArgs.p_host,id);assert.equal(lastArgs.p_device,id);assert.equal(Object.hasOwn(lastArgs,'p_staff'),false);const callsBeforeForgedRead=calls;assert.equal((await post({action:'read',event:id,staffId:branchB},'magenta-preview')).status,400);assert.equal(calls,callsBeforeForgedRead,'forged staff must not reach RPC');
scopedError={code:'PGRST202',message:'PRIVATE_FUNCTION'};const deniedRead=await post({action:'read',event:id},'magenta-preview');assert.equal(deniedRead.status,503);assert.equal((await deniedRead.text()).includes('PRIVATE'),false);scopedError=null;
for(const [operator,device] of [[{id,locationId:branchA,staff:{locationId:branchA}},null],[{id,locationId:branchA,staff:{locationId:null}},{id,locationId:branchA}],[{id,locationId:branchA,staff:{locationId:branchA}},{id,locationId:branchB}],[{id,locationId:branchA,staff:{locationId:branchB}},{id,locationId:branchA}]]){operatorSession=operator;deviceContext=device;const response=await scopedList();assert.equal(response.status,403);}
operatorSession=null;deviceContext={id,locationId:branchA};assert.equal((await scopedList()).status,401);
console.log('PASS scoped order and notification handler: server-only identity, missing RPC fail-closed, no fallback, branches and device checks; fictitious transport.');

// Exercise the actual Supabase query serializer without network or credentials.
const {createClient}=require('@supabase/supabase-js');let serialized;
const mockClient=createClient('https://fixture.invalid','synthetic-test-key',{global:{fetch:async(url,init)=>{serialized={url:new URL(String(url)),headers:new Headers(init?.headers)};return new Response('[]',{status:200,headers:{'content-range':'0-0/0'}});}}});
const transport=await mockClient.from('store_orders').select('id',{count:'exact'}).eq('brand_id',id).eq('location_id',branchA).ilike('contact->>name','%Ana%').order('created_at',{ascending:false}).order('id',{ascending:true}).range(25,49);
assert.equal(transport.error,null);assert.equal(transport.count,0);
assert.equal(serialized.url.searchParams.get('brand_id'),'eq.'+id);assert.equal(serialized.url.searchParams.get('location_id'),'eq.'+branchA);assert.equal(serialized.url.searchParams.get('contact->>name'),'ilike.%Ana%');
assert.equal(serialized.url.searchParams.get('offset'),'25');assert.equal(serialized.url.searchParams.get('limit'),'25');
assert.equal(serialized.url.searchParams.get('order'),'created_at.desc,id.asc');
assert.ok(serialized.headers.get('prefer').includes('count=exact'));
console.log('PASS Supabase serializer: JSON-name filter, brand scope, exact count and range; no network.');
