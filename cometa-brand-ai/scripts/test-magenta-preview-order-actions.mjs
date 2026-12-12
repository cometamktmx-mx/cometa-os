// Actual Preview proxy, order component and operations handler; synthetic I/O only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url), React=require('react');
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const jwt=(ref,role)=>`fixture.${Buffer.from(JSON.stringify({ref,role})).toString('base64url')}.fixture`;
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'fix/magenta-launch-preview',MAGENTA_PREVIEW_ISOLATION_REQUIRED:'true',NEXT_PUBLIC_SUPABASE_URL:'https://ephmrsjnpkcgddulvckj.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:jwt('ephmrsjnpkcgddulvckj','anon'),SUPABASE_SERVICE_ROLE_KEY:jwt('ephmrsjnpkcgddulvckj','service_role'),STOREFRONT_PAYMENTS_MODE:'test',STOREFRONT_LIVE_ENABLED:'false',STOREFRONT_STRIPE_TEST_SECRET_KEY:'sk_test_fixture'};
for(const x of ['CRON_SECRET','SALES_AI_INTERNAL_SECRET','OPENAI_API_KEY','WHATSAPP_ACCESS_TOKEN','WHATSAPP_TOKEN_ENCRYPTION_KEY','WHATSAPP_WEBHOOK_VERIFY_TOKEN','SKYDROPX_CLIENT_ID','SKYDROPX_CLIENT_SECRET','SKYDROPX_WEBHOOK_SECRET','WHATSAPP_WABA_ID','WHATSAPP_PHONE_NUMBER_ID'])env[x]='PREVIEW_DISABLED';
const forbidden=()=>{throw Error('unexpected side effect')};
function load(file,deps={}){const m={exports:{}};const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;vm.runInNewContext(compiled,{module:m,exports:m.exports,URL,Response,Request,Uint8Array,TextDecoder,atob,process:{env},window:{confirm:()=>true},console,require:n=>{if(Object.hasOwn(deps,n))return deps[n];return require(n);}}, {filename:file});return m.exports;}
const runtime=load('packages/own-storefront/stripe-runtime.ts'),boundary=load('src/lib/comu/magenta-preview-api.ts',{'../../../packages/own-storefront/stripe-runtime':runtime}),isolation=load('src/lib/comu/magenta-preview-isolation.ts');
const proxy=load('src/proxy.ts',{'next/server':{NextResponse:{json:(body,init)=>({body,status:init.status}),next:()=>({next:true}),redirect:forbidden}},'@supabase/ssr':{createServerClient:forbidden},'./lib/supabase/middleware':{copySupabaseCookies:forbidden,updateSession:forbidden},'./lib/pos/navigation':{posReturnTo:forbidden},'./lib/pos/admin-access':{requirePosPageAccess:forbidden},'./lib/pos/server':{PosApiError:class extends Error{}},'./lib/comu/public-routes':{isPublicComuRoute:forbidden},'./lib/comu/auth-navigation':{comuLoginHref:forbidden,isComuBuyerPrivatePath:()=>false},'./lib/pos/beta-policy':{assertBetaBackend:forbidden,betaPublicPath:forbidden},'./lib/comu/purchase-access':{isClosedComuPurchaseRequest:()=>false},'./lib/comu/magenta-preview-isolation':isolation,'./lib/comu/magenta-preview-api':boundary});
const make=(body,{query='brandSlug=magenta-preview',origin='https://fixture.invalid',type='application/json',method='POST',endpoint='operations'}={})=>{const url=`https://fixture.invalid/api/pos/online-store/${endpoint}?${query}`;const req=new Request(url,{method,headers:{...(origin===null?{}:{origin}),'content-type':type},...(['POST','PUT'].includes(method)?{body:typeof body==='string'?body:JSON.stringify(body)}:{})});req.nextUrl=new URL(url);return req;};
const payload={action:'PREPARE',order:id,revision:0};
assert.equal((await proxy.proxy(make(payload))).status,503,'disabled by default');
env.MAGENTA_PREVIEW_TEST_ORDER_ACTIONS_ENABLED='true';assert.equal((await proxy.proxy(make(payload))).status,503,'missing ID and expiry');
const iso=ms=>new Date(ms).toISOString().replace(/\.\d{3}Z$/,'Z');
env.MAGENTA_PREVIEW_TEST_ORDER_ACTIONS_EXPIRES_AT=iso(Date.now()+3600000);
env.MAGENTA_PREVIEW_TEST_ORDER_ID='invalid';assert.equal((await proxy.proxy(make(payload))).status,503,'invalid ID');
env.MAGENTA_PREVIEW_TEST_ORDER_ID=id;
for(const expiry of [undefined,'not-a-date','2026-02-30T00:00:00Z','2026-12-08T00:00:00+00:00',iso(Date.now()-1000),iso(Date.now()+25*3600000)]){
 env.MAGENTA_PREVIEW_TEST_ORDER_ACTIONS_EXPIRES_AT=expiry;assert.equal((await proxy.proxy(make(payload))).status,503,`invalid expiry ${expiry}`);
}
env.MAGENTA_PREVIEW_TEST_ORDER_ACTIONS_EXPIRES_AT=iso(Date.now()+3600000);
for(const action of ['PREPARE','READY','CANCEL'])assert.equal((await proxy.proxy(make({...payload,action}))).next,true,action);
for(const query of ['', 'brandSlug=other','brandSlug=magenta-preview&brandSlug=magenta-preview','brandSlug=magenta-preview&slug=other','brandSlug=magenta-preview&view=orders'])assert.equal((await proxy.proxy(make(payload,{query}))).status,503,query);
for(const origin of ['https://other.invalid','null',null])assert.equal((await proxy.proxy(make(payload,{origin}))).status,403,'origin');
for(const invalid of [{...payload,order:other},{...payload,action:'settings'},{...payload,action:'SHIP'},{...payload,action:'DELIVER'},{...payload,tracking:''},{...payload,revision:-1},{...payload,revision:2147483647},{...payload,revision:1.1},'not-json',' '.repeat(2049)])assert.equal((await proxy.proxy(make(invalid))).status,403,'invalid body');
assert.equal((await proxy.proxy(make(payload,{type:'text/plain'}))).status,403);
assert.equal((await proxy.proxy(make(payload,{method:'PATCH'}))).status,503);

