// Local-only, synthetic browser storage and locks. No backend or payment calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=fs.readFileSync('packages/own-storefront/bag.ts','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const brand='11111111-1111-4111-8111-111111111111',otherBrand='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const product='22222222-2222-4222-8222-222222222222',variant='33333333-3333-4333-8333-333333333333',second='55555555-5555-4555-8555-555555555555';
const order='44444444-4444-4444-8444-444444444444',otherOrder='66666666-6666-4666-8666-666666666666',digest='a'.repeat(64);
const data=new Map(),locks=new Map(),events=[];let serial=0,validationGate,storageDenied=false;
const storage={getItem:key=>data.has(key)?data.get(key):null,setItem:(key,value)=>{if(storageDenied)throw Error('storage denied');data.set(key,String(value));},removeItem:key=>data.delete(key)};
const lockManager={request:(key,fn)=>{const next=(locks.get(key)??Promise.resolve()).then(fn,fn);locks.set(key,next.catch(()=>{}));return next;}};
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const make=(withLocks=true,withSession=true,sessionControl={})=>{
 const fixtureModule={exports:{}};
 const sessionData=new Map();
 const sessionStorage={getItem:key=>{if(sessionControl.denied)throw Error('session denied');return sessionData.has(key)?sessionData.get(key):null;},setItem:(key,value)=>{if(sessionControl.denied)throw Error('session denied');sessionData.set(key,String(value));},removeItem:key=>{if(sessionControl.denied)throw Error('session denied');sessionData.delete(key);}};
 const context={module:fixtureModule,exports:fixtureModule.exports,require:name=>{assert.equal(name,'./product-contract');return {uuidPattern};},
  localStorage:storage,navigator:withLocks?{locks:lockManager}:{},crypto:{randomUUID:()=>`00000000-0000-4000-8000-${(++serial).toString().padStart(12,'0')}`},
  window:{dispatchEvent:event=>events.push(event.detail)},CustomEvent:class{constructor(_name,opts){this.detail=opts.detail;}},
  fetch:async(_url,request)=>{if(validationGate)await validationGate;return {ok:true,json:async()=>({...JSON.parse(request.body),brandId:brand})};},Map,Set,JSON,Promise,Error,Number,Math};
 if(withSession)context.sessionStorage=sessionStorage;
 vm.runInNewContext(code,context,{filename:'bag.ts'});return fixtureModule.exports;
};
const a=make(),b=make(),noLocks=make(false),line={productId:product,variantId:variant,quantity:5};
const put=(api,slug,lines)=>storage.setItem(api.bagKey(slug),JSON.stringify(lines));
const view=(api,slug)=>JSON.parse(JSON.stringify(api.readBag(slug)));

// PAID for the exact bound attempt clears exactly its unchanged bag and does
// not affect another brand. Repeated confirmation is harmless.
put(a,brand,[line]);put(a,otherBrand,[{...line,quantity:2}]);
let attempt=await a.beginBagCheckout(brand,[line],digest);await a.bindBagCheckoutOrder(brand,attempt,order);
const stamped=storage.getItem(a.bagKey(brand));assert.equal(await b.beginBagCheckout(brand,[line],digest),attempt);assert.equal(storage.getItem(a.bagKey(brand)),stamped,'retry must preserve the original bag version');
assert.equal(await a.finishPaidBag(brand,otherOrder),false);assert.deepEqual(view(a,brand),[line]);
assert.equal(await a.finishPaidBag(brand,order),true);assert.deepEqual(view(a,brand),[]);assert.equal(await a.finishPaidBag(brand,order),false);
assert.deepEqual(view(a,otherBrand),[{...line,quantity:2}]);assert.ok(events.includes(brand));

