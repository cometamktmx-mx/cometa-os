import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';

function load(file,deps,env){
 const compiledModule={exports:{}};
 const source=fs.readFileSync(file,'utf8');
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(js,{module:compiledModule,exports:compiledModule.exports,process:{env},Request,Response,URL,Date,Error,console,require:name=>{assert.ok(name in deps,`Unexpected dependency: ${name}`);return deps[name];}},{filename:file});
 return compiledModule.exports;
}
const env={};
const guard=load('apps/magenta-storefront/lib/carrier-quote-guard.ts',{},env);
assert.equal(guard.carrierQuoteRequired(),false);
assert.equal(guard.carrierQuoteRequired({STOREFRONT_REQUIRE_CARRIER_QUOTE:'false'}),false);
for(const invalid of ['true','','TRUE','yes','0'])assert.equal(guard.carrierQuoteRequired({STOREFRONT_REQUIRE_CARRIER_QUOTE:invalid}),true);

const publicSettings={shipping:{enabled:true,minDays:1,maxDays:3},pickup:{enabled:true,address:'Test',hours:'Test',instructions:''},payments:{stripe:true,whatsapp:false}};
const settingsRoute=load('apps/magenta-storefront/app/api/store-settings/route.ts',{
 '../../../lib/public-store':{publicStore:()=>({slug:'fixture',client:{rpc:async name=>name==='store_public_settings_m7'?{data:publicSettings,error:null}:{data:{brandId:'brand'},error:null}}})},
 '../../../lib/payment-availability':{paymentAvailability:async()=>({mode:'test',ready:true,message:''})},
 '../../../lib/carrier-quote-guard':guard,'../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>false},
 '../../../../../packages/own-storefront/stripe-runtime':{storePurchasesBlocked:()=>false}
},env);
for(const [flag,expected] of [[undefined,false],['false',false],['true',true],['invalid',true]]){
 if(flag===undefined)delete env.STOREFRONT_REQUIRE_CARRIER_QUOTE;else env.STOREFRONT_REQUIRE_CARRIER_QUOTE=flag;
 const body=await (await settingsRoute.GET()).json();assert.equal(body.shippingQuoteRequired,expected);assert.equal(typeof body.shippingQuoteRequired,'boolean');
}
delete env.STOREFRONT_REQUIRE_CARRIER_QUOTE;

