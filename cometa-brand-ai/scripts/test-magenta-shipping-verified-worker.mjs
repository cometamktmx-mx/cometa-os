import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require=createRequire(import.meta.url);
function load(path,deps={}) {
 const mod={exports:{}},js=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(js,{module:mod,exports:mod.exports,Buffer,Date,Set,Array,Number,Object,require:n=>Object.hasOwn(deps,n)?deps[n]:n==='server-only'?{}:require(n)});
 return mod.exports;
}
const snapshot=load('apps/magenta-storefront/lib/carrier-quote-snapshot.ts');
const ledger=load('apps/magenta-storefront/lib/shipping-ledger.ts');
const worker=load('apps/magenta-storefront/lib/shipping-worker.ts');
const {validateQuoteSnapshotForPermit:validate,createVerifiedShippingReconciler:create}=load('apps/magenta-storefront/lib/shipping-verified-worker.ts',{
 './carrier-quote-snapshot':snapshot,'./shipping-ledger':ledger,'./shipping-worker':worker});
const scope={brandId:'11111111-1111-4111-8111-111111111111',locationId:'22222222-2222-4222-8222-222222222222',orderId:'33333333-3333-4333-8333-333333333333',jobId:'33333333-3333-4333-8333-333333333333'};
const binding={brandId:scope.brandId,brandSlug:'magenta-preview',locationId:scope.locationId,carrierAccountKey:'e'.repeat(64),carrierEnvironment:'sandbox'};
const quote={brandSlug:binding.brandSlug,ownerHash:'a'.repeat(64),requestHash:'b'.repeat(64),contextFingerprint:'c'.repeat(64),carrierAccountKey:binding.carrierAccountKey,carrierEnvironment:'sandbox',currency:'MXN',providerQuoteId:'quote_1',providerRateId:'rate_1',providerCostCents:1200,providerExpiresAt:'2096-02-29T23:59:59.123456Z'};
const address={country_code:'MX',postal_code:'00000',area_level1:'test-state',area_level2:'test-city',area_level3:'test-district'};
const value={origin:address,destination:{...address,postal_code:'11111'},parcels:[{weightKg:1,lengthCm:20,widthCm:10,heightCm:5}]};
const keys={encryption:Buffer.alloc(32,1),digest:Buffer.alloc(32,2)},envelope=snapshot.sealQuoteSnapshot(quote,value,keys,'test_key');
const permit={...scope,attemptId:'55555555-5555-4555-8555-555555555555',accountKey:binding.carrierAccountKey,mode:'test',quotationId:'quote_1',rateId:'rate_1',currency:'MXN',costCents:1200,requestDigest:envelope.requestDigest,packageKeys:[...envelope.packageKeys]};
const row={...scope,quote,envelope,quoteExpiresAt:'2096-02-29T23:59:58.123456Z'},reader=async()=>row,readKeys=async id=>id==='test_key'?keys:null;
assert.equal(JSON.stringify(await validate(binding,scope,permit,reader,readKeys)),JSON.stringify(value));
for(const altered of [{...row,brandId:scope.locationId},{...row,locationId:scope.brandId},{...row,orderId:scope.locationId},
 {...row,quote:{...quote,providerRateId:'other'}},{...row,quote:{...quote,providerCostCents:1201}},
 {...row,envelope:{...envelope,requestDigest:'f'.repeat(64)}},{...row,envelope:{...envelope,packageKeys:['f'.repeat(64)]}}])
 assert.equal(await validate(binding,scope,permit,async()=>altered,readKeys),null);
const bytes=Buffer.from(envelope.ciphertext,'base64url');bytes[bytes.length-1]^=1;
assert.equal(await validate(binding,scope,permit,async()=>({...row,envelope:{...envelope,ciphertext:bytes.toString('base64url')}}),readKeys),null);
assert.equal(await validate(binding,scope,permit,reader,async()=>null),null);
assert.equal(await validate(binding,scope,permit,reader,readKeys,()=>Date.parse('2097-01-01T00:00:00Z')),null);
assert.equal(await validate(binding,scope,permit,reader,readKeys,()=>Date.parse('2096-02-29T23:59:58.124Z')),null);
assert.equal(await validate(binding,scope,permit,async()=>({...row,quoteExpiresAt:'2096-02-29T23:59:59.123457Z'}),readKeys),null);
assert.equal(await validate(binding,scope,permit,async()=>({...row,quoteExpiresAt:'2096-02-29T23:59:58'}),readKeys),null);
assert.equal(await validate(binding,scope,permit,async()=>({...row,quoteExpiresAt:'2096-02-30T00:00:00.000000Z'}),readKeys),null);
assert.ok(await validate(binding,scope,permit,async()=>({...row,quoteExpiresAt:'2096-03-01T00:59:58.123456+01:00'}),readKeys));
assert.equal(await validate({...binding,carrierAccountKey:'f'.repeat(64)},scope,permit,reader,readKeys),null);
assert.equal(await validate({...binding,brandSlug:'otra-marca'},scope,permit,reader,readKeys),null);
assert.equal(await validate(binding,{...scope,brandId:scope.locationId},permit,reader,readKeys),null);

const evidence={attemptId:permit.attemptId,accountKey:permit.accountKey,mode:permit.mode,quotationId:permit.quotationId,rateId:permit.rateId,currency:permit.currency,costCents:permit.costCents,requestDigest:permit.requestDigest,packages:[{packageKey:permit.packageKeys[0],shipmentReference:'1'.repeat(64),labelReference:'2'.repeat(64),trackingReference:'3'.repeat(64)}]};
let phase='UNKNOWN',calls=[],lookups=0;
const rpc=async(name,args)=>{calls.push([name,args]);
 assert.equal(args.p_brand,scope.brandId);assert.equal(args.p_location,scope.locationId);assert.equal(args.p_order,scope.orderId);assert.equal(args.p_job,scope.jobId);
 if(name==='store_magenta_shipping_read_uncertain_v1')return {data:phase==='RECORDED'?{state:'RECORDED'}:{state:'UNCERTAIN',permit:structuredClone(permit)},error:null};
 if(name==='store_magenta_shipping_complete_v1'){phase='RECORDED';return {data:{state:'RECORDED'},error:null};}
 throw Error('unexpected RPC');};
const reconcile=create(rpc,binding,async p=>{lookups++;assert.equal(p.accountKey,binding.carrierAccountKey);return structuredClone(evidence);});
assert.equal(await reconcile(scope),'RECORDED');assert.equal(lookups,1);assert.equal(phase,'RECORDED');
assert.equal(await reconcile(scope),'RECORDED');assert.equal(lookups,1);
const before=calls.length;assert.equal(await reconcile({...scope,locationId:scope.brandId}),'REVIEW_REQUIRED');assert.equal(calls.length,before);assert.equal(lookups,1);
assert.equal(await reconcile({...scope,brandId:scope.locationId}),'REVIEW_REQUIRED');assert.equal(calls.length,before);assert.equal(lookups,1);
const otherBrand=create(rpc,{...binding,brandSlug:'otra-marca'},async()=>{throw Error('must not use Magenta account');});
assert.equal(await otherBrand(scope),'REVIEW_REQUIRED');assert.equal(calls.length,before);
const foreignPermit={...permit,accountKey:'f'.repeat(64)},foreignRpc=async()=>({data:{state:'UNCERTAIN',permit:foreignPermit},error:null});
const foreign=create(foreignRpc,binding,async()=>{throw Error('must not query provider');});
assert.equal(await foreign(scope),'REVIEW_REQUIRED');
console.log('PASS verified quote snapshot and scoped read-only reconciliation; fake RPC/provider, no purchase');
