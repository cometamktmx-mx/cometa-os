// Actual component tree with deterministic hook/transport harness; not visual browser QA.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),React=require('react'),cache=new Map();let cursor=0,values=[],requests=[];
let context={brand:{slug:'fixture'},user:{isAdmin:false,brandWebRole:'owner'},currentOperator:{role:'ADMIN'},profileCode:'retail',effectiveEntitlements:['pos.products'],effectiveCommercialAccess:{effective:{accessAllowed:true}}};
const mockReact={...React,useState:initial=>{const i=cursor++;if(!(i in values))values[i]=typeof initial==='function'?initial():initial;return [values[i],v=>{values[i]=typeof v==='function'?v(values[i]):v;}];},useEffect:()=>{},useCallback:fn=>fn};
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file);const m={exports:{}};cache.set(file,m.exports);const deps=name=>{if(name.endsWith('.module.css'))return {default:{},__esModule:true};if(name==='react')return mockReact;if(name==='next/navigation')return {useSearchParams:()=>new URLSearchParams()};if(name==='next/link')return {default:()=>null,__esModule:true};if(name.endsWith('/pos-shell'))return {usePosContext:()=>context};if(name==='./order-detail')return {OrderDetail:()=>null,OrderStatus:()=>null};if(name.startsWith('.')||name.startsWith('@/')){const base=name.startsWith('@/')?path.resolve('src',name.slice(2)):path.resolve(path.dirname(file),name);return load([base,base+'.ts',base+'.tsx'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile()));}return require(name);};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,{module:m,exports:m.exports,require:deps,URLSearchParams,AbortController,structuredClone,fetch:async(url,init)=>{requests.push({url,body:init?.body?JSON.parse(init.body):null});if(init?.method==='POST')return {ok:true,json:async()=>({result:{revision:2}})};return {ok:true,json:async()=>({...values[0],revision:2,document:requests.find(r=>r.body)?.body.document})};}});return m.exports;}
const contract=load('packages/own-storefront/operations-contract.ts'),{StoreOperations}=load('src/app/brand/[brandSlug]/pos/online-store/operations.tsx'),id='11111111-1111-4111-8111-111111111111';
const doc={...contract.emptyStoreSettings(),name:'Fixture',locationId:id};
values[0]={revision:1,document:structuredClone(doc),locations:[{id,name:'Sucursal',currency:'MXN'}],products:[],recipients:[id],payment:{status:'TEST_CONFIGURED',chargesEnabled:true,payoutsEnabled:true,account:'acct_test'},domain:{url:'https://example.test',status:'CONFIGURED_NOT_VERIFIED'}};values[1]={...doc,whatsapp:'',payments:{stripe:false,whatsapp:true}};values[7]=false;
const tree=()=>{cursor=0;const e=StoreOperations({});return e.type(e.props);};
function nodes(e){if(!e||typeof e!=='object')return [];return [e,...React.Children.toArray(e.props?.children).flatMap(nodes)];}
let all=nodes(tree());assert.equal(all.filter(e=>e.type==='section'&&e.props.style?.display!=='none').length,2);assert.ok(all.some(e=>e.props['aria-label']==='Secciones de configuración'));
const hasAppearance=()=>nodes(tree()).some(e=>e.props?.href==='/brand/fixture/pos/online-store/appearance');
assert.equal(hasAppearance(),true,'owner with product access');
for(const patch of [{user:{isAdmin:false,brandWebRole:'admin'}},{user:{isAdmin:true,brandWebRole:null}}]){const old=context;context={...context,...patch};assert.equal(hasAppearance(),true);context=old;}
for(const patch of [{user:{isAdmin:false,brandWebRole:null}},{currentOperator:null},{currentOperator:{role:'ADMIN',retailPermissions:[]}},{profileCode:'restaurant'},{effectiveEntitlements:[]},{effectiveCommercialAccess:{effective:{accessAllowed:false}}}]){const old=context;context={...context,...patch};assert.equal(hasAppearance(),false);context=old;}
console.log('PASS Appearance navigation: owner, tenant/global admin, operator, entitlement and retail/commercial boundaries.');
all.find(e=>e.type==='form').props.onSubmit({preventDefault(){}});all=nodes(tree());assert.ok(values[11].whatsapp);assert.equal(values[1].whatsapp,'');assert.equal(requests.length,0);assert.ok(all.some(e=>e.type==='input'&&e.props['aria-describedby']==='error-whatsapp'));
values[1]={...values[1],whatsapp:'+1 (202) 555-0100'};all=nodes(tree());all.find(e=>e.type==='form').props.onSubmit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));assert.equal(requests[0].body.document.whatsapp,'12025550100');assert.equal(values[0].revision,2);assert.equal(values[1].whatsapp,'12025550100');
for(const section of ['General','Envíos y recolección','Pagos','Mayoreo','Dominio','Políticas','Notificaciones']){values[10]=section;all=nodes(tree());assert.equal(all.filter(e=>e.type==='section'&&e.props.style?.display!=='none').length,section==='Envíos y recolección'||section==='General'?2:1);}
values[11]={'shipping.minDays':'Revisa el mínimo.','shipping.maxDays':'Revisa el máximo.'};all=nodes(tree());for(const key of Object.keys(values[11]))assert.ok(all.some(e=>e.type==='input'&&e.props['aria-describedby']==='error-'+key));
console.log('PASS settings component: seven sections, field errors, draft retained on failure, normalized successful save/reload. Hook/transport harness; browser review pending.');
const amounts=load('packages/own-storefront/settings-presentation.ts');
for(const [input,cents] of [['0',0],['0.01',1],['25.50',2550],['25,50',2550],['999999.99',99999999],['1000000',100000000]])assert.equal(amounts.pesosToCents(input),cents);
for(const input of ['', '1.', '-1', '1.001', '1e3', 'Infinity', '1000000.01','1,000.50'])assert.throws(()=>amounts.pesosToCents(input));
for(const cents of [0,1,10,99,100,2550,99999999,100000000])assert.equal(amounts.pesosToCents(amounts.centsToPesos(cents)),cents);
values[10]='Envíos y recolección';values[12]={fee:'25.51',free:'1000.10'};requests=[];
all=nodes(tree());all.find(e=>e.type==='form').props.onSubmit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));
assert.equal(requests[0].body.document.shipping.feeCents,2551);assert.equal(requests[0].body.document.shipping.freeFromCents,100010);assert.equal(values[12],null);
requests=[];values[12]={fee:'1.',free:''};all=nodes(tree());all.find(e=>e.type==='form').props.onSubmit({preventDefault(){}});assert.equal(requests.length,0);assert.equal(values[12].fee,'1.');assert.ok(values[11]['shipping.feeCents']);
values[12]={fee:'25.51',free:''};all=nodes(tree());all.find(e=>e.type==='form').props.onSubmit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));assert.equal(requests[0].body.document.shipping.freeFromCents,null);
const visibleText=e=>typeof e==='string'?e:Array.isArray(e)?e.map(visibleText).join(' '):e&&typeof e==='object'?visibleText(e.props?.children):'';assert.equal(visibleText(tree()).includes(id),false,'Recipient UUID must never be visible');
console.log('PASS exact pesos/cents boundaries, invalid decimal draft retention, blank free-shipping threshold and no UUID labels.');

