import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url),cache=new Map();
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;const require=name=>{if(!name.startsWith('.'))return nativeRequire(name);const base=path.resolve(path.dirname(file),name);for(const ext of ['.ts','.tsx'])if(fs.existsSync(base+ext))return load(base+ext);throw Error(name);};vm.runInNewContext(js,{module:m,exports:m.exports,require,Intl,console,URL,URLSearchParams});return m.exports;}
const {checkoutContact,emptyContact}=load('packages/own-storefront/checkout-contract.ts');
const contact={...emptyContact(),name:'Comprador',email:'test@example.invalid',phone:'5555555555'};
const pickup=checkoutContact(contact,'PICKUP');
assert.equal(pickup.name,'Comprador');assert.equal(pickup.country,'');assert.equal(pickup.line1,'');
assert.throws(()=>checkoutContact(contact,'SHIPPING'));assert.throws(()=>checkoutContact(contact));
assert.throws(()=>checkoutContact({...contact,email:'bad'},'PICKUP'));assert.throws(()=>checkoutContact({...contact,phone:''},'PICKUP'));
const shipping={...contact,line1:'Calle',city:'Ciudad',state:'Estado',postalCode:'12345',country:'MX'};
assert.equal(checkoutContact(shipping,'SHIPPING').country,'MX');assert.throws(()=>checkoutContact({...shipping,country:''},'SHIPPING'));
// Exercise the actual HTTP route in both deployed paths. Database operations
// are mocked; no payment is attempted or RPC executed on a remote server.
const id='00000000-0000-4000-8000-000000000001',quote='00000000-0000-4000-8000-000000000002',hash='a'.repeat(64);
const lines=[{productId:id,variantId:id,quantity:1}];let confirmed=true,calls=[];
const db={rpc:async(name,args)=>{calls.push({name,args});if(name==='store_orders_expire_m6')return {data:null};if(name==='store_request_hash_v1')return {data:hash};if(name==='store_shipping_quote_register_v1')return {data:[{id:quote}]};if(name==='store_quote_confirm_v1')return {data:{brandId:id,ready:true,blockers:[]}};throw Error('Unexpected RPC '+name);}};
const server={checkoutOrigin:()=> 'https://test.invalid',checkoutStore:()=>({slug:'fixture',db}),ownerHash:()=>hash,ownedOrder:async()=>null,continueOrder:()=>{},safeOrder:o=>o,shippingRequestHash:()=>hash,operationQuote:async(_lines,_owner,parsed,delivery)=>{calls.push({name:'m7',args:{parsed,delivery}});return {ready:true};}};
const dep={'next/headers':{cookies:async()=>({get:()=>({value:hash}),set(){}})},'node:crypto':nativeRequire('node:crypto'),'node:util':nativeRequire('node:util'),
 '../../../../../packages/own-storefront/checkout-contract':{checkoutContact,checkoutLines:v=>v,purchaseEvent:()=>null},'../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f-]{36}$/},'../../../../../packages/own-storefront/stripe-runtime':{storePurchasesBlocked:()=>true},
 '../../../lib/carrier-quote-guard':{carrierIntegrationEnabled:()=>false,carrierQuoteRequired:()=>true},'../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>confirmed},'../../../lib/payment-availability':{paymentAvailability:async()=>({ready:true})},'../../../../../packages/own-storefront/refund-summary':{summarizeRefunds:()=>null,unknownRefundSummary:()=>null},'../../../../../packages/own-storefront/refund-summary-server':{refundSummaryEnabled:()=>false},'../../../lib/checkout-server':server};
const routeModule={exports:{}},routeSource=ts.transpileModule(fs.readFileSync('apps/magenta-storefront/app/api/checkout/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(routeSource,{module:routeModule,exports:routeModule.exports,require:name=>{assert.ok(name in dep,name);return dep[name];},Request,Response,URL,Date,Error,console});
const quoteRequest=delivery=>routeModule.exports.POST(new Request('https://test.invalid/api/checkout',{method:'POST',headers:{origin:'https://test.invalid'},body:JSON.stringify({action:'quote',lines,contact,delivery,method:'STRIPE'})}));
let response=await quoteRequest('PICKUP');assert.equal(response.status,200);assert.equal(calls.find(x=>x.name==='store_request_hash_v1').args.p_contact.line1,'');assert.equal(calls.find(x=>x.name==='store_quote_confirm_v1').args.p_contact.country,'');
confirmed=false;calls=[];response=await quoteRequest('PICKUP');assert.equal(response.status,200);assert.equal(calls.find(x=>x.name==='m7').args.parsed.line1,'');assert.equal(calls.find(x=>x.name==='m7').args.delivery,'PICKUP');
calls=[];response=await quoteRequest('SHIPPING');assert.notEqual(response.status,200);assert.ok(!calls.some(x=>x.name==='m7'||x.name==='store_quote_confirm_v1'));
const {customerOrderState,OrderSummary}=load('packages/own-storefront/order-summary.tsx');
const {renderToStaticMarkup}=nativeRequire('react-dom/server');
const React=nativeRequire('react');
const item={product_id:'p1',variant_id:'v1',quantity:5,unit_cents:6500,snapshot:{name:'Modelo',variantName:'S ? Azul',options:{color:'Azul',talla:'S'},retailUnitCents:7500}};
const order={id:'11111111-1111-4111-8111-111111111111',status:'PAID',total_cents:32500,subtotal_cents:32500,shipping_cents:0,currency:'MXN',expires_at:'2030-01-01',delivery_method:'PICKUP',preparation_status:'NEW',delivery_status:'PENDING',items:[item]};
assert.equal(customerOrderState(order).title,'Gracias por tu compra');
for(const [override,expected] of [[{status:'PENDING'},'Pago pendiente'],[{status:'PAYMENT_REVIEW'},'Pago en revisión'],[{status:'FAILED'},'Pago fallido'],[{preparation_status:'CANCELLED'},'Pedido cancelado'],[{refundSummary:{state:'known',confirmedCents:32500}},'Pedido reembolsado']])assert.equal(customerOrderState({...order,...override}).title,expected);
assert.equal(customerOrderState({...order,refund_required:true}).title,'Devolución por confirmar');
assert.equal(customerOrderState({...order,refund_required:true,refundSummary:{state:'known',confirmedCents:32500}}).title,'Pedido reembolsado');
const render=payload=>renderToStaticMarkup(React.createElement(OrderSummary,{order:payload,media:{},busy:false,onRefresh(){},onResume(){},onCancel(){}}));
const html=render(order);assert.match(html,/Gracias por tu compra/);assert.match(html,/Precio regular/);assert.match(html,/Descuento/);assert.match(html,/Azul/);assert.match(html,/Listo para recoger/);assert.doesNotMatch(render({...order,status:'PENDING'}),/Gracias por tu compra/);assert.doesNotMatch(render({...order,preparation_status:'CANCELLED'}),/Gracias por tu compra/);
assert.doesNotMatch(render({...order,refund_required:true}),/Gracias por tu compra|Listo para recoger/);
const unknown=render({...order,delivery_method:undefined});assert.doesNotMatch(unknown,/Listo para recoger|Enviado|avance de tu entrega/);assert.match(unknown,/avance de tu pedido/);
const many=render({...order,items:Array.from({length:10},(_,i)=>({...item,variant_id:'v'+i,snapshot:{...item.snapshot,variantName:'S '+i}}))});assert.equal((many.match(/5 piezas/g)||[]).length,10);
console.log('PASS: contacto pickup/envío, estados reales, variantes, snapshots y diez líneas; sin pago ni red.');
