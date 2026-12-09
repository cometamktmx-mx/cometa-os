// Interactive React-state harness; no browser, real credentials or network.
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),transpile=(file,jsx=false)=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:jsx?ts.JsxEmit.ReactJSX:undefined,esModuleInterop:true}}).outputText;
function moduleOf(file,deps={}){const m={exports:{}};vm.runInNewContext(transpile(file),{module:m,exports:m.exports,require:n=>deps[n]??require(n)});return m.exports;}
const product=moduleOf('packages/own-storefront/product-contract.ts'),contract=moduleOf('packages/own-storefront/carrier-context-contract.ts',{'./product-contract':product});
const location='22222222-2222-4222-8222-222222222222',productId='33333333-3333-4333-8333-333333333333';
async function harness({loadFails=false}={}){
 let cursor=0,tree,fail=loadFails,stored=null,puts=0,holdSave=false,releaseSave;const slots=[],effects=[];
 const hooks={useState:init=>{const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return [slots[i],value=>slots[i]=typeof value==='function'?value(slots[i]):value];},useRef:init=>{const i=cursor++;return slots[i]??(slots[i]={current:init});},useCallback:f=>f,useEffect:f=>effects.push(f)};
 const m={exports:{}},source=transpile('src/app/brand/[brandSlug]/pos/online-store/shipping-context/shipping-context.tsx',true);
 vm.runInNewContext(source,{module:m,exports:m.exports,URL,AbortController,window:{addEventListener(){},removeEventListener(){},confirm:()=>true},document:{addEventListener(){},removeEventListener(){}},fetch:async(_url,options)=>{if(fail)return {ok:false,json:async()=>({error:'No fue posible cargar.'})};if(options?.method==='PUT'){puts++;const body=JSON.parse(options.body);assert.equal(body.revision,stored?.revision??0);if(holdSave)await new Promise(resolve=>{releaseSave=resolve;});stored={...contract.parseCarrierContext(body.context),revision:body.revision+1};return {ok:true,json:async()=>({context:stored})};}return {ok:true,json:async()=>({context:stored,location:{id:location,name:'Sucursal TEST',country:'MX'},products:[{id:productId,name:'Producto TEST'}]})};},require:n=>n==='react'?hooks:n==='next/link'?{__esModule:true,default:'a'}:n==='../../../components/pos-shell'?{usePosContext:()=>({brand:{slug:'magenta-preview'}})}:n.endsWith('/carrier-context-contract')?contract:require(n)});
 const render=()=>{cursor=0;effects.length=0;const wrapper=m.exports.ShippingContext();tree=wrapper.type(wrapper.props);return tree;};
 const nodes=()=>{const all=[];const visit=x=>{if(Array.isArray(x)){x.forEach(visit);return;}if(x&&typeof x==='object'){all.push(x);visit(x.props?.children);}};visit(tree);return all;};
 const label=name=>nodes().find(n=>n.type==='label'&&Array.isArray(n.props.children)&&n.props.children[0]===name);
 const child=(node,type)=>{const queue=[node?.props?.children];while(queue.length){const value=queue.shift();if(Array.isArray(value))queue.push(...value);else if(value&&typeof value==='object'){if(value.type===type)return value;queue.push(value.props?.children);}}};
 const button=name=>nodes().find(n=>n.type==='button'&&n.props.children===name),settle=async()=>{for(let n=0;n<200;n++)await Promise.resolve();render();};
 render();effects[0]();await settle();return {render,settle,label,child,button,nodes,get puts(){return puts;},setFail:value=>fail=value,setHoldSave:value=>holdSave=value,releaseSave:()=>releaseSave?.()};
}
const missing=await harness();assert.ok(missing.nodes().some(n=>n.props?.children==='Sin datos guardados'));assert.equal(missing.child(missing.label('País (código de dos letras, por ejemplo MX)'),'input').props.value,'MX');
for(const [name,value] of [['Código postal','00000'],['Estado','TEST'],['Municipio o ciudad','TEST'],['Colonia','TEST']]){missing.child(missing.label(name),'input').props.onChange({target:{value}});missing.render();}
missing.button('Agregar perfil de producto').props.onClick();missing.render();assert.equal(missing.child(missing.label('Peso de una pieza (g)'),'input').props.value,'');
missing.child(missing.label('Producto'),'select').props.onChange({target:{value:productId}});missing.render();
for(const [name,value] of [['Máximo de piezas por bulto','2'],['Peso de una pieza (g)','100'],['Peso del empaque vacío (g)','0'],['Largo exterior (mm)','100'],['Ancho exterior (mm)','100'],['Alto exterior (mm)','100']]){missing.child(missing.label(name),'input').props.onChange({target:{value}});missing.render();}
const stalePostal=missing.child(missing.label('Código postal'),'input'),staleProduct=missing.child(missing.label('Producto'),'select'),staleRemove=missing.button('Quitar perfil'),staleAdd=missing.button('Agregar perfil de producto');
const save=missing.button('Guardar datos de envío');assert.equal(save.props.disabled,false);missing.setHoldSave(true);save.props.onClick();save.props.onClick();missing.render();
assert.equal(missing.child(missing.label('Código postal'),'input').props.disabled,true);assert.equal(missing.child(missing.label('Producto'),'select').props.disabled,true);
assert.equal(missing.button('Quitar perfil').props.disabled,true);assert.equal(missing.button('Agregar perfil de producto').props.disabled,true);
// A queued event from the previous render must not mutate the submitted draft.
stalePostal.props.onChange({target:{value:'99999'}});staleProduct.props.onChange({target:{value:''}});staleRemove.props.onClick();staleAdd.props.onClick();missing.render();
assert.equal(missing.child(missing.label('Código postal'),'input').props.value,'00000');assert.equal(missing.child(missing.label('Producto'),'select').props.value,productId);
missing.releaseSave();await missing.settle();assert.equal(missing.puts,1);assert.ok(missing.nodes().some(n=>n.props?.children==='Datos guardados'));assert.equal(missing.child(missing.label('Código postal'),'input').props.value,'00000');
const denied=await harness({loadFails:true});assert.equal(denied.button('Guardar datos de envío'),undefined);assert.ok(denied.button('Reintentar'));denied.setFail(false);denied.button('Reintentar').props.onClick();await denied.settle();assert.ok(denied.nodes().some(n=>n.props?.children==='Sin datos guardados'));
console.log('PASS carrier context UI: no invented weights, saved location country, explicit save, one write, load-error retry; synthetic state, no browser.');
