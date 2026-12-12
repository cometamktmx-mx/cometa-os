import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';

// Actual component functions/handlers; hooks and HTTP transport are injected.
const file='src/app/brand/[brandSlug]/pos/products/product-channels.tsx';
const source=fs.readFileSync(file,'utf8');
const fixture={physicalRequested:true,onlineRequested:false,revision:0,physicalEffective:true,onlineEffective:false,catalogEligible:true,canManagePhysical:true,canManageOnline:true,serviceStatus:'enabled'};
let cursor=0,states=[],effects=[],layoutDeps=null,layoutCleanup=null,mountedKey=null,deferPatches=false,pendingPatches=[],reply={ok:true,channels:{...fixture,onlineRequested:true,onlineEffective:true,revision:1}},calls=[];
const scope={exports:{},require(name){
 if(name==='react')return {useEffect(fn){effects.push(fn);},useLayoutEffect(fn,deps){if(!layoutDeps||deps.some((v,i)=>v!==layoutDeps[i])){layoutCleanup?.();layoutDeps=[...deps];layoutCleanup=fn();}},useRef(initial){const i=cursor++;if(!(i in states))states[i]={current:initial};return states[i];},useState(initial){const i=cursor++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value;}];}};
 if(name==='react/jsx-runtime')return jsx;
 if(name==='@/lib/pos/client-transport')return {usePosFetch:()=>async(url,options)=>{calls.push({url,options});if(deferPatches&&options?.method==='PATCH')return await new Promise(resolve=>pendingPatches.push(body=>resolve({ok:body.ok,json:async()=>body})));return {ok:reply.ok,json:async()=>reply};}};
 throw Error('Unexpected import '+name);
}};
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,scope);
function render(productId='fixture',brandSlug='m1-brand'){
 const component=scope.exports.ProductSalesChannels({brandSlug,productId});
 if(mountedKey!==null&&component.key!==mountedKey){layoutCleanup?.();states=[];layoutDeps=null;layoutCleanup=null;}
 mountedKey=component.key;cursor=0;effects=[];return component.type(component.props);
}
function reset(data=fixture){states=[data,data?.physicalRequested??true,data?.onlineRequested??false,false,null,null,false,0,false,data?'/api/pos/products/fixture/channels?brandSlug=m1-brand':null,null];calls=[];layoutDeps=null;layoutCleanup=null;mountedKey=null;deferPatches=false;pendingPatches=[];}
function elements(node){if(!node||typeof node!=='object')return [];if(Array.isArray(node))return node.flatMap(elements);return [node,...elements(node.props?.children)];}
reset();let tree=render();let inputs=elements(tree).filter(n=>n.type==='input');assert.equal(inputs.length,2);assert.equal(inputs[0].props.checked,true);assert.equal(inputs[1].props.checked,false);
inputs[1].props.onChange({target:{checked:true}});tree=render();elements(tree).find(n=>n.type==='button'&&n.props.children==='Guardar canales').props.onClick();
await new Promise(r=>setImmediate(r));assert.deepEqual(JSON.parse(calls[0].options.body),{physicalRequested:true,onlineRequested:true,revision:0});assert.equal(states[0].revision,1);assert.match(renderToStaticMarkup(render()),/Canales guardados/);
reply={ok:false,error:'Conflicto: recarga'};elements(render()).find(n=>n.type==='button'&&n.props.children==='Guardar canales').props.onClick();await new Promise(r=>setImmediate(r));assert.equal(states[6],true);tree=render();assert.match(renderToStaticMarkup(tree),/Conflicto/);assert.match(renderToStaticMarkup(tree),/Estado de canales desconocido/);assert.equal(elements(tree).filter(n=>n.type==='input').length,0);
reset({...fixture,serviceStatus:'suspended',onlineRequested:true});inputs=elements(render()).filter(n=>n.type==='input');assert.equal(inputs[1].props.checked,true);assert.match(renderToStaticMarkup(render()),/selección guardada se conserva/);
reset({...fixture,serviceStatus:'disabled'});assert.equal(elements(render()).filter(n=>n.type==='input')[1].props.disabled,true);
reset({...fixture,canManageOnline:false});assert.equal(elements(render()).filter(n=>n.type==='input')[1].props.disabled,true);
reset(null);assert.match(renderToStaticMarkup(render()),/Cargando canales/);assert.match(renderToStaticMarkup(render(null)),/La selección se conserva al guardar el producto/);

