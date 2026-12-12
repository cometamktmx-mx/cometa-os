// Tests the real store-settings handler and checkout hold function with fake RPCs only.
import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
const env={VERCEL_ENV:'preview',VERCEL_PROJECT_ID:'prj_AQCDL5mf9IFd1zOflLSxaFyNY5Ge',VERCEL_GIT_COMMIT_REF:'fix/magenta-launch-preview',STOREFRONT_PAYMENTS_MODE:'test',STOREFRONT_LIVE_ENABLED:'false',STOREFRONT_SUPABASE_URL:'https://ephmrsjnpkcgddulvckj.supabase.co'};
function load(file,deps={}){const module={exports:{}};const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(js,{module,exports:module.exports,process:{env},Request,Response,URL,Date,Error,require:n=>{assert.ok(Object.hasOwn(deps,n),n);return deps[n];}},{filename:file});return module.exports;}
const runtime=load('packages/own-storefront/stripe-runtime.ts');let slug='magenta-preview',fail=false;
const store={get slug(){return slug;},client:{rpc:async name=>fail?{data:null,error:{}}:name==='store_public_settings_m7'?{data:{payments:{stripe:false,whatsapp:false}},error:null}:{data:{brandId:'synthetic'},error:null}}};
const route=load('apps/magenta-storefront/app/api/store-settings/route.ts',{'../../../lib/public-store':{publicStore:()=>store},'../../../lib/payment-availability':{paymentAvailability:async()=>({mode:'test',ready:false})},'../../../lib/carrier-quote-guard':{carrierIntegrationEnabled:()=>false,carrierQuoteRequired:()=>false},'../../../lib/confirmed-checkout':{confirmedCheckoutEnabled:async()=>false},'../../../../../packages/own-storefront/stripe-runtime':runtime});
for(const [value,expected] of [[undefined,false],['magenta-preview',true],['other-brand',false],['invalid slug',true]]){
 if(value===undefined)delete env.STOREFRONT_PURCHASE_BLOCKED_BRANDS;else env.STOREFRONT_PURCHASE_BLOCKED_BRANDS=value;
 const res=await route.GET(),body=await res.json();assert.equal(res.status,200);assert.equal(body.purchaseBlocked,expected);assert.equal(body.purchaseBlocked,runtime.storePurchasesBlocked(slug));assert.equal(res.headers.get('cache-control'),'no-store');
}
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='magenta-preview';
for(const [key,value] of [['VERCEL_ENV','production'],['VERCEL_PROJECT_ID','other'],['VERCEL_PROJECT_ID',undefined],['VERCEL_GIT_COMMIT_REF','other'],['STOREFRONT_PAYMENTS_MODE','live'],['STOREFRONT_LIVE_ENABLED','true'],['STOREFRONT_SUPABASE_URL','https://other.supabase.co']]){
 const previous=env[key];env[key]=value;assert.ok(!Object.hasOwn(await (await route.GET()).json(),'purchaseBlocked'),key);env[key]=previous;
}
slug='other-brand';assert.ok(!Object.hasOwn(await (await route.GET()).json(),'purchaseBlocked'));slug='magenta-preview';fail=true;const failure=await route.GET();assert.equal(failure.status,503);assert.ok(!Object.hasOwn(await failure.json(),'purchaseBlocked'));
console.log('PASS store hold observation: real checkout hold function, exact TEST Preview scope, no other-brand change, fail closed. Synthetic RPCs only.');