const id='00000000-0000-4000-8000-000000000001',attempt='00000000-0000-4000-8000-000000000002';
let pending=null,quotes=0,created=0,continued=0,cancelled=0;
const db={rpc:async name=>{if(name==='store_orders_expire_m6')return {error:null};if(name==='store_order_create_m7'){created++;return {data:{id},error:null};}if(name==='store_order_resolve_m6'){cancelled++;return {data:{id},error:null};}throw Error('Unexpected RPC '+name);}};
const server={checkoutOrigin:()=> 'https://store.example.test',checkoutStore:()=>({slug:'fixture',db}),ownerHash:()=> 'owner',ownedOrder:async()=>pending,continueOrder:async order=>{continued++;return {order,url:'https://checkout.stripe.com/synthetic'};},operationQuote:async(_lines,_owner,contact)=>{quotes++;return {ready:true,quoteId:contact?'synthetic-quote':null,shippingCents:contact?1234:null};},safeOrder:o=>o,shippingRequestHash:()=> 'hash'};
const jar={get:()=>({value:'a'.repeat(64)}),set:()=>{}};
const checkout=load('apps/magenta-storefront/app/api/checkout/route.ts',{
 'next/headers':{cookies:async()=>jar},'node:crypto':{randomBytes:()=>{throw Error('Unexpected random');}},'node:util':{isDeepStrictEqual:()=>true},
 '../../../../../packages/own-storefront/checkout-contract':{checkoutLines:v=>v,checkoutContact:v=>v,purchaseEvent:()=>null},
 '../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},'../../../../../packages/own-storefront/stripe-runtime':{storePurchasesBlocked:()=>false},
 '../../../lib/carrier-quote-guard':guard,'../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>false},'../../../lib/payment-availability':{paymentAvailability:async()=>({ready:true,message:''})},'../../../../../packages/own-storefront/refund-summary':{summarizeRefunds:()=>({state:'unknown'}),unknownRefundSummary:()=>({state:'unknown'})},'../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false},'../../../lib/checkout-server':server
},env);
const call=(action,delivery='SHIPPING',contact=true)=>checkout.POST(new Request('https://store.example.test/api/checkout',{method:'POST',headers:{origin:'https://store.example.test'},body:JSON.stringify({action,delivery,method:'STRIPE',lines:[],...(contact?{contact:{}}:{}),attempt,order:id})}));
// No opt-in, or explicitly false: behavior remains the existing one.
assert.equal((await call('quote')).status,200);assert.equal((await call('pay')).status,200);assert.equal(created,1);
env.STOREFRONT_REQUIRE_CARRIER_QUOTE='false';assert.equal((await call('quote')).status,200);
env.STOREFRONT_REQUIRE_CARRIER_QUOTE='true';
const beforeQuotes=quotes,beforeCreated=created;
let response=await call('quote');assert.equal(response.status,409);const denied=await response.json();assert.equal(denied.code,'STORE_CARRIER_QUOTE_UNAVAILABLE');assert.match(denied.error,/envío aún no está disponible/i);
response=await call('pay');assert.equal(response.status,409);assert.equal(quotes,beforeQuotes);assert.equal(created,beforeCreated);
// A bag without a delivery address stays readable and cannot display a fixed fee.
response=await call('quote','SHIPPING',false);assert.equal(response.status,200);assert.equal((await response.json()).shippingCents,null);
// Pickup continues to quote and create orders as before.
assert.equal((await call('quote','PICKUP')).status,200);assert.equal((await call('pay','PICKUP')).status,200);assert.equal(created,beforeCreated+1);
// Replays, resume, cancel and payment webhooks are not gated by this change.
pending={id,status:'PENDING',request:{lines:[],contact:{}},delivery_method:'SHIPPING',payment_method:'STRIPE'};
const beforeContinued=continued;
assert.equal((await call('pay')).status,200);assert.equal((await call('resume')).status,200);assert.equal((await call('cancel')).status,200);assert.equal(continued,beforeContinued+2);assert.equal(cancelled,1);
pending=null;env.STOREFRONT_REQUIRE_CARRIER_QUOTE='invalid';assert.equal((await call('quote')).status,409);assert.equal((await call('pay')).status,409);assert.equal((await call('quote','PICKUP')).status,200);

