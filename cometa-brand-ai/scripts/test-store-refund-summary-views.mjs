import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {summarizeRefunds,unknownRefundSummary,refundMessages,formatRefundCents} from '../packages/own-storefront/refund-summary.ts';
import {variantAttributesLabel} from '../packages/own-storefront/product-contract.ts';

const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
function load(file,deps,jsx=false){
 const module={exports:{}};const source=fs.readFileSync(file,'utf8');
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,...(jsx?{jsx:ts.JsxEmit.ReactJSX}:{})}}).outputText;
 vm.runInNewContext(js,{module,exports:module.exports,Request,Response,URL,Date,Error,console,process:{env:{}},require:name=>{assert.ok(name in deps,`Unexpected dependency ${name}`);return deps[name];}},{filename:file});return module.exports;
}
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',brand='22222222-2222-4222-8222-222222222222',owner='a'.repeat(64),token='b'.repeat(64);
const base={id,brand_id:brand,owner_hash:owner,status:'PAID',currency:'MXN',total_cents:10000,subtotal_cents:10000,shipping_cents:0,expires_at:'2030-01-01T00:00:00Z',payment_method:'STRIPE',delivery_method:'PICKUP',preparation_status:'CANCELLED',delivery_status:'CANCELLED',tracking:null,refund_required:true,operation_revision:1,contact:{},delivery_snapshot:{},created_at:'2026-01-01T00:00:00Z'};
let refundRows={re_Synthetic:{amountCents:4000,currency:'MXN',status:'succeeded',eventCreated:10,confirmedEventCreated:10}},failure=false,authorized=true,featureEnabled=true,calls=[];
let actionRow={...base,stripe_account_ref:'acct_Private',stripe_session_id:'cs_Private',payment_intent_id:'pi_Private',finance_refunds_v1:refundRows};
function query(table){let selection='',filters=[];
 const q={select:s=>{selection=s;return q;},eq:(k,v)=>{filters.push([k,v]);return q;},order:()=>q,limit:()=>q,
  maybeSingle:async()=>{calls.push({table,selection,filters});return failure?{error:{message:'PRIVATE_DB_DETAIL'}}:{data:{finance_refunds_v1:refundRows},error:null};},
  then:resolve=>{calls.push({table,selection,filters});resolve({data:table==='store_orders'?[base]:[],error:null});}};return q;}