// Failed GET must never present the initial true/false values as saved state.
reset(null);reply={ok:false,error:'Consulta fallida'};tree=render();effects[1]();await new Promise(r=>setImmediate(r));tree=render();
assert.match(renderToStaticMarkup(tree),/Estado de canales desconocido/);
assert.match(renderToStaticMarkup(tree),/Consulta fallida/);
assert.equal(elements(tree).filter(n=>n.type==='input').length,0);
assert.ok(!elements(tree).some(n=>n.type==='button'&&n.props.children==='Guardar canales'));
elements(tree).find(n=>n.type==='button'&&n.props.children==='Reintentar consulta').props.onClick();
reply={ok:true,channels:{...fixture,onlineRequested:true,onlineEffective:true,revision:3}};
tree=render();assert.match(renderToStaticMarkup(tree),/Cargando canales/);effects[1]();await new Promise(r=>setImmediate(r));tree=render();
assert.equal(elements(tree).filter(n=>n.type==='input')[1].props.checked,true);
assert.match(renderToStaticMarkup(tree),/Publicación online solicitada: sí/);
// A reload performs another GET and reflects the returned saved revision.
elements(tree).find(n=>n.type==='button'&&n.props.children==='Recargar canales').props.onClick();
tree=render();assert.equal(elements(tree).filter(n=>n.type==='input').length,0);effects[1]();await new Promise(r=>setImmediate(r));tree=render();
assert.equal(elements(tree).filter(n=>n.type==='input')[1].props.checked,true);assert.equal(states[0].revision,3);
// Switching product cannot briefly display the previously loaded checkboxes.
tree=render('different');assert.equal(elements(tree).filter(n=>n.type==='input').length,0);
// Invalid successful payload is treated as unknown, not as unchecked channels.
reset(null);reply={ok:true,channels:{physicalRequested:true}};tree=render();effects[1]();await new Promise(r=>setImmediate(r));tree=render();
assert.match(renderToStaticMarkup(tree),/Estado de canales desconocido/);assert.equal(elements(tree).filter(n=>n.type==='input').length,0);
// An old PATCH cannot overwrite the next product or clear its in-flight busy state.
for(const destination of [['different','m1-brand'],['fixture','other-brand']])for(const late of [{ok:true,channels:{...fixture,revision:2}},{ok:false,error:'Error antiguo'}]){
 reset();deferPatches=true;tree=render();elements(tree).find(n=>n.type==='button'&&n.props.children==='Guardar canales').props.onClick();assert.equal(states[3],true);
 tree=render(...destination);reply={ok:true,channels:{...fixture,onlineRequested:true,onlineEffective:true,revision:8}};effects[1]();await new Promise(r=>setImmediate(r));tree=render(...destination);
 assert.equal(states[0].revision,8);assert.equal(states[3],false);
 elements(tree).find(n=>n.type==='button'&&n.props.children==='Guardar canales').props.onClick();assert.equal(states[3],true);assert.equal(pendingPatches.length,2);
 pendingPatches[0](late);await new Promise(r=>setImmediate(r));tree=render(...destination);
 assert.equal(states[0].revision,8);assert.equal(states[3],true);assert.equal(states[6],false);assert.equal(states[4],null);
 pendingPatches[1]({ok:true,channels:{...fixture,onlineRequested:true,onlineEffective:true,revision:9}});await new Promise(r=>setImmediate(r));tree=render(...destination);
 assert.equal(states[0].revision,9);assert.equal(states[3],false);
}
const editor=fs.readFileSync('src/app/brand/[brandSlug]/pos/products/page.tsx','utf8');assert.match(editor,/!foodDirect \? <ProductSalesChannels/);assert.match(editor,/surface=administration/);
const register=fs.readFileSync('src/app/brand/[brandSlug]/pos/register/page.tsx','utf8');assert.match(register,/channel=physical/);
console.log('PASS M1 control: two checkboxes, payload limited to channels, save/reload state, conflict lock, suspension, permissions, Retail editor integration');
if(process.argv.includes('--evidence')){
 reset({...fixture,onlineRequested:true,onlineEffective:true,revision:1});const html=renderToStaticMarkup(render());
 const {compile}=await import('@tailwindcss/node');const compiler=await compile('@import "tailwindcss";',{base:process.cwd(),onDependency(){}});
 const css=compiler.build([...html.matchAll(/class="([^"]+)"/g)].flatMap(m=>m[1].split(/\s+/)));
 fs.mkdirSync('docs/evidence/m1',{recursive:true});fs.writeFileSync('docs/evidence/m1/product-channels-preview.html',`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>M1 control — fixture</title><style>${css}body{margin:0;padding:24px;background:#07111f;font-family:Arial,sans-serif}main{max-width:1000px;margin:auto}h1{color:white;font-size:28px}small{color:#ddd}</style><main><small>Control integrado en el editor Retail · preview aislado · datos sintéticos</small><h1>Canales del producto — prueba M1</h1>${html}</main></html>`);
}
