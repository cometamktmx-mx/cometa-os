// Component and transport harness. No real session, server, or browser.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),React=require('react'),cache=new Map();
let cursor=0,values=[],requests=[],mode='proxy';
const context={brand:{slug:'magenta-preview'},user:{isAdmin:false,brandWebRole:'owner'},currentOperator:{role:'ADMIN'},profileCode:'retail',effectiveEntitlements:['pos.products'],effectiveCommercialAccess:{effective:{accessAllowed:true}}};
const mockReact={...React,useState:initial=>{const i=cursor++;if(!(i in values))values[i]=typeof initial==='function'?initial():initial;return [values[i],v=>{values[i]=typeof v==='function'?v(values[i]):v;}];},useEffect:()=>{},useCallback:fn=>fn};
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file);const m={exports:{}};cache.set(file,m.exports);const deps=name=>{if(name.endsWith('.module.css'))return {default:{},__esModule:true};if(name==='react')return mockReact;if(name==='next/navigation')return {useSearchParams:()=>new URLSearchParams()};if(name==='next/link')return {default:()=>null,__esModule:true};if(name.endsWith('/pos-shell'))return {usePosContext:()=>context};if(name==='./order-detail')return {OrderDetail:()=>null,OrderStatus:()=>null};if(name.startsWith('.')||name.startsWith('@/')){const base=name.startsWith('@/')?path.resolve('src',name.slice(2)):path.resolve(path.dirname(file),name);return load([base,base+'.ts',base+'.tsx'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile()));}return require(name);};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,{module:m,exports:m.exports,require:deps,URLSearchParams,AbortController,structuredClone,fetch:async(url,init)=>{const post=init?.method==='POST';requests.push({post,body:post?JSON.parse(init.body):null});if(post&&mode==='proxy')return {ok:false,status:503,json:async()=>({ok:false,code:'MAGENTA_PREVIEW_API_DISABLED'})};if(post&&mode==='proxy-config')return {ok:false,status:503,json:async()=>({ok:false,code:'MAGENTA_PREVIEW_NOT_CONFIGURED'})};if(post&&mode==='server-invalid')return {ok:false,status:503,json:async()=>{throw Error('invalid')}};if(post&&mode==='domain')return {ok:false,status:409,json:async()=>({ok:false,error:'Configuración no disponible.',code:'POS_WEB_SAVE_FAILED'})};if(post&&mode.startsWith('server-'))return {ok:false,status:503,json:async()=>({ok:false,error:'No se pudo confirmar el cambio.',code:'POS_WEB_SAVE_FAILED'})};if(post&&mode==='invalid')return {ok:true,json:async()=>{throw Error('invalid')}};if(post&&mode.startsWith('network-'))throw Error('connection lost');if(post)return {ok:true,json:async()=>({result:{revision:2}})};if(mode==='load-fails')throw Error('failed load');let document=structuredClone(values[1]);if(mode==='network-old')document=structuredClone(values[0].document);if(mode==='network-stored')document=structuredClone(requests.find(r=>r.post).body.document);if(mode==='network-conflict'||mode==='network-close-conflict'||mode==='server-close-conflict')document={...structuredClone(values[0].document),name:'Edición ajena'};if(['network-close-old','server-close-old','server-close-old-revision'].includes(mode))document=structuredClone(values[0].document);if(['network-close-stored','server-close-stored','server-close-stored-revision'].includes(mode))document={...structuredClone(values[0].document),shipping:{...values[0].document.shipping,enabled:false}};const revision=['network-old','network-close-old','server-close-old'].includes(mode)?values[0].revision:mode==='server-close-old-revision'?values[0].revision+1:mode==='server-close-stored-revision'?values[0].revision+2:mode.includes('close-')?values[0].revision+1:2;return {ok:true,json:async()=>({...values[0],revision,document})};}});return m.exports;}
const contract=load('packages/own-storefront/operations-contract.ts'),{StoreOperations}=load('src/app/brand/[brandSlug]/pos/online-store/operations.tsx'),id='11111111-1111-4111-8111-111111111111';
const doc={...contract.emptyStoreSettings(),name:'Fixture',locationId:id},metadata={revision:1,document:structuredClone(doc),locations:[{id,name:'Sucursal',currency:'MXN'}],products:[],recipients:[id],payment:{status:'TEST_CONFIGURED'},domain:{url:null,status:'NOT_CONFIGURED'}};
const reset=()=>{values=[];requests=[];values[0]=structuredClone(metadata);values[1]={...structuredClone(doc),whatsapp:'+1 (202) 555-0100',payments:{stripe:false,whatsapp:true}};values[7]=false;};
const tree=()=>{cursor=0;const e=StoreOperations({});return e.type(e.props);};
function nodes(e){if(!e||typeof e!=='object')return [];return [e,...React.Children.toArray(e.props?.children).flatMap(nodes)];}
const submit=()=>nodes(tree()).find(e=>e.type==='form').props.onSubmit({preventDefault(){}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
for(const [scenario,expected] of [['proxy','MAGENTA_PREVIEW_API_DISABLED'],['proxy-config','MAGENTA_PREVIEW_NOT_CONFIGURED'],['domain','Configuración no disponible.']]){reset();mode=scenario;const original=JSON.stringify(values[1]);submit();await tick();assert.ok(values[5].includes(expected));assert.equal(JSON.stringify(values[1]),original);assert.equal(values[13],false);assert.equal(requests.filter(r=>r.post).length,1);}
reset();mode='load-fails';const original=JSON.stringify(values[1]);submit();await tick();assert.match(values[5],/se guardó, pero no se pudo actualizar/);assert.equal(values[13],true);assert.equal(JSON.stringify(values[1]),original);let all=nodes(tree());assert.ok(all.find(e=>e.type==='button'&&e.props.type==='submit').props.disabled);assert.ok(all.some(e=>e.type==='button'&&e.props.children==='Reintentar carga'));submit();await tick();assert.equal(requests.filter(r=>r.post).length,1,'must not submit again before reload');mode='success';all.find(e=>e.type==='button'&&e.props.children==='Reintentar carga').props.onClick();await tick();assert.equal(values[13],false);assert.equal(values[0].revision,2);
for(const scenario of ['invalid','server-invalid']){reset();mode=scenario;submit();await tick();assert.equal(values[13],true);assert.match(values[5],/No se pudo confirmar/);assert.ok(nodes(tree()).some(e=>e.type==='button'&&e.props.children==='Reintentar carga'));}
for(const scenario of ['network-old','network-stored','network-conflict']){
 reset();mode=scenario;const draft=JSON.stringify(values[1]);submit();await tick();assert.equal(values[13],true);assert.equal(values[14],true);assert.match(values[5],/No se pudo confirmar si el cambio se guardó/);assert.equal(JSON.stringify(values[1]),draft);submit();await tick();assert.equal(requests.filter(r=>r.post).length,1);
 nodes(tree()).find(e=>e.type==='button'&&e.props.children==='Reintentar carga').props.onClick();await tick();
 if(scenario==='network-old'){assert.equal(values[13],false);assert.equal(JSON.stringify(values[1]),draft);assert.match(values[6],/borrador se conserva/);}
 else if(scenario==='network-stored'){assert.equal(values[13],false);assert.equal(JSON.stringify(values[1]),JSON.stringify(requests.find(r=>r.post).body.document));assert.match(values[6],/confirmado al recargar/);}
 else{assert.equal(values[13],true);assert.equal(JSON.stringify(values[1]),draft);assert.match(values[5],/configuración cambió/);submit();await tick();assert.equal(requests.filter(r=>r.post).length,1,'conflict must not overwrite a different document');}
}
reset();mode='network-old';values[0].document=contract.parseStoreSettings(values[1]);const ambiguousDraft=JSON.stringify(values[1]);submit();await tick();nodes(tree()).find(e=>e.type==='button'&&e.props.children==='Reintentar carga').props.onClick();await tick();assert.equal(JSON.stringify(values[1]),ambiguousDraft,'ambiguous identical baseline/submission must retain draft');assert.match(values[6],/borrador se conserva/);
// Only a raw shipping-only close uses the special action; pending extra edits
// and normalized values are never silently replaced or sent as protected input.
for(const scenario of ['network-close-old','network-close-stored','network-close-conflict']){
 reset();mode=scenario;
 const before={...structuredClone(doc),whatsapp:'+52 (55) 0000-0000',shipping:{...doc.shipping,enabled:true},payments:{stripe:true,whatsapp:false}};
 values[0]={...values[0],revision:11,document:structuredClone(before)};
 values[1]={...structuredClone(before),shipping:{...before.shipping,enabled:false}};
 const draft=JSON.stringify(values[1]);submit();await tick();
 assert.deepEqual(requests.find(r=>r.post).body,{action:'closeShipping',revision:11});
 assert.equal(values[13],true);assert.equal(values[14],true);assert.equal(JSON.stringify(values[1]),draft);
 nodes(tree()).find(e=>e.type==='button'&&e.props.children==='Reintentar carga').props.onClick();await tick();
 if(scenario==='network-close-old'){assert.equal(values[13],false);assert.equal(JSON.stringify(values[1]),draft);assert.match(values[6],/borrador se conserva/);}
 else if(scenario==='network-close-stored'){assert.equal(values[13],false);assert.equal(values[1].shipping.enabled,false);assert.match(values[6],/confirmado al recargar/);}
 else{assert.equal(values[13],true);assert.equal(JSON.stringify(values[1]),draft);assert.match(values[5],/configuración cambió/);submit();await tick();assert.equal(requests.filter(r=>r.post).length,1);}
}
// A server 5xx can arrive after an RPC committed. It is never retried until a
// fresh document AND revision match the expected old or newly saved state.
for(const scenario of ['server-close-old','server-close-stored','server-close-conflict','server-close-old-revision','server-close-stored-revision']){
 reset();mode=scenario;
 const before={...structuredClone(doc),shipping:{...doc.shipping,enabled:true},payments:{stripe:true,whatsapp:false}};
 values[0]={...values[0],revision:11,document:structuredClone(before)};
 values[1]={...structuredClone(before),shipping:{...before.shipping,enabled:false}};
 const pending=JSON.stringify(values[1]);submit();await tick();
 assert.deepEqual(requests.find(r=>r.post).body,{action:'closeShipping',revision:11});
 assert.equal(values[13],true);assert.equal(values[14],true);assert.match(values[5],/No se pudo confirmar si el cambio se guardó/);
 assert.equal(JSON.stringify(values[1]),pending);submit();await tick();assert.equal(requests.filter(r=>r.post).length,1);
 nodes(tree()).find(e=>e.type==='button'&&e.props.children==='Reintentar carga').props.onClick();await tick();
 if(scenario==='server-close-old'){assert.equal(values[13],false);assert.equal(JSON.stringify(values[1]),pending);assert.match(values[6],/borrador se conserva/);}
 else if(scenario==='server-close-stored'){assert.equal(values[13],false);assert.equal(values[0].revision,12);assert.equal(values[1].shipping.enabled,false);assert.match(values[6],/confirmado al recargar/);}
 else{assert.equal(values[13],true);assert.equal(JSON.stringify(values[1]),pending);assert.match(values[5],/configuración cambió/);submit();await tick();assert.equal(requests.filter(r=>r.post).length,1);}
}
reset();mode='domain';const before={...structuredClone(doc),shipping:{...doc.shipping,enabled:true},payments:{stripe:true,whatsapp:false}};
values[0]={...values[0],revision:11,document:structuredClone(before)};values[1]={...structuredClone(before),name:'Edición pendiente',shipping:{...before.shipping,enabled:false}};
submit();await tick();assert.equal(requests.find(r=>r.post).body.action,'settings');assert.equal(values[1].name,'Edición pendiente');
console.log('PASS proxy/domain messages, retained drafts, confirmed POST plus failed reload, and uncertain POST reconciled against unchanged, saved, or conflicting documents. Synthetic transport; no browser.');
