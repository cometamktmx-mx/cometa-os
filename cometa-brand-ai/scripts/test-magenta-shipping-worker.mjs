import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=readFileSync('apps/magenta-storefront/lib/shipping-worker.ts','utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={exports:{}};
vm.runInNewContext(js,{module:mod,exports:mod.exports,Set,Array,Number});
const {dispatchShippingOnce:dispatch,reconcileShipping:reconcile}=mod.exports;

const scope={brandId:'11111111-1111-4111-8111-111111111111',locationId:'22222222-2222-4222-8222-222222222222',
 orderId:'33333333-3333-4333-8333-333333333333',jobId:'44444444-4444-4444-8444-444444444444'};
const permit={...scope,attemptId:'55555555-5555-4555-8555-555555555555',accountKey:'a'.repeat(64),
 mode:'test',quotationId:'quote_test',rateId:'rate_test',currency:'MXN',costCents:12500,
 requestDigest:'b'.repeat(64),packageKeys:['c'.repeat(64),'d'.repeat(64)]};
const evidence={attemptId:permit.attemptId,accountKey:permit.accountKey,mode:'test',quotationId:'quote_test',rateId:'rate_test',
 currency:'MXN',costCents:12500,requestDigest:permit.requestDigest,packages:permit.packageKeys.map((key,i)=>
  ({packageKey:key,shipmentReference:'shipment_'+i,labelReference:'label_'+i,trackingReference:'tracking_'+i}))};
const copy=value=>structuredClone(value);

// This fake models the promised CAS boundary; it is not a PostgreSQL test and
// neither proves transactional revalidation nor any provider contract.
function fixture(){
 let phase='READY', sends=0, lookups=0, cancels=false, stored=null, failClaimAck=false, failCompleteAck=false, result=copy(evidence);
 const ledger={
  async claim(){ if(phase!=='READY')return {kind:'NOT_CLAIMED'};phase='IN_FLIGHT';
   if(failClaimAck)throw Error('lost commit response');return {kind:'CLAIMED',permit:copy(permit)};},
  async markUnknown(){ if(phase==='IN_FLIGHT')phase='UNKNOWN';},
  async complete(_scope,_permit,value){ if(!['IN_FLIGHT','UNKNOWN'].includes(phase))return 'REVIEW_REQUIRED';
   stored=copy(value);phase=cancels?'REVIEW':'RECORDED';if(failCompleteAck)throw Error('lost commit response');
   return cancels?'REVIEW_REQUIRED':'RECORDED';},
  async readUncertain(){return phase==='RECORDED'?'RECORDED':['IN_FLIGHT','UNKNOWN'].includes(phase)?copy(permit):null;},
 };
 const provider={async sendOnce(){sends++;if(result instanceof Error)throw result;return copy(result);},
  async lookup(){lookups++;if(result instanceof Error)throw result;return copy(result);}};
 return {ledger,provider,get phase(){return phase},get sends(){return sends},get lookups(){return lookups},get stored(){return stored},
  set result(v){result=v},set failClaimAck(v){failClaimAck=v},set failCompleteAck(v){failCompleteAck=v},set cancels(v){cancels=v}};
}

{
 const f=fixture();const r=await Promise.all([dispatch(scope,f.ledger,f.provider),dispatch(scope,f.ledger,f.provider)]);
 assert.deepEqual([...r].sort(),['NOT_CLAIMED','RECORDED']);assert.equal(f.sends,1);assert.equal(f.phase,'RECORDED');
 assert.equal(f.stored.packages.length,2); // One operation may produce multiple labels.
}
{
 const f=fixture();f.failClaimAck=true;
 assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.sends,0);
 assert.equal(await dispatch(scope,f.ledger,f.provider),'NOT_CLAIMED');assert.equal(f.sends,0);
}
{
 const f=fixture();f.result=Error('provider accepted but ACK lost');
 assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.sends,1);assert.equal(f.phase,'UNKNOWN');
 assert.equal(await dispatch(scope,f.ledger,f.provider),'NOT_CLAIMED');assert.equal(f.sends,1);
 f.result=null;assert.equal(await reconcile(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.sends,1);
 f.result=copy(evidence);assert.equal(await reconcile(scope,f.ledger,f.provider),'RECORDED');
 assert.equal(f.lookups,2);assert.equal(f.sends,1);
}
{
 const f=fixture();f.failCompleteAck=true;
 assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.phase,'RECORDED');
 assert.equal(await dispatch(scope,f.ledger,f.provider),'NOT_CLAIMED');assert.equal(f.sends,1);
 assert.equal(await reconcile(scope,f.ledger,f.provider),'RECORDED');assert.equal(f.lookups,0);assert.equal(f.sends,1);
}
{
 const f=fixture();f.cancels=true;
 assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.phase,'REVIEW');assert.equal(f.sends,1);
}
for (const mutation of [
 e=>e.accountKey='f'.repeat(64),e=>e.mode='live',e=>e.rateId='other',e=>e.quotationId='other',
 e=>e.costCents++,e=>e.currency='USD',e=>e.requestDigest='f'.repeat(64),e=>e.attemptId=scope.orderId,
 e=>e.packages.pop(),e=>e.packages[1].packageKey=e.packages[0].packageKey,
 e=>e.packages[0].labelReference='',e=>e.packages[0].trackingReference='',
]){
 const f=fixture();const bad=copy(evidence);mutation(bad);f.result=bad;
 assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.phase,'UNKNOWN');
 assert.equal(f.sends,1);assert.equal(f.stored,null);
}
{
 const f=fixture();const bad={...scope,locationId:'not-a-uuid'};
 assert.equal(await dispatch(bad,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.phase,'READY');assert.equal(f.sends,0);
}
{
 const f=fixture();const original=f.ledger.claim;f.ledger.claim=async s=>{const result=await original(s);result.permit.locationId=scope.brandId;return result};
 assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.sends,0);
}
{
 const f=fixture();f.provider.sendOnce=async p=>{assert.ok(Object.isFrozen(p));assert.ok(Object.isFrozen(p.packageKeys));
  try{p.rateId='forged'}catch{}try{p.packageKeys.push('f'.repeat(64))}catch{}return copy(evidence)};
 assert.equal(await dispatch(scope,f.ledger,f.provider),'RECORDED');assert.equal(f.stored.rateId,'rate_test');
}
{
 const f=fixture();const bad=copy(evidence);Object.defineProperty(bad,'packages',{get(){throw Error('invalid response')}});
 f.provider.sendOnce=async()=>bad;
 assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.phase,'UNKNOWN');
}
console.log('PASS: isolated shipping worker, one-use claim, uncertain ACK, read-only reconciliation and evidence binding (fake ledger/provider)');
