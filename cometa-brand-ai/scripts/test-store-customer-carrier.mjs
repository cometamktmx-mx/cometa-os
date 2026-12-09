import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
function load(file,deps,jsx=false){const module={exports:{}},source=fs.readFileSync(file,'utf8');const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,...(jsx?{jsx:ts.JsxEmit.ReactJSX}:{})}}).outputText;vm.runInNewContext(js,{module,exports:module.exports,require:name=>{assert.ok(name in deps,`Unexpected dependency ${name}`);return deps[name];},process:{env:{STOREFRONT_BRAND_SLUG:'fixture',STOREFRONT_SUPABASE_URL:'https://test.invalid',STOREFRONT_SUPABASE_SERVICE_ROLE_KEY:'synthetic'}},URL,Request,Response,Date,Error,console});return module.exports;}
const orderId='11111111-1111-4111-8111-111111111111',brandId='22222222-2222-4222-8222-222222222222',quoteId='33333333-3333-4333-8333-333333333333',owner='a'.repeat(64),other='b'.repeat(64);
const parser=load('packages/own-storefront/order-carrier.ts',{});
const record={id:orderId,brand_id:brandId,owner_hash:owner,shipping_quote_id:quoteId};
const selected={id:quoteId,brand_id:brandId,owner_hash:owner,provider:'SKYDROPX',quote_metadata:{version:1,delivery:'SHIPPING',carrier:'Paquetería',serviceName:'Estándar',etaDays:3,providerId:'private-id'}};
let orderRow={...record},quoteRow={...selected},calls=[];
const db={from:table=>{const filters=[];const q={select:columns=>{q.columns=columns;return q;},eq:(key,value)=>{filters.push([key,value]);return q;},maybeSingle:async()=>{calls.push({table,columns:q.columns,filters});return {data:table==='store_orders'?orderRow:quoteRow,error:null};}};return q;}};
const server=load('apps/magenta-storefront/lib/checkout-server.ts',{'server-only':{},'@supabase/supabase-js':{createClient:()=>db},stripe:class {},'node:crypto':require('node:crypto'),'./payment-availability':{},'../../../packages/own-storefront/stripe-runtime':{},'../../../packages/own-storefront/order-carrier':parser});
const order={id:orderId,brand_id:brandId,owner_hash:owner,delivery_method:'SHIPPING'};
let result=await server.readCustomerOrderCarrierSelection(order);assert.equal(result.carrier,'Paquetería');assert.equal(result.etaDays,3);assert.deepEqual(Object.keys(result).sort(),['carrier','etaDays','serviceName']);
for(const table of ['store_orders','store_shipping_quotes']){const call=calls.find(c=>c.table===table);for(const pair of [['brand_id',brandId],['owner_hash',owner],['id',table==='store_orders'?orderId:quoteId]])assert.ok(call.filters.some(f=>f[0]===pair[0]&&f[1]===pair[1]));}
for(const [changedOrder,changedQuote] of [[{...record,owner_hash:other},selected],[record,{...selected,owner_hash:other}],[record,{...selected,brand_id:orderId}],[record,{...selected,id:orderId}],[record,{...selected,quote_metadata:{...selected.quote_metadata,etaDays:-1}}],[record,null],[{...record,shipping_quote_id:null},selected]]){orderRow=changedOrder;quoteRow=changedQuote;assert.equal(await server.readCustomerOrderCarrierSelection(order),null);}
calls=[];assert.equal(await server.readCustomerOrderCarrierSelection({...order,delivery_method:'PICKUP'}),null);assert.equal(calls.length,0);

let authorized=true,lookups=0;const safe={...order,status:'PAID',currency:'MXN',total_cents:10000};
const route=load('apps/magenta-storefront/app/api/checkout/route.ts',{
 'next/headers':{cookies:async()=>({get:()=>({value:owner})})},'node:crypto':require('node:crypto'),'node:util':require('node:util'),
 '../../../../../packages/own-storefront/checkout-contract':{purchaseEvent:()=>null},'../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},'../../../../../packages/own-storefront/stripe-runtime':{},'../../../lib/carrier-quote-guard':{},'../../../lib/confirmed-checkout':{},'../../../lib/payment-availability':{},'../../../../../packages/own-storefront/refund-summary':{},'../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false},
 '../../../lib/checkout-server':{checkoutStore:()=>({slug:'fixture',db:{from:()=>({select:()=>({eq:async()=>({data:[],error:null})})})}}),ownerHash:()=>owner,ownedOrder:async()=>authorized?safe:null,safeOrder:()=>({id:orderId,delivery_method:'SHIPPING'}),readCustomerOrderCarrierSelection:async()=>{lookups++;return {carrier:'Paquetería',serviceName:'Estándar',etaDays:3};}}
});
let response=await route.GET(new Request('https://test.invalid/api/checkout?order='+orderId));let body=await response.json();assert.equal(response.status,200);assert.equal(body.order.carrierSelection.serviceName,'Estándar');assert.equal(lookups,1);
authorized=false;lookups=0;response=await route.GET(new Request('https://test.invalid/api/checkout?order='+orderId));body=await response.json();assert.equal(body.order,null);assert.equal(lookups,0);

const React=require('react'),jsx=require('react/jsx-runtime'),{renderToStaticMarkup}=require('react-dom/server');
const summary=load('packages/own-storefront/order-summary.tsx',{'react':React,'react/jsx-runtime':jsx,'./checkout-contract':{money:n=>String(n)},'./product-contract':{variantAttributesLabel:()=>''},'./refund-summary':{refundMessages:()=>[],formatRefundCents:n=>String(n)}},true);
const render=carrierSelection=>renderToStaticMarkup(React.createElement(summary.OrderSummary,{order:{...safe,subtotal_cents:9000,shipping_cents:1000,expires_at:'2030-01-01',items:[],carrierSelection},media:{},busy:false,onRefresh(){},onResume(){},onCancel(){}}));
assert.match(render({carrier:'Paquetería',serviceName:'Estándar',etaDays:3}),/Paquetería.*Estándar/);assert.match(render({carrier:'Paquetería',serviceName:'Estándar',etaDays:3}),/Plazo estimado al cotizar/);assert.match(render(null),/Servicio no disponible en este registro/);
console.log('PASS servicio en pedido de comprador: dueño, marca y cotización aislados; ausencia y proyección mínima. Sin red ni pagos.');