// A new line, or removing and recreating the identical line, is a new bag;
// a late confirmation for the old order must never clear it.
for(const mode of ['new-line','remove-and-recreate']){
 data.clear();put(a,brand,[line]);attempt=await a.beginBagCheckout(brand,[line],digest);await a.bindBagCheckoutOrder(brand,attempt,order);
 if(mode==='new-line')await b.addToBag(brand,product,second,2);
 else {await b.editBag(brand,variant,0);await b.addToBag(brand,product,variant,5);}
 const before=view(a,brand);assert.equal(await a.finishPaidBag(brand,order),false);assert.deepEqual(view(a,brand),before);
 assert.notEqual(await a.beginBagCheckout(brand,before,digest),attempt,'a later deliberate purchase must not reuse a completed order attempt');
}

// An old, unbound attempt and a browser without cross-tab locking preserve
// the selection. The explicit user action can empty the historical bag.
data.clear();put(a,brand,[line]);storage.setItem('store.attempt.v1.'+brand,JSON.stringify({digest,id:'77777777-7777-4777-8777-777777777777'}));
attempt=await a.beginBagCheckout(brand,[line],digest);await a.bindBagCheckoutOrder(brand,attempt,order);assert.equal(await a.finishPaidBag(brand,order),false);assert.deepEqual(view(a,brand),[line]);
assert.notEqual(await a.beginBagCheckout(brand,[line],digest),attempt,'a legacy paid order must not prevent a later deliberate purchase');
assert.equal((await a.emptyBag(brand)).persisted,true);assert.deepEqual(view(a,brand),[]);
// Without Web Locks, a confirmed payment never erases the bag or shared
// attempt. Each tab can start and retry a separate deliberate purchase.
data.clear();const noLocksOther=make(false);put(noLocks,brand,[line]);attempt=await noLocks.beginBagCheckout(brand,[line],digest);await noLocks.bindBagCheckoutOrder(brand,attempt,order);
const sharedPaid=storage.getItem('store.attempt.v1.'+brand);
assert.equal(await noLocks.finishPaidBag(brand,order),false);assert.deepEqual(view(noLocks,brand),[line]);
assert.equal(await noLocksOther.finishPaidBag(brand,order),false);
const secondA=await noLocks.beginBagCheckout(brand,[line],digest),secondB=await noLocksOther.beginBagCheckout(brand,[line],digest);
assert.notEqual(secondA,attempt);assert.notEqual(secondB,attempt);assert.notEqual(secondA,secondB);
assert.equal(await noLocks.beginBagCheckout(brand,[line],digest),secondA,'retry must reuse the in-flight tab attempt');
assert.equal(await noLocksOther.beginBagCheckout(brand,[line],digest),secondB,'the other tab retains its retry identity');
await noLocks.bindBagCheckoutOrder(brand,secondA,otherOrder);
assert.equal(noLocks.boundBagCheckoutOrder(brand),otherOrder);assert.equal(noLocksOther.boundBagCheckoutOrder(brand),undefined);
assert.equal(storage.getItem('store.attempt.v1.'+brand),sharedPaid,'the other tab and shared record are untouched');
await assert.rejects(noLocks.beginBagCheckout(brand,[line],'b'.repeat(64)),/intento pendiente/);
assert.equal(noLocks.boundBagCheckoutOrder(brand),otherOrder,'a changed basket must not overwrite a pending tab order');
await noLocks.finishClosedBagAttempt(brand,otherOrder);
assert.notEqual(await noLocks.beginBagCheckout(brand,[line],'b'.repeat(64)),secondA,'a verified cancellation permits a new attempt');
assert.equal(storage.getItem('store.attempt.v1.'+brand),sharedPaid,'cancelling a tab order must not alter the shared attempt');
assert.equal((await noLocks.emptyBag(brand)).persisted,true);assert.deepEqual(view(noLocks,brand),[]);