const db={from:query},server={checkoutStore:()=>({slug:'magenta-preview',db}),ownerHash:()=>owner,ownedOrder:async()=>authorized?base:null,safeOrder:o=>({id:o.id,status:o.status,currency:o.currency,total_cents:o.total_cents,refund_required:o.refund_required}),checkoutOrigin:()=>'',continueOrder:()=>{},operationQuote:()=>{},shippingRequestHash:()=>''};
const checkout=load('apps/magenta-storefront/app/api/checkout/route.ts',{
 'next/headers':{cookies:async()=>({get:()=>authorized?{value:token}:undefined})},'node:crypto':{randomBytes:()=>{}},'node:util':{isDeepStrictEqual:()=>true},
 '../../../../../packages/own-storefront/checkout-contract':{checkoutLines:x=>x,checkoutContact:x=>x,purchaseEvent:()=>null},
 '../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},'../../../../../packages/own-storefront/stripe-runtime':{storePurchasesBlocked:()=>false},
 '../../../lib/carrier-quote-guard':{carrierIntegrationEnabled:()=>false,carrierQuoteRequired:()=>true},'../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>false},
 '../../../lib/payment-availability':{paymentAvailability:async()=>({ready:false})},'../../../lib/checkout-server':server,
 '../../../../../packages/own-storefront/refund-summary':{summarizeRefunds,unknownRefundSummary},'../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>featureEnabled}
});
const request=()=>new Request('https://store.example.test/api/checkout?order='+id);
let r=await checkout.GET(request()),body=await r.json();assert.equal(r.status,200);assert.equal(body.order.refundSummary.confirmedCents,4000);assert.ok(!JSON.stringify(body).includes('re_Synthetic'));
let financial=calls.find(c=>c.selection==='finance_refunds_v1');assert.ok(financial);for(const pair of [['id',id],['brand_id',brand],['owner_hash',owner]])assert.ok(financial.filters.some(x=>x[0]===pair[0]&&x[1]===pair[1]));
failure=true;r=await checkout.GET(request());body=await r.json();assert.equal(r.status,200);assert.equal(body.order.refundSummary.state,'unknown');assert.ok(!JSON.stringify(body).includes('PRIVATE_DB_DETAIL'));
failure=false;authorized=false;calls=[];r=await checkout.GET(request());assert.equal((await r.json()).order,null);assert.equal(calls.length,0);authorized=true;
class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const context=async({brandSlug})=>{if(!authorized||brandSlug!=='magenta-preview')throw new ApiError(403,'DENIED','Denied');return {brand:{id:brand,slug:brandSlug},user:{userId:id,isAdmin:true},admin:{from:query,rpc:async(name,args)=>{calls.push({name,args});return {data:actionRow,error:null};}}}};
const pos=load('src/app/api/pos/online-store/operations/route.ts',{'@/lib/pos/quoted-shipping-capability':{readShippingMode:async()=>'UNAVAILABLE'},
 '@/lib/pos/carrier-context-access':{carrierContextEnabled:()=>false},'@/lib/pos/order-carrier':{readOrderCarrierSelection:async()=>null},'@/lib/pos/store-payments':{storePaymentState:async()=>{}},'@/lib/pos/order-presentation':{presentOrderItems:async(_c,items)=>items},
 '@/lib/pos/access':{requirePosOperationalAccess:context},'@/lib/pos/mutation-access':{requirePosMutationAccess:context},'@/lib/pos/product-web':{assertWebAdministrator:()=>{}},
 '@/lib/pos/staff-server':{getPosMode:async()=>'RETAIL',requireRetailPermission:async()=>{}},
 '@/lib/pos/server':{PosApiError:ApiError,getBrandSlugFromUrl:req=>new URL(req.url).searchParams.get('brandSlug'),uuidValue:x=>x,handlePosError:e=>Response.json({error:'safe'},{status:e.status??500})},
 '../../../../../../packages/own-storefront/operations-contract':{emptyStoreSettings:()=>({}),parseStoreSettings:()=>({}),StoreSettingsValidationError:Error},
 '../../../../../../packages/own-storefront/stripe-runtime':{storeExplicitPurchaseHold:()=>false},
 '../../../../../../packages/own-storefront/refund-summary':{summarizeRefunds,unknownRefundSummary},'../../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>featureEnabled}
});
const posGet=(slug='magenta-preview')=>pos.GET(new Request('https://admin.example.test/api/pos/online-store/operations?brandSlug='+slug+'&view=orders&order='+id));
calls=[];r=await posGet();body=await r.json();assert.equal(r.status,200);assert.equal(body.orders[0].refundSummary.confirmedCents,4000);assert.ok(!JSON.stringify(body).includes('re_Synthetic'));
financial=calls.find(c=>c.selection==='finance_refunds_v1');assert.ok(financial.filters.some(x=>x[0]==='brand_id'&&x[1]===brand));assert.ok(financial.filters.some(x=>x[0]==='id'&&x[1]===id));
failure=true;r=await posGet();body=await r.json();assert.equal(r.status,200);assert.equal(body.orders[0].refundSummary.state,'unknown');assert.ok(!JSON.stringify(body).includes('PRIVATE_DB_DETAIL'));failure=false;
calls=[];r=await posGet('other-brand');assert.equal(r.status,403);assert.equal(calls.length,0);authorized=false;r=await posGet();assert.equal(r.status,403);assert.equal(calls.length,0);authorized=true;
const posPost=(order=id,slug='magenta-preview')=>pos.POST(new Request('https://admin.example.test/api/pos/online-store/operations?brandSlug='+slug,{method:'POST',body:JSON.stringify({action:'CANCEL',order,revision:1})}));
calls=[];r=await posPost();body=await r.json();assert.equal(r.status,200);assert.equal(body.result.id,id);assert.equal(body.result.operation_revision,1);for(const hidden of ['owner_hash','stripe_account_ref','stripe_session_id','payment_intent_id','finance_refunds_v1','acct_Private','re_Synthetic'])assert.ok(!JSON.stringify(body).includes(hidden),hidden);
assert.equal(calls[0].args.p_brand,'magenta-preview');assert.equal(calls[0].args.p_order,id);
calls=[];r=await posPost(id.toUpperCase());assert.equal(r.status,200);assert.equal(calls[0].args.p_order,id);
calls=[];r=await posPost(id,'other-brand');assert.equal(r.status,403);assert.equal(calls.length,0);authorized=false;r=await posPost();assert.equal(r.status,403);assert.equal(calls.length,0);authorized=true;
featureEnabled=false;calls=[];r=await posGet();body=await r.json();assert.equal(r.status,200);assert.ok(!Object.hasOwn(body.orders[0],'refundSummary'));assert.ok(!calls.some(c=>c.selection==='finance_refunds_v1'));
calls=[];r=await posPost();body=await r.json();assert.equal(r.status,200);assert.equal(body.result.stripe_account_ref,'acct_Private');assert.equal(body.result.owner_hash,owner);assert.equal(body.result.stripe_session_id,'cs_Private');assert.ok(!Object.hasOwn(body.result,'finance_refunds_v1'));assert.ok(!JSON.stringify(body).includes('re_Synthetic'));featureEnabled=true;
actionRow={...actionRow,brand_id:'33333333-3333-4333-8333-333333333333'};r=await posPost();assert.equal(r.status,503);assert.ok(!(await r.text()).includes('acct_Private'));
actionRow={...base};delete actionRow.tracking;r=await posPost();assert.equal(r.status,503);