// Exercise the real client component with synthetic hooks and transport: a
// rejected re-quote clears only the stale amount, never the bag or order.
const require=createRequire(import.meta.url),slots=[],effects=[];let cursor=0,tree,replyCode='STORE_CARRIER_QUOTE_UNAVAILABLE';
const react={useState:init=>{const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},useRef:init=>{const i=cursor++;return slots[i]??(slots[i]={current:init});},useEffect:effect=>effects.push(effect)};
const contact={name:'',email:'',phone:'',line1:'',line2:'',city:'',state:'',postalCode:'',country:''};
const oldQuote={items:[],currency:'MXN',subtotalCents:10000,discountCents:0,shippingCents:1234,totalCents:11234,quoteId:'old',ready:true,blockers:[]};
const componentDeps={react,'react/jsx-runtime':require('react/jsx-runtime'),'./bag':{readBag:()=>[],editBag:async()=>[],boundBagCheckoutOrder:()=>undefined},'./checkout-contract':{emptyContact:()=>({...contact}),money:n=>String(n)},'./operations-contract':{orderStatusLabels:{}},'./shipping-options':{ShippingOptions:()=>null},'./product-contract':{variantAttributesLabel:(_options,fallback)=>fallback},'./order-summary':{OrderSummary:()=>null,OrderPhoto:()=>null},'./movement-arrow':{MovementArrow:()=>null}};
const componentModule={exports:{}};
const componentJs=ts.transpileModule(fs.readFileSync('packages/own-storefront/checkout.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
vm.runInNewContext(componentJs,{module:componentModule,exports:componentModule.exports,Error,URL,AbortController,console,fetch:async()=>({ok:false,json:async()=>({code:replyCode,error:'Envío no disponible'})}),require:name=>{assert.ok(name in componentDeps,name);return componentDeps[name];}});
function render(){cursor=0;effects.length=0;tree=componentModule.exports.Checkout({brandId:'fixture',preview:true});}
function nodes(value,out=[]){if(Array.isArray(value)){value.forEach(item=>nodes(item,out));return out;}if(!value||typeof value!=='object')return out;out.push(value);nodes(value.props?.children,out);return out;}
render();slots[0]=[{variantId:id,productId:id,quantity:1}];slots[1]=oldQuote;slots[10]={mode:'test',ready:true,message:''};slots[11]={shipping:{enabled:true,minDays:1,maxDays:3},pickup:{enabled:true},payments:{stripe:true}};
slots[14]=true;render();let shippingOption=nodes(tree).find(node=>node.type==='option'&&node.props.value==='SHIPPING');assert.equal(shippingOption.props.children,'Envío · no disponible');assert.equal(shippingOption.props.disabled,true);
slots[14]=false;render();shippingOption=nodes(tree).find(node=>node.type==='option'&&node.props.value==='SHIPPING');assert.equal(shippingOption.props.children,'Envío · 1–3 días');assert.equal(shippingOption.props.disabled,false);
render();const form=nodes(tree).find(node=>node.type==='form');assert.ok(form);form.props.onSubmit({preventDefault(){}});for(let i=0;i<30;i++)await Promise.resolve();
assert.equal(slots[1],null);assert.equal(slots[0].length,1);assert.equal(slots[3],null);
slots[1]=oldQuote;replyCode='OTHER_FAILURE';render();nodes(tree).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});for(let i=0;i<30;i++)await Promise.resolve();assert.equal(slots[1],oldQuote);

// The same component initializes pickup when shipping is unavailable; an
// absent/false boolean retains the original shipping-first behavior.
async function checkInitialDelivery(flag,expected){
 const state=[],queued=[];let at=0;
 const hooks={useState:init=>{const i=at++;if(!(i in state))state[i]=typeof init==='function'?init():init;return [state[i],v=>{state[i]=typeof v==='function'?v(state[i]):v;}];},useRef:init=>{const i=at++;return state[i]??(state[i]={current:init});},useEffect:effect=>queued.push(effect)};
 const deps={...componentDeps,react:hooks};const compiled={exports:{}};
 const fakeFetch=async url=>({ok:true,json:async()=>url==='/api/store-settings'?{settings:publicSettings,payment:{mode:'test',ready:true,message:''},...(flag===undefined?{}:{shippingQuoteRequired:flag})}:url==='/api/checkout'?{order:null}:{ready:true}});
 vm.runInNewContext(componentJs,{module:compiled,exports:compiled.exports,Error,URL,AbortController,console,fetch:fakeFetch,require:name=>{assert.ok(name in deps,name);return deps[name];}});
 at=0;compiled.exports.Checkout({brandId:'fixture'});assert.equal(queued.length,2);queued[0]();for(let i=0;i<50;i++)await Promise.resolve();
 assert.equal(state[12],expected);assert.equal(state[14],flag===true);
}
await checkInitialDelivery(true,'PICKUP');await checkInitialDelivery(false,'SHIPPING');await checkInitialDelivery(undefined,'SHIPPING');
console.log('PASS opt-in carrier-quote guard: fixed shipping blocked with clear message, no opt-in unchanged, invalid fails closed, pickup and previous attempts preserved. Synthetic handlers only.');