// No tab-local storage: preserve the shared attempt and report a safe error
// instead of silently reusing an already-paid attempt for a second purchase.
data.clear();const noSession=make(false,false);put(noSession,brand,[line]);attempt=await noSession.beginBagCheckout(brand,[line],digest);await noSession.bindBagCheckoutOrder(brand,attempt,order);
const beforeNoSession=storage.getItem('store.attempt.v1.'+brand);assert.equal(await noSession.finishPaidBag(brand,order),false);
await assert.rejects(noSession.beginBagCheckout(brand,[line],digest),/nueva compra de forma segura/);
assert.equal(storage.getItem('store.attempt.v1.'+brand),beforeNoSession);assert.deepEqual(view(noSession,brand),[line]);

// Another tab can change selection while the shared attempt is still being
// submitted, before it has received an order id. Never replace that record.
data.clear();const submitting=make(false),changing=make(false);put(submitting,brand,[line]);
const firstInFlight=await submitting.beginBagCheckout(brand,[line],digest),sharedInFlight=storage.getItem('store.attempt.v1.'+brand);
const changedAttempt=await changing.beginBagCheckout(brand,[{...line,quantity:6}],'c'.repeat(64));
assert.notEqual(changedAttempt,firstInFlight);assert.equal(storage.getItem('store.attempt.v1.'+brand),sharedInFlight);
await submitting.bindBagCheckoutOrder(brand,firstInFlight,order);assert.equal(submitting.boundBagCheckoutOrder(brand),order);
assert.equal(changing.boundBagCheckoutOrder(brand),undefined);

// If tab storage later becomes inaccessible, an old shared attempt is not a
// safe recovery substitute for the newer pending order.
data.clear();const sessionControl={denied:false},lostSession=make(false,true,sessionControl);put(lostSession,brand,[line]);
attempt=await lostSession.beginBagCheckout(brand,[line],digest);await lostSession.bindBagCheckoutOrder(brand,attempt,order);await lostSession.finishPaidBag(brand,order);
const newTabAttempt=await lostSession.beginBagCheckout(brand,[line],digest);await lostSession.bindBagCheckoutOrder(brand,newTabAttempt,otherOrder);
sessionControl.denied=true;await assert.rejects(lostSession.beginBagCheckout(brand,[line],digest),/recuperar el intento/);
assert.equal(JSON.parse(storage.getItem('store.attempt.v1.'+brand)).id,attempt);assert.deepEqual(view(lostSession,brand),[line]);
sessionControl.denied=false;assert.equal(lostSession.boundBagCheckoutOrder(brand),otherOrder);

// When browser storage is denied, starting payment still fails closed. An
// explicit empty can fall back to memory and reports that it was not saved.
data.clear();const denied=make();put(denied,brand,[line]);storageDenied=true;
await assert.rejects(denied.beginBagCheckout(brand,[line],digest));assert.equal((await denied.emptyBag(brand)).persisted,false);assert.deepEqual(view(denied,brand),[]);storageDenied=false;

// Recovery from a pending order belonging to another attempt must not bind
// or erase it; rebinding one attempt to a different order is refused.
data.clear();put(a,brand,[line]);attempt=await a.beginBagCheckout(brand,[line],digest);await a.bindBagCheckoutOrder(brand,attempt,order);await a.bindBagCheckoutOrder(brand,attempt,otherOrder);
assert.equal(await a.finishPaidBag(brand,otherOrder),false);assert.equal(await a.finishPaidBag(brand,order),true);

// An in-flight addition in a second tab holds the same lock. The paid cleanup
// runs afterward and sees the changed version rather than deleting the add.
data.clear();put(a,brand,[line]);attempt=await a.beginBagCheckout(brand,[line],digest);await a.bindBagCheckoutOrder(brand,attempt,order);
let release;validationGate=new Promise(resolve=>{release=resolve;});const added=b.addToBag(brand,product,second,2);await new Promise(resolve=>setTimeout(resolve,0));
const finish=a.finishPaidBag(brand,order);release();await added;assert.equal(await finish,false);assert.equal(view(a,brand).length,2);validationGate=undefined;
console.log('PASS paid bag cleanup: exact bound attempt, brand isolation, changed/recreated bag, legacy, no locks, wrong order and concurrent tab. Synthetic storage and transport.');