const known=summarizeRefunds(refundRows,base.total_cents,base.currency),cases=[{summary:known,expected:/Reembolso confirmado/},{summary:summarizeRefunds({re_Pending:{amountCents:2000,currency:'MXN',status:'pending',eventCreated:10,confirmedEventCreated:null}},10000,'MXN'),expected:/Reembolso en proceso/},{summary:summarizeRefunds({re_Action:{amountCents:2000,currency:'MXN',status:'requires_action',eventCreated:10,confirmedEventCreated:null}},10000,'MXN'),expected:/Reembolso que requiere gestión/},{summary:summarizeRefunds({re_Full:{amountCents:10000,currency:'MXN',status:'succeeded',eventCreated:10,confirmedEventCreated:10}},10000,'MXN'),expected:/Reembolso confirmado/},{summary:unknownRefundSummary(),expected:/No se pudo confirmar/}];
const jsx=require('react/jsx-runtime'),money=n=>String(n),orderDeps={'react':React,'react/jsx-runtime':jsx,'next/image':{__esModule:true,default:()=>null},
 '../../../../../../packages/own-storefront/order-presentation':{orderAmounts:()=>({products:10000,discount:0}),orderDate:()=>'',orderEventLabel:()=>'',orderFolio:()=>'',orderStateLabel:x=>x},
 '../../../../../../packages/own-storefront/checkout-contract':{money},'../../../../../../packages/own-storefront/refund-summary':{refundMessages,formatRefundCents},'../../../../../../packages/own-storefront/product-contract':{variantAttributesLabel}};
