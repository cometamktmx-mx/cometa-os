import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';

// Run the real public product component with stable hook state and a delayed
// bag validation. No network, browser session or production data is used.
const nativeRequire=createRequire(import.meta.url),cache=new Map();
let state=[],cursor=0,pendingAdd,requested=[];
const hooks={
 useState(initial){const i=cursor++;if(!(i in state))state[i]=typeof initial==='function'?initial():initial;return [state[i],value=>{state[i]=typeof value==='function'?value(state[i]):value;}];},
 useRef(initial){const i=cursor++;if(!(i in state))state[i]={current:initial};return state[i];},
 useId:()=>':qty:',useEffect:()=>{},
};
const bag={readBag:()=>[],addToBag:(brand,product,variant,quantity)=>{requested.push({brand,product,variant,quantity});return new Promise(resolve=>{pendingAdd=resolve;});}};
const windowStub={dispatchEvent:()=>{},addEventListener:()=>{},removeEventListener:()=>{}};
const historyStub={state:null,replaceState:()=>{}};
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;const require=name=>{if(name==='react')return hooks;if(name==='next/link')return {default:'a'};if(name==='./bag')return bag;if(!name.startsWith('.'))return nativeRequire(name);const base=path.resolve(path.dirname(file),name);for(const ext of ['.ts','.tsx'])if(fs.existsSync(base+ext))return load(base+ext);throw Error(name);};vm.runInNewContext(js,{module:m,exports:m.exports,require,URL,URLSearchParams,Intl,console,window:windowStub,history:historyStub,CustomEvent:class {}});return m.exports;}
const {ProductDetail}=load('packages/own-storefront/product.tsx');
const {variantDisplayName,variantAttributesLabel}=load('packages/own-storefront/product-contract.ts');
assert.equal(variantDisplayName({name:'S ? BUBBLE GUM',options:{talla:'S',color:'BUBBLE GUM'}}),'S · BUBBLE GUM');
assert.equal(variantDisplayName({name:'S ? BUBBLE GUM',options:{color:'BUBBLE GUM'}}),'S · BUBBLE GUM','normalize only the recognized literal separator');
assert.equal(variantDisplayName({name:'Original',options:{talla:'M',color:'Azul',material:'algodón'}}),'M · Azul · material: algodón');
assert.equal(variantAttributesLabel(null,'Etiqueta histórica ? original'),'Etiqueta histórica ? original');
assert.equal(variantAttributesLabel(null,'S ? BUBBLE GUM'),'S · BUBBLE GUM');
assert.equal(variantAttributesLabel(null,'¿Qué ? Cómo?'),'¿Qué ? Cómo?');
assert.equal(variantAttributesLabel(null,'S? BUBBLE GUM'),'S? BUBBLE GUM');
assert.equal(variantAttributesLabel(['S','Azul'],'Original'),'Original');
assert.equal(variantAttributesLabel({talla:38,color:'Azul'},'Original'),'38 · Azul');
assert.equal(variantAttributesLabel({talla:{malformed:true},color:'Azul'},'Original'),'Original');
const colors=['azul estrella','cielo','mandarina','mango'];
const variants=colors.flatMap(color=>['XS','S','M'].map(size=>({id:`${color}-${size}`,name:`${size} · ${color}`,price:75,available:true,options:{color,talla:size}})));
const product={id:'product',brandId:'brand',name:'Prenda',currency:'MXN',content:{colors:colors.map(color=>({id:color,name:color,variantIds:variants.filter(v=>v.options.color===color).map(v=>v.id),hex:'',swatchPath:'',photos:[]})),benefits:[],details:[],guide:{content:'',imagePath:'',rows:[],columns:[]},wholesale:{enabled:false,content:'',title:''},relatedIds:[]},variants,related:[]};
const render=()=>{cursor=0;return ProductDetail({product,mediaBase:'https://test.invalid/'});};
function find(node,pred,out=[]){if(Array.isArray(node)){for(const item of node)find(item,pred,out);return out;}if(!node||typeof node!=='object'||!node.props)return out;if(pred(node))out.push(node);find(node.props.children,pred,out);return out;}
const text=node=>Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'&&node.props?text(node.props.children):typeof node==='boolean'?'':String(node??'');
const color=(tree,name)=>find(tree,n=>n.type==='button'&&n.props['aria-label']===`Color ${name}`)[0];
const size=(tree,name)=>find(tree,n=>n.type==='button'&&text(n)===name)[0];
const buy=tree=>find(tree,n=>n.type==='button'&&n.props.className==='mp-buy')[0];
let tree=render();size(tree,'S').props.onClick();tree=render();
const staleColor=color(tree,'cielo'),staleSize=size(tree,'M');
const staleQuantity=find(tree,n=>n.type==='input'&&n.props['aria-label']==='Cantidad')[0];
const staleIncrease=find(tree,n=>n.type==='button'&&n.props['aria-label']==='Aumentar cantidad')[0];
const add=buy(tree).props.onClick();tree=render();
assert.ok(color(tree,'cielo').props.disabled,'all color buttons must be disabled during validation');
assert.ok(size(tree,'M').props.disabled,'all size buttons must be disabled during validation');
staleColor.props.onClick();staleSize.props.onClick();staleQuantity.props.onChange({target:{value:'9'}});staleIncrease.props.onClick();tree=render();
assert.equal(color(tree,'azul estrella').props['aria-pressed'],true,'stale selection must not change');
assert.equal(size(tree,'S').props['aria-pressed'],true,'stale size must not change');
assert.equal(find(tree,n=>n.type==='input'&&n.props['aria-label']==='Cantidad')[0].props.value,1,'stale quantity handlers must not change the quantity');
assert.deepEqual(requested[0],{brand:'brand',product:'product',variant:'azul estrella-S',quantity:1});
pendingAdd({count:1,persisted:true});await add;tree=render();
assert.equal(text(find(tree,n=>n.props.className==='mp-status')[0]),'Agregado a tu bolsa: S · azul estrella · 1 pieza.');
color(tree,'cielo').props.onClick();tree=render();size(tree,'M').props.onClick();tree=render();
const addSecond=buy(tree).props.onClick();assert.equal(requested[1].variant,'cielo-M');pendingAdd({count:2,persisted:true});await addSecond;
// Recreate the exact intended 10-line sequence, selecting the actual UI
// controls each time and observing the IDs passed into the bag boundary.
state=[];requested=[];tree=render();find(tree,n=>n.type==='input'&&n.props['aria-label']==='Cantidad')[0].props.onChange({target:{value:'5'}});tree=render();
const intended=[...['azul estrella','cielo','mandarina'].flatMap(name=>['XS','S','M'].map(talla=>[name,talla])),['mango','M']];
for(const [name,talla] of intended){
 color(tree,name).props.onClick();tree=render();size(tree,talla).props.onClick();tree=render();
 const save=buy(tree).props.onClick();assert.equal(requested.at(-1).variant,`${name}-${talla}`);assert.equal(requested.at(-1).quantity,5);
 pendingAdd({count:requested.length*5,persisted:true});await save;tree=render();
 assert.equal(text(find(tree,n=>n.props.className==='mp-status')[0]),`Agregado a tu bolsa: ${talla} · ${name} · 5 piezas.`);
}
assert.equal(new Set(requested.map(x=>x.variant)).size,10);
const multi=[{id:'fabric-a',name:'Algodón',price:75,available:true,options:{color:'gris',talla:'S',material:'algodón'}},{id:'fabric-b',name:'Seda',price:75,available:true,options:{color:'gris',talla:'S',material:'seda'}}];
product.variants.push(...multi);product.content.colors.push({id:'gris',name:'gris',variantIds:multi.map(v=>v.id),hex:'',swatchPath:'',photos:[]});
tree=render();color(tree,'gris').props.onClick();tree=render();size(tree,'S').props.onClick();tree=render();
const extra=tree=>find(tree,n=>n.type==='button'&&text(n)==='material: seda')[0];
extra(tree).props.onClick();tree=render();const multiSave=buy(tree).props.onClick();tree=render();assert.equal(extra(tree).props.disabled,true,'extra attributes also lock while validating');
pendingAdd({count:55,persisted:true});await multiSave;
console.log('PASS ficha pública: selección bloqueada durante validación asíncrona, ID capturado y selección posterior correcta. Sin navegador ni red.');