// Separate, short-lived payment activation gate. Never opens create, sync or onboarding.
const activation={action:'activate'},pay={endpoint:'payments'};
assert.equal((await proxy.proxy(make(activation,pay))).status,503,'payment disabled by default');
env.VERCEL_PROJECT_ID='prj_ecEVtItINKExbKMjTCfterMj1tJy';env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='magenta-preview';
env.STOREFRONT_PREVIEW_TEST_ACTIVATION_ENABLED='true';
const from=iso(Date.now()-1000),until=iso(Date.now()+10*60000);
env.STOREFRONT_PREVIEW_TEST_ACTIVATION_FROM=from;env.STOREFRONT_PREVIEW_TEST_ACTIVATION_UNTIL=until;
assert.equal((await proxy.proxy(make(activation,pay))).next,true,'valid TEST activation');
for(const action of ['create','onboard','sync','other'])assert.equal((await proxy.proxy(make({action},pay))).status,403,action);
for(const body of [{action:'activate',country:'MX'},{action:'activate',extra:true},'invalid',' '.repeat(2049)])assert.equal((await proxy.proxy(make(body,pay))).status,403,'invalid payment body');
for(const query of ['','brandSlug=other','brandSlug=magenta-preview&brandSlug=magenta-preview','brandSlug=magenta-preview&slug=other'])assert.equal((await proxy.proxy(make(activation,{...pay,query}))).status,503,'payment tenant');
for(const origin of ['https://other.invalid','null',null])assert.equal((await proxy.proxy(make(activation,{...pay,origin}))).status,403,'payment origin');
assert.equal((await proxy.proxy(make(activation,{...pay,method:'PATCH'}))).status,503);
for(const [start,end] of [[undefined,until],[from,undefined],[iso(Date.now()+60000),until],[from,iso(Date.now()-1000)],[iso(Date.now()-31*60000),until],['2026-02-30T00:00:00Z',until]]){
 env.STOREFRONT_PREVIEW_TEST_ACTIVATION_FROM=start;env.STOREFRONT_PREVIEW_TEST_ACTIVATION_UNTIL=end;
 assert.equal((await proxy.proxy(make(activation,pay))).status,403,'invalid payment window');
}
env.STOREFRONT_PREVIEW_TEST_ACTIVATION_FROM=from;env.STOREFRONT_PREVIEW_TEST_ACTIVATION_UNTIL=until;
// Restoration remains available after activation expires, but only in the
// exact held TEST project. The independently authorized handler runs CAS.
const restore={action:'restore'};
env.STOREFRONT_PREVIEW_TEST_ACTIVATION_ENABLED=undefined;env.STOREFRONT_PREVIEW_TEST_ACTIVATION_FROM=undefined;env.STOREFRONT_PREVIEW_TEST_ACTIVATION_UNTIL=undefined;
assert.equal((await proxy.proxy(make(restore,pay))).next,true,'restore after window');
assert.equal((await proxy.proxy(make(activation,pay))).status,403,'activation remains closed');
for(const body of [{action:'restore',extra:true},{action:'restore',order:id},'invalid',' '.repeat(2049)])assert.equal((await proxy.proxy(make(body,pay))).status,403,'invalid restore body');
for(const origin of ['https://other.invalid','null',null])assert.equal((await proxy.proxy(make(restore,{...pay,origin}))).status,403,'restore origin');
for(const query of ['','brandSlug=other','brandSlug=magenta-preview&brandSlug=magenta-preview'])assert.equal((await proxy.proxy(make(restore,{...pay,query}))).status,503,'restore tenant');
for(const [key,bad] of [['VERCEL_PROJECT_ID','other'],['VERCEL_PROJECT_ID',undefined],['VERCEL_GIT_COMMIT_REF','other'],['STOREFRONT_PURCHASE_BLOCKED_BRANDS',undefined],['STOREFRONT_PURCHASE_BLOCKED_BRANDS','other'],['STOREFRONT_PAYMENTS_MODE','live'],['STOREFRONT_LIVE_ENABLED','true']]){
 const old=env[key];env[key]=bad;const result=await proxy.proxy(make(restore,pay));assert.ok(!result.next,`restore denied ${key}`);env[key]=old;
}

