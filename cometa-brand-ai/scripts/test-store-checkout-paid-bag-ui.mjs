// Exercises the real checkout component's decisions with synthetic hooks and
// transport; it does not contact a provider or require a browser session.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),jsx=require('react/jsx-runtime');
const source=fs.readFileSync('packages/own-storefront/checkout.tsx','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const brand='11111111-1111-4111-8111-111111111111',order='44444444-4444-4444-8444-444444444444',attempt='77777777-7777-4777-8777-777777777777';
const line={productId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',quantity:1};
const responseOrder=status=>({id:order,status,currency:'MXN',total_cents:100,expires_at:'2030-01-01T00:00:00Z'});
const find=(node,predicate)=>{if(!node||typeof node!=='object')return null;if(predicate(node))return node;for(const child of [node.props?.children].flat(Infinity)){const match=find(child,predicate);if(match)return match;}return null;};
function fixture({initialOrder=null,serverStatus='PENDING',postResult,preview=false,boundOrder,confirmEmpty=false,persistedEmpty=true,finishCleared=true}={}){
 let i=0;const effects=[],calls=[],setters=[],orderRows=[];
 const states={0:[line],1:{items:[],currency:'MXN',ready:true,blockers:[],fingerprint:'a'.repeat(64)},2:{name:'Synthetic'},3:initialOrder,4:false,8:{mode:'test',ready:true,message:''},9:null,10:'PICKUP',11:'STRIPE',14:true,18:confirmEmpty};
 const hooks={useState:init=>{const index=i++;const initial=Object.hasOwn(states,index)?states[index]:typeof init==='function'?init():init;return [initial,value=>{setters.push([index,value]);}];},useEffect:fn=>effects.push(fn),useRef:value=>({current:value})};
 const bag={readBag:()=>[line],editBag:async()=>[],emptyBag:async()=>{calls.push('empty');return {persisted:persistedEmpty};},boundBagCheckoutOrder:()=>boundOrder,beginBagCheckout:async()=>{calls.push('begin');return attempt;},bindBagCheckoutOrder:async(_b,a,o)=>calls.push(['bind',a,o]),finishPaidBag:async(_b,o)=>{calls.push(['finish',o]);return finishCleared;},finishClosedBagAttempt:async(_b,o)=>calls.push(['close',o])};
 const fixtureModule={exports:{}};let resolveInit;const initDone=new Promise(resolve=>{resolveInit=resolve;});
 const fetch=async(url,options={})=>{
  if(url==='/api/store-settings'){resolveInit();return {ok:true,json:async()=>({settings:null})};}
  if(options.method==='POST'){
   const body=JSON.parse(options.body);if(body.action==='session')return {ok:true,json:async()=>({ready:true})};
   calls.push(['post',body.action]);return {ok:true,json:async()=>postResult??({order:responseOrder(serverStatus)})};
  }
  orderRows.push(url);return {ok:true,json:async()=>({order:url.includes('?order=')?responseOrder(serverStatus):null})};
 };
 const deps={'react':hooks,'react/jsx-runtime':jsx,'./bag':bag,'./checkout-contract':{emptyContact:()=>({}),money:n=>String(n)},'./operations-contract':{orderStatusLabels:{}},'./shipping-options':{ShippingOptions:()=>null},'./refund-summary':{refundMessages:()=>[],formatRefundCents:()=>''},'./product-contract':{variantAttributesLabel:(_options,fallback)=>fallback},'./order-summary':{OrderSummary:'mock-order-summary'},'./movement-arrow':{MovementArrow:()=>null}};
 vm.runInNewContext(code,{module:fixtureModule,exports:fixtureModule.exports,require:name=>{assert.ok(name in deps,name);return deps[name];},fetch,AbortController,URL,Date,Error,console,TextEncoder,
  crypto:{subtle:{digest:async()=>new Uint8Array(32).buffer}},window:{location:{assign:url=>calls.push(['navigate',url])}}},{filename:'checkout.tsx'});
 const rendered=fixtureModule.exports.Checkout({brandId:brand,orderId:initialOrder?.id??'',preview});return {rendered,effects,calls,initDone,orderRows,setters};
}
for(const status of ['PENDING','PAYMENT_REVIEW','CANCELLED']){
 const f=fixture({initialOrder:responseOrder(status),serverStatus:status});f.effects[0]();await f.initDone;
 assert.ok(!f.calls.some(x=>Array.isArray(x)&&x[0]==='finish'),`${status} must preserve bag`);
}
{
 const f=fixture({initialOrder:responseOrder('PAID'),serverStatus:'PAID'});f.effects[0]();await f.initDone;
 assert.deepEqual(f.calls.filter(x=>Array.isArray(x)&&x[0]==='finish'),[['finish',order]]);
}
{
 const f=fixture({initialOrder:responseOrder('PAID'),serverStatus:'PAID',finishCleared:false});f.effects[0]();await f.initDone;
 assert.ok(f.setters.some(([i,value])=>i===7&&String(value).includes('Tu bolsa actual se conservó')),'manual fallback must be visible when safe automatic cleanup is unavailable');
}
{
 const f=fixture({initialOrder:responseOrder('PENDING'),serverStatus:'PAID'});
 const view=find(f.rendered,x=>x.type==='mock-order-summary');assert.ok(view);await view.props.onRefresh();
 assert.deepEqual(f.calls.filter(x=>Array.isArray(x)&&x[0]==='finish'),[['finish',order]]);
}
for(const status of ['PAID','PENDING','PAYMENT_REVIEW']){
 const f=fixture({boundOrder:order,serverStatus:status});f.effects[0]();await f.initDone;
 assert.equal(f.calls.filter(x=>Array.isArray(x)&&x[0]==='finish').length,status==='PAID'?1:0,`bag revisit must preserve ${status} orders`);
}
for(const recover of [false,true]){
 const f=fixture({postResult:{order:responseOrder('PENDING'),recover,url:recover?null:'https://checkout.stripe.com/synthetic'}});
 const button=find(f.rendered,x=>x.type==='button'&&String(x.props.children).includes('Ir al pago'));
 assert.ok(button,'payment button');await button.props.onClick();
 const bound=f.calls.filter(x=>Array.isArray(x)&&x[0]==='bind');assert.equal(bound.length,recover?0:1,'recovery for a different pending order must never bind the current bag');
 assert.ok(!f.calls.some(x=>Array.isArray(x)&&x[0]==='finish'),'pending payment must not clear bag');
}
{
 const f=fixture();const show=find(f.rendered,x=>x.type==='button'&&x.props.children==='Vaciar bolsa');assert.ok(show);show.props.onClick();
 assert.ok(!f.calls.includes('empty'),'opening confirmation must not erase the bag');
 const confirming=fixture({confirmEmpty:true});const keep=find(confirming.rendered,x=>x.type==='button'&&x.props.children==='Conservar bolsa');assert.ok(keep);keep.props.onClick();
 assert.ok(!confirming.calls.includes('empty'),'keeping the bag must not erase it');
 const clear=find(confirming.rendered,x=>x.type==='button'&&x.props.children==='Sí, vaciar bolsa');assert.ok(clear);clear.props.onClick();await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(confirming.calls.filter(x=>x==='empty').length,1);
 const volatile=fixture({confirmEmpty:true,persistedEmpty:false});const volatileClear=find(volatile.rendered,x=>x.type==='button'&&x.props.children==='Sí, vaciar bolsa');volatileClear.props.onClick();await new Promise(resolve=>setTimeout(resolve,0));
 assert.ok(volatile.setters.some(([i,value])=>i===7&&String(value).includes('solo en esta pestaña')),'user must see that the empty bag was not saved');
}
console.log('PASS checkout paid-bag decisions: owner-scoped PAID only, pending/review/cancel preserve, refresh, returned attempt binding and unrelated recovery. Synthetic transport.');
