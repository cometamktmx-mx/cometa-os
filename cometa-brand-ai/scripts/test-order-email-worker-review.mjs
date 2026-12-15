import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
const requireNode=createRequire(import.meta.url),cache=new Map();
function load(file){const f=path.resolve(file);if(cache.has(f))return cache.get(f).exports;const m={exports:{}};cache.set(f,m);const req=n=>n==='server-only'?{}:n.startsWith('.')?load(path.resolve(path.dirname(f),n)+'.ts'):requireNode(n);let source=fs.readFileSync(f,'utf8');if(f.endsWith('/order-email-worker-review.ts'))source+='\n(module.exports as Record<string, unknown>).__fixtureOnly=runPlanForFixture;\n';const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(code,{module:m,exports:m.exports,require:req,Date,console});return m.exports;}
const {runOrderNoticeWorkerReviewOnly:sealed,__fixtureOnly:run}=load('src/lib/pos/order-email-worker-review.ts');
await assert.rejects(()=>sealed(),/ORDER_NOTICE_WORKER_REVIEW_ONLY/);
const brand='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',order='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',id='cccccccc-cccc-4ccc-8ccc-cccccccccccc',lease='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const recipient='a'.repeat(64),payload='b'.repeat(64),future=()=>new Date(Date.now()+120000).toISOString();
const notice={brandId:brand,recipientKey:recipient,order:{id:order,brandId:brand,status:'PAID',deliveryMethod:'PICKUP',preparationStatus:'NEW',deliveryStatus:'PENDING',totalCents:325000,currency:'MXN'},event:{source:'store_order_events',brandId:brand,orderId:order,kind:'PAYMENT_PAID',detail:{payment:'PAID',preparation:'NEW',delivery:'PENDING'}}};
function setup(){
 let status='PENDING', sends=0, calls=[], keys=[];
 const claim={id,brandId:brand,orderId:order,noticeKind:'PAYMENT_CONFIRMED',recipientKey:recipient,payloadKey:payload,leaseId:lease,leaseUntil:future(),attempt:1};
 const deps={rpc:async(name,args)=>{calls.push({name,args});if(name==='store_customer_notice_claim_v1'){if(status!=='PENDING'&&status!=='RETRY')return {data:null,error:null};status='PROCESSING';return {data:claim,error:null};}if(name==='store_customer_notice_finish_v1'){status=args.p_outcome==='UNKNOWN'?'REVIEW_REQUIRED':args.p_outcome==='NOT_ACCEPTED'?'RETRY':'ACCEPTED';return {data:true,error:null};}throw Error('unexpected RPC');},
 loadSnapshot:async()=>({claimedRowId:id,notice,computedPayloadKey:payload,observedDatabaseTime:new Date().toISOString(),content:{synthetic:true}}),
 authorize:async()=>({brandId:brand,noticeId:id,leaseId:lease,payloadKey:payload,validUntil:claim.leaseUntil}),
 sendOnce:async({idempotencyKey})=>{sends++;keys.push(idempotencyKey);return {state:'ACCEPTED',providerKey:'c'.repeat(64)};}};
 return {deps,get status(){return status;},get sends(){return sends;},get calls(){return calls;},get keys(){return keys;}};
}
let x=setup();let result=await run(brand,x.deps);assert.equal(result.state,'ACCEPTED');assert.equal(x.status,'ACCEPTED');assert.equal(x.sends,1);assert.match(x.keys[0],/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(result).includes(recipient),false);
x=setup();x.deps.loadSnapshot=async()=>({claimedRowId:id,notice:{...notice,brandId:order},computedPayloadKey:payload,observedDatabaseTime:new Date().toISOString(),content:{}});assert.equal((await run(brand,x.deps)).state,'UNKNOWN');assert.equal(x.status,'REVIEW_REQUIRED');assert.equal(x.sends,0);
x=setup();x.deps.authorize=async()=>({brandId:brand,noticeId:id,leaseId:order,payloadKey:payload,validUntil:future()});assert.equal((await run(brand,x.deps)).state,'UNKNOWN');assert.equal(x.sends,0);assert.equal(x.status,'REVIEW_REQUIRED');
x=setup();x.deps.authorize=async()=>({brandId:brand,noticeId:id,leaseId:lease,payloadKey:payload,validUntil:new Date(Date.now()+240000).toISOString()});assert.equal((await run(brand,x.deps)).state,'UNKNOWN','authorization cannot extend a lease');assert.equal(x.sends,0);
x=setup();let failedSends=0;x.deps.sendOnce=async()=>{failedSends++;throw Error('synthetic provider timeout with private details');};assert.equal((await run(brand,x.deps)).state,'UNKNOWN');assert.equal(x.status,'REVIEW_REQUIRED');assert.equal((await run(brand,x.deps)).state,'EMPTY');assert.equal(failedSends,1,'unknown must not cause a second send');
x=setup();x.deps.sendOnce=async()=>({state:'ACCEPTED',providerKey:'invalid'});assert.equal((await run(brand,x.deps)).state,'UNKNOWN');assert.equal(x.status,'REVIEW_REQUIRED');
x=setup();let rpcFailures=0;x.deps.rpc=async()=>{rpcFailures++;throw Error('synthetic RPC failure');};assert.equal((await run(brand,x.deps)).state,'UNKNOWN');assert.equal(rpcFailures,1,'claim is not retried automatically');
console.log('PASS REVIEW_ONLY worker orchestration with injected fake RPC/provider: mismatch, authorization, unknown ACK and no retry; no network, database, email or access link.');
