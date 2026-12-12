import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const load=(path,deps,globals={})=>{const module={exports:{}};const source=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(source,{module,exports:module.exports,require:name=>{if(!(name in deps))throw Error(name);return deps[name];},...globals});return module.exports;};
let isPreview=false;
const presentation=load('src/lib/pos/storefront-presentation.ts',{'server-only':{},'../comu/magenta-preview-isolation':{isMagentaLaunchPreview:()=>isPreview}},{process:{env:{}}}).storefrontPresentation;
const env={OWN_STOREFRONT_PRESENTATIONS:JSON.stringify({'fixture-a':'movement','fixture-b':'legacy'})};
assert.equal(presentation('fixture-a',env).style,'movement');
assert.equal(presentation('fixture-b',env).style,'legacy');
assert.equal(presentation('fixture-c',env).style,'legacy');
assert.equal(presentation('fixture-a',{}).style,'legacy');
for(const invalid of ['{','[]','null','{"fixture-a":"movement","other":"bad"}','{"fixture-a":"movement","BAD":"legacy"}'])assert.equal(presentation('fixture-a',{OWN_STOREFRONT_PRESENTATIONS:invalid}).style,'legacy');
assert.equal(presentation('__proto__',{OWN_STOREFRONT_PRESENTATIONS:'{"__proto__":"movement"}'}).style,'legacy');
assert.equal(presentation('fixture-a',env).testPreview,false);
isPreview=true;assert.equal(presentation('fixture-a',env).testPreview,true);

// Execute the appearance GET with synthetic auth/database; config is selected
// only for the resolved context, never a URL, product field or draft property.
let authorized=true, selected='fixture-a';
class PosApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const admin={storage:{from:()=>({getPublicUrl:()=>({data:{publicUrl:'https://fixture.example.test/storage/v1/object/public/pos-products/'}})})},from:table=>{
 const chain={select:()=>chain,eq:()=>chain,ilike:()=>chain,order:()=>chain,limit:async()=>({data:[],error:null}),maybeSingle:async()=>({data:null,error:null})};return chain;
},rpc:async name=>name==='brand_storefront_cards_m3'?{data:[],error:null}:{data:null,error:null}};
const mocks={
 '@/lib/pos/access':{requirePosOperationalAccess:async()=>{if(!authorized)throw new PosApiError(403,'DENIED','denied');return {brand:{id:'brand-id',slug:selected,name:'Fixture'},admin};}},
 '@/lib/pos/mutation-access':{},'@/lib/pos/server':{getBrandSlugFromUrl:r=>new URL(r.url).searchParams.get('brandSlug'),PosApiError,handlePosError:e=>Response.json({ok:false,code:e.code},{status:e.status??500}),ok:x=>Response.json({ok:true,...x})},
 '@/lib/pos/product-web':{assertWebAdministrator:()=>{}},'@/lib/pos/staff-server':{getPosMode:async()=>'RETAIL'},'@/lib/workspace/online-store-access':{readOnlineStoreService:async()=>({status:'enabled'})},
 '@/lib/pos/appearance-catalog-preview':{},'@/lib/pos/storefront-general-images':{},'@/lib/pos/storefront-presentation':{storefrontPresentation:slug=>presentation(slug,env)},
 '../../../../../../packages/own-storefront/video-contract':{},'../../../../../../packages/own-storefront/contract':{emptyAppearance:()=>({name:'',sections:[]})}
};
const api=load('src/app/api/pos/online-store/appearance/route.ts',mocks,{URL,Response,process:{env:{}}});
const request=()=>new Request('https://admin.example.test/api/pos/online-store/appearance?brandSlug=untrusted-input');
let response=await api.GET(request());assert.equal(response.status,200);let body=await response.json();assert.deepEqual(Object.keys(body.presentation).sort(),['style','testPreview']);assert.equal(body.presentation.style,'movement');assert.equal(body.presentation.testPreview,true);assert.equal(body.draft.name,'Fixture');
selected='fixture-b';isPreview=false;response=await api.GET(request());body=await response.json();assert.equal(body.presentation.style,'legacy');assert.equal(body.presentation.testPreview,false);
authorized=false;response=await api.GET(request());assert.equal(response.status,403);
console.log('PASS per-brand storefront presentation: resolved authorized brand only, malformed/unconfigured default legacy, Preview indicator separate, other brand unchanged.');
