import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=fs.readFileSync('src/app/api/pos/retail-reports/route.ts','utf8');
const script=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const location='a1111111-1111-4111-8111-111111111111',other='a2222222-2222-4222-8222-222222222222';
let authorized=true,permission=true,retail=true,device=location,operator=location,brand='magenta-preview',calls=[],failFinance=false,env='magenta-preview';
class PosApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const admin={rpc:async(name,args)=>{calls.push({name,args});if(name==='pos_retail_report_v1')throw Error('physical POS report unavailable');return failFinance?{error:{message:'unavailable'}}:{data:{channel:'ONLINE',timezone:'America/Mexico_City',orders:[],confirmedRefunds:[],asOf:'2026-12-02T06:00:00Z'}};}};
const deps={
 '@/lib/pos/access':{requirePosOperationalAccess:async()=>{if(!authorized)throw new PosApiError(401,'NO_SESSION','Sin sesión');return {brand:{slug:brand},device:device?{locationId:device}:null,user:{isAdmin:false},admin};}},
 '@/lib/pos/staff-server':{getPosMode:async()=>retail?'RETAIL':'OTHER',requireRetailPermission:async(_c,p)=>{assert.equal(p,'REPORTS');if(!permission)throw new PosApiError(403,'DENIED','Sin permiso');return {locationId:operator};}},
 '@/lib/pos/rbac':{requirePosPermission:(_c,p)=>{assert.equal(p,'pos.reports.view');if(!permission)throw new PosApiError(403,'DENIED','Sin permiso');}},
 '@/lib/pos/server':{getBrandSlugFromUrl:()=>brand,uuidValue:(x)=>{if(x&&!/^[a-f0-9-]{36}$/.test(x))throw new PosApiError(400,'INVALID','Inválido');return x||null;},PosApiError,ok:x=>({status:200,body:{ok:true,...x}}),handlePosError:e=>({status:e.status||500,body:{error:e.code}}),readJsonBody:()=>({})}
};
const module={exports:{}};vm.runInNewContext(script,{module,exports:module.exports,URL,Date,Number,process:{env:new Proxy({},{get:()=>env})},require:p=>deps[p]});
const get=(suffix='')=>module.exports.GET(new Request(`https://test.example/api/pos/retail-reports?brandSlug=magenta-preview&from=2026-12-01&to=2026-12-01&online=1${suffix}`));
let r=await get();assert.equal(r.status,200);assert.equal(r.body.enabled,true);assert.equal(calls.length,1);assert.equal(calls[0].name,'store_online_finance_dates_v1');assert.equal(calls[0].args.p_from,'2026-12-01');assert.equal(calls[0].args.p_to,'2026-12-01');assert.equal(calls[0].args.p_brand,brand);assert.equal(calls[0].args.p_location,location);
calls=[];r=await get('&staff='+other);assert.equal(r.body.unsupportedFilters,true);assert.equal(calls.length,0);
calls=[];r=await get('&location='+other);assert.equal(r.status,403);assert.equal(calls.length,0);
calls=[];operator=other;r=await get();assert.equal(r.status,403);assert.equal(calls.length,0);operator=location;
calls=[];brand='otra-marca';r=await get();assert.equal(r.body.enabled,false);assert.equal(calls.length,0);brand='magenta-preview';
authorized=false;r=await get();assert.equal(r.status,401);authorized=true;
permission=false;r=await get();assert.equal(r.status,403);permission=true;
retail=false;r=await get();assert.equal(r.status,403);retail=true;
failFinance=true;r=await get();assert.equal(r.status,503);assert.equal(r.body.error,'POS_WEB_LOOKUP_FAILED');failFinance=false;
env='';calls=[];r=await get();assert.equal(r.body.enabled,false);assert.equal(calls.length,0);
console.log('POS online finance API: access, brand, location, timezone, unsupported filters and failure passed');
