import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=fs.readFileSync('src/app/api/pos/retail-reports/route.ts','utf8');
const script=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const location='a1111111-1111-4111-8111-111111111111',other='a2222222-2222-4222-8222-222222222222';
let authorized=true,permission=true,retail=true,device=location,operator=location,staffLocation=location,brand='magenta-preview',calls=[],failFinance=false,scopeDenied=false,missingRpc=false,metaWrongBranch=false,metaOverride=null,env='magenta-preview',legacyResult=false;
class PosApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const admin={rpc:async(name,args)=>{calls.push({name,args});if(name==='pos_retail_report_v1')return {data:{physical:true}};if(scopeDenied)return {error:{code:'42501',message:'STORE_SCOPE_DENIED'}};if(missingRpc)return {error:{code:'PGRST202',message:'missing function'}};if(name==='store_online_finance_scoped_meta_v1')return {data:metaOverride||{locations:[{id:metaWrongBranch?other:location,name:'Sucursal',timezone:'America/Mexico_City',currency:'MXN',private:'hidden'}],staff:[],registers:[],openSessions:[]}};return failFinance?{error:{message:'unavailable'}}:{data:{channel:'ONLINE',timezone:'America/Mexico_City',orders:[],confirmedRefunds:legacyResult?[]:null,...(legacyResult?{}:{refundCoverage:'UNKNOWN',observedConfirmedRefunds:[]}),asOf:'2026-12-02T06:00:00Z'}};},from(table){const call={table,filters:[]};calls.push(call);const q={select:()=>q,eq:(key,value)=>{call.filters.push([key,value]);return q;},or:(value)=>{call.filters.push(['or',value]);return q;},then:resolve=>resolve({data:[],error:null})};return q;}};
const deps={
 '@/lib/pos/access':{requirePosOperationalAccess:async()=>{if(!authorized)throw new PosApiError(401,'NO_SESSION','Sin sesión');return {brand:{slug:brand},device:device?{id:'device',locationId:device}:null,user:{userId:'host',isAdmin:false,authSessionId:'session'},admin};}},
 '@/lib/pos/staff-server':{getPosMode:async()=>retail?'RETAIL':'OTHER',requireRetailPermission:async(_c,p)=>{assert.equal(p,'REPORTS');if(!permission||device&&device!==operator)throw new PosApiError(403,'DENIED','Sin permiso');return {id:'operator',locationId:operator,staff:{locationId:staffLocation}};}},
 '@/lib/pos/rbac':{requirePosPermission:(_c,p)=>{assert.equal(p,'pos.reports.view');if(!permission)throw new PosApiError(403,'DENIED','Sin permiso');}},
 '@/lib/pos/server':{getBrandSlugFromUrl:()=>brand,uuidValue:(x)=>{if(x&&!/^[a-f0-9-]{36}$/.test(x))throw new PosApiError(400,'INVALID','Inválido');return x||null;},PosApiError,ok:x=>({status:200,body:{ok:true,...x}}),handlePosError:e=>({status:e.status||500,body:{error:e.code}}),readJsonBody:()=>({})}
};
const module={exports:{}};vm.runInNewContext(script,{module,exports:module.exports,URL,Date,Number,process:{env:new Proxy({},{get:()=>env})},require:p=>deps[p]});
const get=(suffix='')=>module.exports.GET(new Request(`https://test.example/api/pos/retail-reports?brandSlug=magenta-preview&from=2026-12-01&to=2026-12-01&online=1${suffix}`));
const meta=(suffix='')=>module.exports.GET(new Request(`https://test.example/api/pos/retail-reports?brandSlug=magenta-preview&meta=1&online=1${suffix}`));
const physicalMeta=(suffix='')=>module.exports.GET(new Request(`https://test.example/api/pos/retail-reports?brandSlug=magenta-preview&meta=1${suffix}`));
const physical=(suffix='')=>module.exports.GET(new Request(`https://test.example/api/pos/retail-reports?brandSlug=magenta-preview&from=2026-12-01&to=2026-12-01${suffix}`));
calls=[];device=null;let metaResult=await meta();assert.equal(metaResult.status,403);assert.equal(calls.length,0);device=location;
calls=[];metaResult=await meta('&location='+other);assert.equal(metaResult.status,403);assert.equal(calls.length,0);
calls=[];operator=other;metaResult=await meta();assert.equal(metaResult.status,403);assert.equal(calls.length,0);operator=location;
calls=[];metaResult=await meta();assert.equal(metaResult.status,200);assert.equal(calls.length,1);assert.equal(calls[0].name,'store_online_finance_scoped_meta_v1');assert.equal(calls[0].args.p_device,'device');assert.equal(calls[0].args.p_session,'operator');assert.equal(calls[0].args.p_host,'host');assert.equal(calls[0].args.p_auth_session,'session');assert.ok(!Object.hasOwn(calls[0].args,'p_location'));assert.equal(metaResult.body.locations[0].id,location);assert.ok(!JSON.stringify(metaResult.body).includes('hidden'));
calls=[];missingRpc=true;metaResult=await meta();assert.equal(metaResult.status,503);assert.equal(calls.length,1);missingRpc=false;
calls=[];scopeDenied=true;metaResult=await meta();assert.equal(metaResult.status,403);assert.equal(calls.length,1);scopeDenied=false;
calls=[];metaWrongBranch=true;metaResult=await meta();assert.equal(metaResult.status,503);assert.equal(calls.length,1);metaWrongBranch=false;
const cleanMeta={locations:[{id:location,name:'Sucursal',timezone:'America/Mexico_City',currency:'MXN'}],staff:[],registers:[],openSessions:[]};
for(const invalid of [{...cleanMeta,locations:[]},{...cleanMeta,staff:[{id:other,name:'a'},{id:other.toUpperCase(),name:'b'}]},{...cleanMeta,staff:[{id:'invalid',name:'a'}]},{...cleanMeta,registers:[{id:other,name:'x'.repeat(501)}]},{...cleanMeta,registers:[{id:other,name:'Caja'}],openSessions:[{id:location,register_id:other,opened_at:'bad date',status:'open'}]},{...cleanMeta,registers:[],openSessions:[{id:location,register_id:other,opened_at:'2026-12-01T00:00:00Z',status:'open'}]},{...cleanMeta,staff:Array(10001).fill({id:other,name:'Operador'})}]){metaOverride=invalid;calls=[];metaResult=await meta();assert.equal(metaResult.status,503);assert.equal(calls.length,1);}metaOverride=null;
calls=[];brand='otra-marca';device=null;metaResult=await physicalMeta();assert.equal(metaResult.status,200);assert.equal(calls.length,4);brand='magenta-preview';device=location;calls=[];
// Physical metadata is independent of online RPC availability and feature flags.
missingRpc=true;metaResult=await physicalMeta();assert.equal(metaResult.status,200);assert.equal(calls.length,4);
calls=[];missingRpc=false;env='';metaResult=await physicalMeta();assert.equal(metaResult.status,200);assert.equal(calls.length,4);
for(const call of calls){assert.ok(call.filters.some(([k,v])=>k==='brand_slug'&&v==='magenta-preview'));assert.ok(call.filters.some(([k,v])=>k==='id'&&v===location||k==='location_id'&&v===location||k==='or'&&v.includes(location)));}
calls=[];let physicalResult=await physical();assert.equal(physicalResult.status,200);assert.equal(calls.length,1);assert.equal(calls[0].name,'pos_retail_report_v1');assert.equal(calls[0].args.p_location,location);
calls=[];physicalResult=await physical('&location='+other);assert.equal(physicalResult.status,403);assert.equal(calls.length,0);
calls=[];operator=other;metaResult=await physicalMeta();assert.equal(metaResult.status,403);assert.equal(calls.length,0);physicalResult=await physical();assert.equal(physicalResult.status,403);assert.equal(calls.length,0);operator=location;
calls=[];permission=false;metaResult=await physicalMeta();assert.equal(metaResult.status,403);assert.equal(calls.length,0);permission=true;
calls=[];metaResult=await meta();assert.equal(metaResult.body.enabled,false);assert.equal(calls.length,0);missingRpc=false;env='magenta-preview';calls=[];
let r=await get();assert.equal(r.status,200);assert.equal(r.body.enabled,true);assert.equal(calls.length,1);assert.equal(calls[0].name,'store_online_finance_scoped_dates_v1');assert.equal(calls[0].args.p_from,'2026-12-01');assert.equal(calls[0].args.p_to,'2026-12-01');assert.equal(calls[0].args.p_brand,brand);assert.equal(calls[0].args.p_device,'device');assert.equal(calls[0].args.p_session,'operator');assert.equal(calls[0].args.p_host,'host');assert.equal(calls[0].args.p_auth_session,'session');assert.ok(!Object.hasOwn(calls[0].args,'p_location'));
calls=[];r=await get('&staff='+other);assert.equal(r.body.unsupportedFilters,true);assert.equal(calls.length,0);
calls=[];r=await get('&location='+other);assert.equal(r.status,403);assert.equal(calls.length,0);
calls=[];operator=other;r=await get();assert.equal(r.status,403);assert.equal(calls.length,0);operator=location;
calls=[];device=null;r=await get();assert.equal(r.status,403);assert.equal(calls.length,0);device=location;
calls=[];staffLocation=other;r=await get();assert.equal(r.status,403);assert.equal(calls.length,0);staffLocation=location;
legacyResult=true;r=await get();assert.equal(r.status,503);legacyResult=false;
scopeDenied=true;r=await get();assert.equal(r.status,403);scopeDenied=false;
calls=[];missingRpc=true;r=await get();assert.equal(r.status,503);assert.equal(calls.length,1);assert.equal(calls[0].name,'store_online_finance_scoped_dates_v1');missingRpc=false;
calls=[];brand='otra-marca';r=await get();assert.equal(r.body.enabled,false);assert.equal(calls.length,0);brand='magenta-preview';
calls=[];brand='otra-marca';env='otra-marca';legacyResult=true;r=await get();assert.equal(r.status,200);assert.equal(calls[0].name,'store_online_finance_dates_v1');assert.equal(calls[0].args.p_location,location);brand='magenta-preview';env='magenta-preview';legacyResult=false;
authorized=false;r=await get();assert.equal(r.status,401);authorized=true;
permission=false;r=await get();assert.equal(r.status,403);permission=true;
retail=false;r=await get();assert.equal(r.status,403);retail=true;
failFinance=true;r=await get();assert.equal(r.status,503);assert.equal(r.body.error,'POS_WEB_LOOKUP_FAILED');failFinance=false;
env='';calls=[];r=await get();assert.equal(r.body.enabled,false);assert.equal(calls.length,0);
console.log('POS online finance API: access, brand, location, timezone, unsupported filters and failure passed');