const detail=load('src/app/brand/[brandSlug]/pos/online-store/order-detail.tsx',orderDeps,true);
for(const test of cases){const order={...base,refundSummary:test.summary};const html=renderToStaticMarkup(detail.OrderDetail({order,items:[],events:[],busy:false,tracking:'',setTracking:()=>{},act:async()=>{}}));assert.match(html,test.expected);if(test.summary.state==='known'&&test.summary.confirmedCents===10000)assert.doesNotMatch(html,/aún no confirmado/);}
const withoutCancellation={...base,refund_required:false,refundSummary:unknownRefundSummary()};assert.match(renderToStaticMarkup(detail.OrderDetail({order:withoutCancellation,items:[],events:[],busy:false,tracking:'',setTracking:()=>{},act:async()=>{}})),/No se pudo consultar/);
const legacy={...base};assert.match(renderToStaticMarkup(detail.OrderDetail({order:legacy,items:[],events:[],busy:false,tracking:'',setTracking:()=>{},act:async()=>{}})),/el reembolso requiere gestión con el proveedor/);
const summary=load('packages/own-storefront/order-summary.tsx',{'react':React,'react/jsx-runtime':jsx,'./checkout-contract':{money},'./refund-summary':{refundMessages,formatRefundCents},'./product-contract':{variantAttributesLabel}},true);
const renderSummary=order=>renderToStaticMarkup(React.createElement(summary.OrderSummary,{order,media:{},busy:false,onRefresh:()=>{},onResume:()=>{},onCancel:()=>{}})).replaceAll('<!-- -->','');
for(const test of cases){const html=renderSummary({...base,refundSummary:test.summary});assert.match(html,test.expected);if(test.summary.state==='known'&&test.summary.confirmedCents===10000)assert.doesNotMatch(html,/aún no confirmado/);}
const partial=renderSummary({...base,refundSummary:known});assert.match(partial,/Reembolso confirmado/);assert.match(partial,/aún no confirmado como reembolsado/);assert.doesNotMatch(partial,/Pedido reembolsado/);
const unconfirmed=renderSummary({...base,preparation_status:'NEW',delivery_status:'PENDING',refundSummary:unknownRefundSummary()});assert.match(unconfirmed,/Devolución por confirmar/);assert.doesNotMatch(unconfirmed,/Gracias por tu compra|Pedido reembolsado/);
{
 const order={...base,refund_required:false,preparation_status:'NEW',delivery_status:'PENDING',items:[{quantity:5,unit_cents:6500,snapshot:{name:'Modelo',variantName:'M ? Cielo',options:{talla:'M',color:'Cielo'}}}],delivery_snapshot:{pickup:{address:'Dirección',hours:'Horario',instructions:'Indicaciones'}}};
 const html=renderSummary(order);
 assert.ok(html.includes('Modelo'));assert.ok(html.includes('M · Cielo'));assert.ok(html.includes('5 piezas'));assert.ok(html.includes('6500'));assert.ok(html.includes('Dirección · Horario · Indicaciones'));
 assert.ok(!html.includes('Modelo ? Cielo'));assert.ok(!html.includes('Dirección ? Horario'));
}
{
 let index=0;const variant='33333333-3333-4333-8333-333333333333',product='44444444-4444-4444-8444-444444444444';
 const line={productId:product,variantId:variant,quantity:5},quote={currency:'MXN',items:[{variantId:variant,name:'Modelo',variantName:'S ? BUBBLE GUM',unitCents:7500,available:true}],subtotalCents:37500,discountCents:0,shippingCents:0,totalCents:37500,blockers:[],ready:true};
 const hooks={useState:init=>{const i=index++;return [i===0?[line]:i===1?quote:i===4?false:typeof init==='function'?init():init,()=>{}]},useEffect:()=>{},useRef:x=>({current:x})};
 const deps={'react':hooks,'react/jsx-runtime':jsx,'./bag':{readBag:()=>[],editBag:async()=>[]},'./checkout-contract':{emptyContact:()=>({}),money},'./operations-contract':{orderStatusLabels:{}},'./shipping-options':{ShippingOptions:()=>null},'./order-summary':{OrderPhoto:()=>null,OrderSummary:()=>null},'./product-contract':{variantAttributesLabel},'./movement-arrow':{MovementArrow:()=>null}};
 const component=load('packages/own-storefront/checkout.tsx',deps,true),html=renderToStaticMarkup(component.Checkout({brandId:brand,preview:true,bagOnly:true}));
 assert.match(html,/S · BUBBLE GUM/);assert.doesNotMatch(html,/S \? BUBBLE GUM/);
}
console.log('PASS refund views: owner and brand scopes, absence/error unknown, no refund IDs, and partial/pending/full rendered in storefront and POS. Mocked DB and auth.');
const gate=load('packages/own-storefront/refund-summary-server.ts',{'server-only':{}});
const testUrl='https://ephmrsjnpkcgddulvckj.supabase.co',testEnv={VERCEL_ENV:'preview',STOREFRONT_PAYMENTS_MODE:'test',STOREFRONT_LIVE_ENABLED:'false',STOREFRONT_STRIPE_TEST_SECRET_KEY:'sk_test_synthetic',STOREFRONT_ONLINE_FINANCE_BRANDS:'other-brand'};
for(const [app,key,otherKey] of [['storefront','STOREFRONT_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_URL'],['admin','NEXT_PUBLIC_SUPABASE_URL','STOREFRONT_SUPABASE_URL']]){
 const env={...testEnv,[key]:testUrl};assert.equal(gate.refundSummaryEnabled('magenta-preview',app,env),true);
 assert.equal(gate.refundSummaryEnabled('magenta-preview',app,{...env,[otherKey]:testUrl}),true);
 assert.equal(gate.refundSummaryEnabled('magenta-preview',app,{...env,[otherKey]:'https://other.supabase.co'}),false);
 assert.equal(gate.refundSummaryEnabled('magenta-preview',app,{...testEnv,[otherKey]:testUrl}),false);
 for(const slug of ['magenta-fitwear','other-brand'])assert.equal(gate.refundSummaryEnabled(slug,app,env),false);
 for(const change of [{VERCEL_ENV:'production'},{[key]:'https://other.supabase.co'},{STOREFRONT_PAYMENTS_MODE:'live'},{STOREFRONT_LIVE_ENABLED:'true'},{STOREFRONT_STRIPE_TEST_SECRET_KEY:'sk_live_synthetic'},{STOREFRONT_STRIPE_TEST_SECRET_KEY:undefined}])assert.equal(gate.refundSummaryEnabled('magenta-preview',app,{...env,...change}),false);
}
assert.equal(gate.refundSummaryEnabled('magenta-preview','unexpected',{...testEnv,STOREFRONT_SUPABASE_URL:testUrl,NEXT_PUBLIC_SUPABASE_URL:testUrl}),false);
console.log('PASS refund scope: isolated Magenta TEST Preview only; legacy behavior preserved elsewhere without exposing the new ledger.');