// Logistics setup is a single brand-scoped, same-origin route and must not
// open the existing operations/settings mutation or other tenants.
const carrier={revision:0,context:{locationId:id,origin:{countryCode:'MX'},profiles:[{}],packingMode:'per-product'}},carrierRoute={endpoint:'carrier-context',method:'PUT'};
assert.equal((await proxy.proxy(make(carrier,carrierRoute))).next,true);
for(const query of ['', 'brandSlug=other','brandSlug=magenta-preview&brandSlug=magenta-preview','brandSlug=magenta-preview&view=other'])assert.equal((await proxy.proxy(make(carrier,{...carrierRoute,query}))).status,503);
for(const origin of ['https://other.invalid','null',null])assert.equal((await proxy.proxy(make(carrier,{...carrierRoute,origin}))).status,403);
for(const invalid of [{...carrier,extra:true},{revision:-1,context:carrier.context},{revision:0,context:{...carrier.context,profiles:[]}},'not-json',' '.repeat(65001)])assert.equal((await proxy.proxy(make(invalid,carrierRoute))).status,403);
assert.equal((await proxy.proxy(make(carrier,{...carrierRoute,type:'text/plain'}))).status,403);
assert.equal((await proxy.proxy(make(carrier,{...carrierRoute,method:'POST'}))).status,503);