// Missing capability is unknown for Magenta even if an older API omits it.
// The UI hides legacy pricing; the server independently checks every save.
context={...context,brand:{slug:'magenta-preview'}};values=[];requests=[];
values[0]={revision:1,document:structuredClone(doc),locations:[{id,name:'Sucursal',currency:'MXN'}],products:[],recipients:[id],payment:{status:'NOT_CONFIGURED'},domain:{url:null,status:'NOT_CONFIGURED'}};
values[1]=structuredClone(doc);values[7]=false;values[10]='Envíos y recolección';
all=nodes(tree());assert.match(visibleText(tree()),/No se puede verificar la protección de envíos cotizados/);assert.doesNotMatch(visibleText(tree()),/Prefijos postales cubiertos/);
let shippingLabel=all.find(e=>e.type==='label'&&visibleText(e).trim()==='Habilitar envío');assert.ok(shippingLabel);assert.equal(nodes(shippingLabel).find(e=>e.type==='input').props.disabled,true);
values[0]={...values[0],shippingCapability:'LEGACY'};assert.match(visibleText(tree()),/No se puede verificar la protección/,'Magenta cannot fall back to legacy');
values[0]={...values[0],shippingCapability:'QUOTED'};all=nodes(tree());assert.match(visibleText(tree()),/No necesitas enumerar prefijos/);assert.doesNotMatch(visibleText(tree()),/Prefijos postales cubiertos/);
shippingLabel=all.find(e=>e.type==='label'&&visibleText(e).trim()==='Habilitar envío');assert.equal(nodes(shippingLabel).find(e=>e.type==='input').props.disabled,false);
values[1]={...values[1],shipping:{...values[1].shipping,enabled:true}};requests=[];all=nodes(tree());all.find(e=>e.type==='form').props.onSubmit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));
assert.equal(requests[0].body.action,'settings');assert.equal(requests[0].body.document.shipping.enabled,true);assert.equal(requests[0].body.document.shipping.postalPrefixes.length,0);assert.equal(Object.hasOwn(requests[0].body,'shippingCapability'),false);
context={...context,brand:{slug:'fixture'}};values[0]={...values[0],shippingCapability:'LEGACY'};assert.match(visibleText(tree()),/Prefijos postales cubiertos/,'unrelated brands retain legacy settings');
console.log('PASS quoted settings UI: unknown guard fails closed, verified mode permits empty prefixes, legacy brand unchanged. Synthetic component.');
