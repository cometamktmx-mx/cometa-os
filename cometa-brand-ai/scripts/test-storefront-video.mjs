// Isolated synthetic tests; no database, storage, credentials or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
const nativeRequire = createRequire(import.meta.url), cache = new Map();
function loadPackage(name) {
  if (cache.has(name)) return cache.get(name);
  const module = { exports: {} };
  const source = fs.readFileSync(`packages/own-storefront/${name}.ts`, 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { module, exports: module.exports, URL, URLSearchParams, DataView, Uint8Array, require: path => path.startsWith('./') ? loadPackage(path.slice(2)) : nativeRequire(path) });
  cache.set(name, module.exports); return module.exports;
}
const videos = loadPackage('video-contract');
const { catalogDestination, emptyAppearance, parseAppearance } = loadPackage('contract');
const id1='01234567-89ab-4def-8123-0123456789ab', id2='fedcba98-7654-4321-8123-fedcba987654';
const path=`fixture/web/${id1}/${id2}.mp4`;
assert.equal(catalogDestination(`/catalogo?category=${id1}`),true);
for (const value of [`/catalogo?category=${id1}&next=https://example.test`,'https://example.test/catalogo','/catalogo?category=invalid']) assert.equal(catalogDestination(value),false);
const appearance=emptyAppearance();
const entry={title:'Look',text:'',image:'',url:'/catalogo',productId:'',videoPath:path,socialUrl:'https://example.test/reel'};
const document={...appearance,newsletterDelayMs:2000,sections:appearance.sections.map(s=>s.kind==='videos'?{...s,entries:[entry]}:s)};
assert.equal(parseAppearance(document,'fixture').sections.find(s=>s.kind==='videos').entries[0].videoPath,path);
assert.equal(parseAppearance(appearance,'fixture').newsletterDelayMs,undefined);
for (const delay of [0,499,10001,1.5,'2000']) assert.throws(()=>parseAppearance({...document,newsletterDelayMs:delay},'fixture'));
for (const bad of [`other/web/${id1}/${id2}.mp4`,`fixture/web/${id1}/../../other.mp4`,`fixture/web/${id1}/${id2}.jpg`,`fixture/web/${id1}/----.mp4`]) {
  assert.equal(videos.isOwnedStorefrontVideo(bad,'fixture'),false);
  assert.throws(()=>parseAppearance({...document,sections:document.sections.map(s=>s.kind==='videos'?{...s,entries:[{...entry,videoPath:bad}]}:s)},'fixture'));
}
for (const bad of ['javascript:alert(1)','http://example.test','https://user:pass@example.test']) assert.throws(()=>parseAppearance({...document,sections:document.sections.map(s=>s.kind==='videos'?{...s,entries:[{...entry,socialUrl:bad}]}:s)},'fixture'));
const mp4=Uint8Array.from([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0]);
const webm=Uint8Array.from([0x1a,0x45,0xdf,0xa3,0x42,0x82,0x84,119,101,98,109,0,0,0,0,0]);
assert.equal(videos.detectStorefrontVideo(mp4).mime,'video/mp4');
assert.equal(videos.detectStorefrontVideo(webm).mime,'video/webm');
assert.equal(videos.detectStorefrontVideo(Uint8Array.from([0x89,80,78,71,0,0,0,0,0,0,0,0,0,0,0,0])),null);
assert.equal(videos.detectStorefrontVideo(new Uint8Array(videos.MAX_STOREFRONT_VIDEO_BYTES+1)),null);