// Invoke actual OrderDetail buttons and send their emitted body through proxy.
const component=load('src/app/brand/[brandSlug]/pos/online-store/order-detail.tsx',{'next/image':{__esModule:true,default:()=>null},'../../../../../../packages/own-storefront/order-presentation':{orderAmounts:()=>({products:0,discount:0}),orderDate:()=>'',orderEventLabel:()=>'',orderFolio:()=>'',orderStateLabel:()=>''},'../../../../../../packages/own-storefront/checkout-contract':{money:()=>''},'../../../../../../packages/own-storefront/product-contract':{variantAttributesLabel:(_options,name)=>name??''},'../../../../../../packages/own-storefront/refund-summary':{formatRefundCents:()=>'',refundMessages:()=>[]}});
const base={id,status:'PAID',payment_method:'STRIPE',delivery_method:'PICKUP',preparation_status:'NEW',delivery_status:'PENDING',operation_revision:4,currency:'MXN',total_cents:100,subtotal_cents:100,shipping_cents:0,contact:{},delivery_snapshot:{},refund_required:false};
function buttons(node,out=[]){if(Array.isArray(node)){for(const x of node)buttons(x,out);return out;}if(!node||typeof node!=='object')return out;if(node.type==='button')out.push(node);buttons(node.props?.children,out);return out;}
for(const [preparation,label,action] of [['NEW','Preparar pedido','PREPARE'],['PREPARING','Listo para recoger','READY'],['NEW','Cancelar pedido','CANCEL']]){
 let called;const tree=component.OrderDetail({order:{...base,preparation_status:preparation},items:[],events:[],busy:false,tracking:'',setTracking:()=>{},act:async value=>{called=value;}});
 const button=buttons(tree).find(x=>x.props.children===label);assert.ok(button,label);button.props.onClick();assert.deepEqual(JSON.parse(JSON.stringify(called)),{action,order:id,revision:4});assert.equal((await proxy.proxy(make(called))).next,true,label);
}
const renderDetail=require('react-dom/server').renderToStaticMarkup;
const detailProps={items:[],events:[],busy:false,tracking:'',setTracking:()=>{},act:async()=>{}};
const known=renderDetail(React.createElement(component.OrderDetail,{...detailProps,order:{...base,delivery_method:'SHIPPING',carrierSelection:{carrier:'Paquetería',serviceName:'Servicio',etaDays:3}}}));
assert.match(known,/Servicio de envío elegido/);assert.match(known,/Paquetería/);assert.match(known,/Servicio/);assert.match(known,/Plazo estimado al cotizar: 3 días/);
const historical=renderDetail(React.createElement(component.OrderDetail,{...detailProps,order:{...base,delivery_method:'SHIPPING',carrierSelection:null}}));
assert.match(historical,/Servicio no disponible en este registro/);
const escaped=renderDetail(React.createElement(component.OrderDetail,{...detailProps,order:{...base,delivery_method:'SHIPPING',carrierSelection:{carrier:'<img src=x>',serviceName:'<script>',etaDays:3}}}));
assert.doesNotMatch(escaped,/<img src=x>|<script>/);assert.match(escaped,/&lt;img src=x&gt;/);assert.match(escaped,/&lt;script&gt;/);
// The real handler still invokes authorization and Retail SETTINGS before RPC.
let denial=0, permissionDenied=false, webDenied=false, mode='RETAIL', calls=0;
class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const context=async()=>{if(denial)throw new ApiError(denial,'DENIED','Denied');return {brand:{id,slug:'magenta-preview'},user:{userId:id,isAdmin:true},admin:{rpc:async()=>{calls++;return {data:null,error:{message:'fixture'}};}}};};
const handler=load('src/app/api/pos/online-store/operations/route.ts',{'@/lib/pos/quoted-shipping-capability':{readShippingMode:async()=>'UNAVAILABLE'},'../../../../../../packages/own-storefront/stripe-runtime':runtime,'@/lib/pos/carrier-context-access':{carrierContextEnabled:()=>false},'@/lib/pos/order-carrier':{readOrderCarrierSelection:async()=>null},'@/lib/pos/store-payments':{},'@/lib/pos/order-presentation':{},'@/lib/pos/access':{requirePosOperationalAccess:context},'@/lib/pos/mutation-access':{requirePosMutationAccess:context},'@/lib/pos/product-web':{assertWebAdministrator:()=>{if(webDenied)throw new ApiError(403,'DENIED','Denied');}},'@/lib/pos/staff-server':{requireRetailPermission:async()=>{if(permissionDenied)throw new ApiError(403,'DENIED','Denied');},getPosMode:async()=>mode},'@/lib/pos/server':{getBrandSlugFromUrl:r=>new URL(r.url).searchParams.get('brandSlug'),handlePosError:e=>Response.json({error:'denied'},{status:e.status??500}),PosApiError:ApiError,uuidValue:v=>v},'../../../../../../packages/own-storefront/operations-contract':{},'../../../../../../packages/own-storefront/refund-summary':{},'../../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false}});
for(const status of [401,403]){denial=status;assert.equal((await handler.POST(make(payload))).status,status);}denial=0;webDenied=true;assert.equal((await handler.POST(make(payload))).status,403);webDenied=false;permissionDenied=true;assert.equal((await handler.POST(make(payload))).status,403);permissionDenied=false;mode='FOOD';assert.equal((await handler.POST(make(payload))).status,409);assert.equal(calls,0);
console.log('PASS synthetic Preview order guard: exact tenant/origin/order/actions, bounded JSON, actual component payloads and handler authorization. No real I/O.');
