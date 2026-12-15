import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(path){const mod={exports:{}};const js=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(js,{module:mod,exports:mod.exports,Set,Array,Number,Object});return mod.exports;}
const {createShippingLedger}=load('apps/magenta-storefront/lib/shipping-ledger.ts');
const {dispatchShippingOnce:dispatch,reconcileShipping:reconcile}=load('apps/magenta-storefront/lib/shipping-worker.ts');
// The existing candidate queue uses order_id as its stable job identifier.
const scope={brandId:'11111111-1111-4111-8111-111111111111',locationId:'22222222-2222-4222-8222-222222222222',orderId:'33333333-3333-4333-8333-333333333333',jobId:'33333333-3333-4333-8333-333333333333'};
const p={...scope,attemptId:'55555555-5555-4555-8555-555555555555',accountKey:'a'.repeat(64),mode:'test',quotationId:'quote_test',rateId:'rate_test',currency:'MXN',costCents:100,requestDigest:'b'.repeat(64),packageKeys:['c'.repeat(64)]};
const evidence={attemptId:p.attemptId,accountKey:p.accountKey,mode:p.mode,quotationId:p.quotationId,rateId:p.rateId,currency:p.currency,costCents:p.costCents,requestDigest:p.requestDigest,packages:[{packageKey:p.packageKeys[0],shipmentReference:'shipment',labelReference:'label',trackingReference:'tracking'}]};
function fixture(){
 let phase='READY',calls=[],sends=0,lookups=0,dropClaim=false,dropSend=false,dropComplete=false,stored=null;
 const rpc=async(name,args)=>{calls.push([name,structuredClone(args)]);assert.equal(args.p_brand,scope.brandId);assert.equal(args.p_location,scope.locationId);assert.equal(args.p_order,scope.orderId);assert.equal(args.p_job,scope.jobId);
  if(name==='store_magenta_shipping_claim_v1') {if(phase!=='READY')return {data:{state:'NOT_CLAIMED'},error:null};phase='IN_FLIGHT';if(dropClaim)throw Error('unknown commit');return {data:{state:'CLAIMED',permit:structuredClone(p)},error:null};}
  if(name==='store_magenta_shipping_mark_unknown_v1'){assert.equal(args.p_attempt,p.attemptId);phase='UNKNOWN';return {data:{state:'UNKNOWN'},error:null};}
  if(name==='store_magenta_shipping_read_uncertain_v1')return {data:phase==='RECORDED'?{state:'RECORDED'}:['IN_FLIGHT','UNKNOWN'].includes(phase)?{state:'UNCERTAIN',permit:structuredClone(p)}:{state:'NONE'},error:null};
  if(name==='store_magenta_shipping_complete_v1'){assert.equal(args.p_attempt,p.attemptId);assert.deepEqual(JSON.parse(JSON.stringify(args.p_evidence)),evidence);stored=structuredClone(args.p_evidence);phase='RECORDED';if(dropComplete)throw Error('commit ACK lost');return {data:{state:'RECORDED'},error:null};}
  throw Error('unexpected RPC');};
 const provider={async sendOnce(){sends++;if(dropSend)throw Error('provider ACK lost');return structuredClone(evidence);},async lookup(){lookups++;return structuredClone(evidence);}};
 return {ledger:createShippingLedger(rpc),provider,get phase(){return phase;},get sends(){return sends;},get lookups(){return lookups;},get stored(){return stored;},get calls(){return calls;},set dropClaim(v){dropClaim=v;},set dropSend(v){dropSend=v;},set dropComplete(v){dropComplete=v;}};
}
{
 const f=fixture();const result=await Promise.all([dispatch(scope,f.ledger,f.provider),dispatch(scope,f.ledger,f.provider)]);
 assert.deepEqual([...result].sort(),['NOT_CLAIMED','RECORDED']);assert.equal(f.sends,1);assert.equal(f.phase,'RECORDED');assert.ok(f.stored);
}
{
 const f=fixture();f.dropClaim=true;assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.sends,0);
 assert.equal(await dispatch(scope,f.ledger,f.provider),'NOT_CLAIMED');assert.equal(f.sends,0);
}
{
 const f=fixture();f.dropSend=true;assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.phase,'UNKNOWN');
 assert.equal(await dispatch(scope,f.ledger,f.provider),'NOT_CLAIMED');assert.equal(await reconcile(scope,f.ledger,f.provider),'RECORDED');assert.equal(f.sends,1);assert.equal(f.lookups,1);
}
{
 const f=fixture();f.dropComplete=true;assert.equal(await dispatch(scope,f.ledger,f.provider),'REVIEW_REQUIRED');assert.equal(f.phase,'RECORDED');
 assert.equal(await reconcile(scope,f.ledger,f.provider),'RECORDED');assert.equal(f.sends,1);assert.equal(f.lookups,0);
 assert.equal(await dispatch(scope,f.ledger,f.provider),'NOT_CLAIMED');assert.equal(f.sends,1);
}
{
 let calls=0;const ledger=createShippingLedger(async()=>{calls++;return {data:{state:'CLAIMED',permit:{...p,extra:'unexpected'}},error:null};});
 const result=await dispatch(scope,ledger,{async sendOnce(){throw Error('must not send');},async lookup(){return null;}});
 assert.equal(result,'REVIEW_REQUIRED');assert.equal(calls,1);
}
console.log('PASS: worker and RPC ledger adapter with simulated CAS, lost ACK and read-only reconciliation');