class PosApiError extends Error { constructor(status, code, message) { super(message); this.status=status; this.code=code; } }
let writes=[], eligible=true, isAdmin=true;
const fakeContext={ brand:{slug:'fixture'}, admin:{storage:{from:bucket=>({upload:async(storagePath,bytes,options)=>{writes.push({bucket,storagePath,bytes:bytes.length,options});return {error:null};}})}}};
const stubs={
  '@/lib/pos/mutation-access':{requirePosMutationAccess:async ({brandSlug})=>{if(!eligible || brandSlug!=='fixture')throw new PosApiError(403,'DENIED','denied');return fakeContext;}},
  '@/lib/pos/product-web':{assertWebAdministrator:()=>{if(!isAdmin)throw new PosApiError(403,'DENIED','denied');}},
  '@/lib/pos/staff-server':{getPosMode:async()=> 'RETAIL'},
  '@/lib/pos/server':{PosApiError,getBrandSlugFromUrl:req=>new URL(req.url).searchParams.get('brandSlug'),ok:(body,status=200)=>Response.json({ok:true,...body},{status}),handlePosError:error=>Response.json({error:error.message},{status:error.status||500})},
  '../../../../../packages/own-storefront/video-contract':videos,
};
const module={exports:{}};
const route=ts.transpileModule(fs.readFileSync('src/app/api/pos/storefront-videos/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(route,{module,exports:module.exports,Request,Response,File,FormData,Uint8Array,URL,DataView,console,require:name=>stubs[name]??nativeRequire(name)});
const {POST}=module.exports;
const send=async (bytes,type='video/mp4',slug='fixture')=>{const form=new FormData();form.set('file',new File([bytes],'fixture',{type}));return POST(new Request(`https://example.test/api?brandSlug=${slug}`,{method:'POST',body:form}));};
let response=await send(mp4);assert.equal(response.status,201);assert.equal(writes.length,1);assert.ok(videos.isOwnedStorefrontVideo(writes[0].storagePath,'fixture'));assert.equal(writes[0].bucket,'pos-products');
response=await send(webm,'video/mp4');assert.equal(response.status,415);assert.equal(writes.length,1);
response=await send(mp4,'video/mp4','another-brand');assert.equal(response.status,403);assert.equal(writes.length,1);
isAdmin=false;response=await send(mp4);assert.equal(response.status,403);assert.equal(writes.length,1);isAdmin=true;
response=await send(new Uint8Array(videos.MAX_STOREFRONT_VIDEO_BYTES+1));assert.equal(response.status,413);assert.equal(writes.length,1);
const large=new Uint8Array(videos.MAX_STOREFRONT_VIDEO_REQUEST_BYTES+1);
response=await POST(new Request('https://example.test/api?brandSlug=fixture',{method:'POST',headers:{'content-type':'multipart/form-data; boundary=synthetic'},body:large}));assert.equal(response.status,413);assert.equal(writes.length,1);
let objectExists=true, objectBytes=mp4, metadataSize=null, metadataMime='video/mp4', downloads=0, saved=0, publicProducts=[], publicCategories=[];
const publicationContext={brand:{slug:'fixture',id:'fixture-id'},user:{userId:'fixture-user'},admin:{
  storage:{from:()=>({list:async(folder,{search})=>({data:objectExists&&`${folder}/${search}`===path?[{name:search,id:'fixture-object',metadata:{size:metadataSize===null?objectBytes.length:metadataSize,mimetype:metadataMime}}]:[],error:null}),download:async()=>{downloads++;return {data:new Blob([objectBytes]),error:null};}})},
  from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{revision:0},error:null})})})}),
  rpc:async(name)=>name==='brand_storefront_cards_m3'?{data:publicProducts,error:null}:name==='brand_storefront_catalog_m4'?{data:{categories:publicCategories},error:null}:(saved++,{data:{revision:1},error:null}),
}};
const publishStubs={
  '@/lib/pos/access':{requirePosOperationalAccess:async()=>publicationContext},
  '@/lib/pos/mutation-access':{requirePosMutationAccess:async({brandSlug})=>{if(brandSlug!=='fixture')throw new PosApiError(403,'DENIED','denied');return publicationContext;}},
  '@/lib/pos/product-web':{assertWebAdministrator:()=>{}},
  '@/lib/pos/staff-server':{getPosMode:async()=> 'RETAIL'},
  '@/lib/pos/server':stubs['@/lib/pos/server'],
  '@/lib/workspace/online-store-access':{readOnlineStoreService:async()=>({status:'enabled'})},
  '@/lib/pos/appearance-catalog-preview':{}, // GET-only dependency; this harness exercises PATCH.
  '../../../../../../packages/own-storefront/video-contract':videos,
  '../../../../../../packages/own-storefront/contract':loadPackage('contract'),
};
const publishModule={exports:{}};
const publishRoute=ts.transpileModule(fs.readFileSync('src/app/api/pos/online-store/appearance/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(publishRoute,{module:publishModule,exports:publishModule.exports,Request,Response,File,FormData,Blob,Uint8Array,URL,DataView,console,require:name=>publishStubs[name]??nativeRequire(name)});
const {PATCH}=publishModule.exports;
const poster=`fixture/web/${id1}/${id2}.jpg`;
const withEntry=e=>({...document,sections:document.sections.map(s=>s.kind==='videos'?{...s,entries:[e]}:s)});
const publish=async doc=>PATCH(new Request('https://example.test/api?brandSlug=fixture',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({revision:0,document:doc,publish:true})}));
const ready=withEntry({...entry,image:poster});
objectExists=false;response=await publish(ready);assert.equal(response.status,400);assert.equal(saved,0);objectExists=true;
metadataSize=videos.MAX_STOREFRONT_VIDEO_BYTES+1;response=await publish(ready);assert.equal(response.status,400);assert.equal(downloads,0);metadataSize=null;
metadataMime='image/png';response=await publish(ready);assert.equal(response.status,400);assert.equal(downloads,0);metadataMime='video/mp4';
objectBytes=Uint8Array.from([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);response=await publish(ready);assert.equal(response.status,400);assert.equal(saved,0);objectBytes=mp4;
response=await publish(withEntry({...entry,image:poster,videoPath:`other/web/${id1}/${id2}.mp4`}));assert.equal(response.status,400);assert.equal(saved,0);
response=await publish(withEntry({...entry,image:poster,url:'',productId:id1}));assert.equal(response.status,400);assert.equal(saved,0);
response=await publish(withEntry({...entry,image:''}));assert.equal(response.status,400);assert.equal(saved,0);
response=await publish(withEntry({...entry,image:poster,url:'',productId:''}));assert.equal(response.status,400);assert.equal(saved,0);
response=await publish({...ready,sections:ready.sections.map(s=>s.kind==='videos'?{...s,entries:Array.from({length:5},()=>({...entry,image:poster}))}:s)});assert.equal(response.status,400);assert.equal(saved,0);
response=await publish(ready);assert.equal(response.status,200);assert.equal(saved,1);
const category=withEntry({...entry,image:poster,url:`/catalogo?category=${id1}`});
response=await publish(category);assert.equal(response.status,400);assert.equal(saved,1);
publicCategories=[{value:id1,label:'Publicada'}];response=await publish(category);assert.equal(response.status,200);assert.equal(saved,2);
response=await publish(withEntry({...entry,image:poster,url:`/catalogo?category=${id2}`}));assert.equal(response.status,400);assert.equal(saved,2);
console.log('PASS video: tenant/admin guard, bounded upload, MP4/WebM signatures, content-type mismatch, path and social allowlists, newsletter delay and legacy shape. Synthetic only.');
console.log('PASS publication rejects missing/corrupt/foreign video, missing poster, unpublished product and foreign or unavailable category before saving. Synthetic only.');
