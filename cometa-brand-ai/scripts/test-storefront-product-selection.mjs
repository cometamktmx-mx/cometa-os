import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';

// Exercise real component handlers with deterministic local hook state; no I/O.
const nativeRequire=createRequire(import.meta.url), cache=new Map();
let state=[],cursor=0;
const hooks={useState(initial){const i=cursor++;if(!(i in state))state[i]=typeof initial==='function'?initial():initial;return [state[i],value=>{state[i]=typeof value==='function'?value(state[i]):value;}];},useId:()=>':quantity:',useEffect:()=>{},useRef:value=>({current:value})};
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;const require=name=>{if(name==='react')return hooks;if(name==='next/link')return {default:'a'};if(!name.startsWith('.'))return nativeRequire(name);const base=path.resolve(path.dirname(file),name);for(const ext of ['.ts','.tsx'])if(fs.existsSync(base+ext))return load(base+ext);throw Error(name);};vm.runInNewContext(js,{module:m,exports:m.exports,require,URL,URLSearchParams,Intl,console});return m.exports;}
const {ProductDetail}=load('packages/own-storefront/product.tsx');
const mkColor=(id,name,ids)=>({id,name,variantIds:ids,hex:'',swatchPath:'',photos:[]});
const mkVariant=(id,size,availability,extra={})=>({id,name:id,price:75,available:availability,options:{color:id,...(size===null?{}:{talla:size}),...extra}});
const product={id:'p',brandId:'b',name:'Prenda',currency:'MXN',generalImage:'brand/general.jpg',content:{colors:[mkColor('rose','Rosa',['s','m']),mkColor('blue','Azul',['xs']),mkColor('black','Negro',['u']),mkColor('grey','Gris',['cotton','silk'])],benefits:[],details:[],guide:{content:'',imagePath:'',rows:[],columns:[]},wholesale:{enabled:false,content:'',title:''},relatedIds:[]},variants:[mkVariant('s','S',true),mkVariant('m','M',false),mkVariant('xs','XS',true,{tejido:'suave'}),mkVariant('u','Única',null),mkVariant('cotton','M',true,{tejido:'algodón'}),mkVariant('silk','M',true,{tejido:'seda'})],related:[]};
const render=()=>{cursor=0;return ProductDetail({product,mediaBase:'https://test.invalid/',preview:true});};
function find(node,predicate,out=[]){if(Array.isArray(node)){for(const v of node)find(v,predicate,out);return out;}if(!node||typeof node!=='object'||!node.props)return out;if(predicate(node))out.push(node);find(node.props.children,predicate,out);return out;}
const label=(tree,text)=>find(tree,node=>node.props['aria-label']===text)[0];
const classes=(tree,name)=>find(tree,node=>String(node.props.className||'').split(' ').includes(name));
const content=node=>Array.isArray(node)?node.map(content).join(''):node&&typeof node==='object'&&node.props?content(node.props.children):typeof node==='boolean'?'':String(node??'');
const buttons=(tree,text)=>find(tree,node=>node.type==='button'&&content(node)===text);
let tree=render();
assert.equal(label(tree,'Color Rosa').props['aria-pressed'],true);
assert.equal(classes(tree,'mp-color-neutral').length,4);
assert.equal(content(label(tree,'Color Azul')),'');
label(tree,'Color Azul').props.onFocus();tree=render();
assert.ok(content(classes(tree,'mp-color-focus')[0]).includes('Azul'));
assert.ok(find(tree,node=>node.type==='legend'&&content(node)==='Color · Rosa').length===1);
assert.equal(label(tree,'Color Rosa').props['aria-pressed'],true);assert.equal(label(tree,'Color Azul').props['aria-pressed'],false);
label(tree,'Color Azul').props.onBlur();tree=render();assert.equal(classes(tree,'mp-color-focus').length,0);
product.content.colors[0].hex='#ab4321';product.content.colors[1].swatchPath='brand/web/swatches/blue.jpg';tree=render();
assert.equal(label(tree,'Color Rosa').props.style.backgroundColor,'#ab4321');
const blueImage=find(label(tree,'Color Azul'),node=>node.type==='img')[0];assert.ok(blueImage);blueImage.props.onError();tree=render();
assert.equal(find(label(tree,'Color Azul'),node=>node.type==='img').length,0);assert.equal(label(tree,'Color Azul').props.className,'mp-color-neutral');
assert.equal(buttons(tree,'S').length,1);assert.equal(buttons(tree,'MAgotado').length,1);
assert.ok(classes(tree,'mp-buy').every(b=>b.props.disabled));
buttons(tree,'S')[0].props.onClick();tree=render();assert.ok(classes(tree,'mp-buy').every(b=>!b.props.disabled));
buttons(tree,'MAgotado')[0].props.onClick();tree=render();assert.ok(classes(tree,'mp-buy').every(b=>b.props.disabled));assert.ok(content(tree).includes('Esta variante está agotada'));
label(tree,'Color Azul').props.onClick();tree=render();assert.ok(classes(tree,'mp-buy').every(b=>!b.props.disabled));assert.ok(content(classes(tree,'mp-single-variant')[0]).includes('XS'));assert.ok(content(classes(tree,'mp-single-variant')[0]).includes('tejido: suave'));
label(tree,'Color Negro').props.onClick();tree=render();assert.ok(classes(tree,'mp-buy').every(b=>b.props.disabled));assert.ok(content(tree).includes('Disponibilidad por confirmar'));assert.ok(content(classes(tree,'mp-single-variant')[0]).includes('Única'));
label(tree,'Color Gris').props.onClick();tree=render();assert.ok(classes(tree,'mp-buy').every(b=>b.props.disabled));assert.equal(buttons(tree,'M').length,1);assert.equal(buttons(tree,'tejido: algodón').length,1);assert.equal(buttons(tree,'tejido: seda').length,1);
buttons(tree,'tejido: seda')[0].props.onClick();tree=render();assert.ok(classes(tree,'mp-buy').every(b=>!b.props.disabled));
product.content.details.push({id:'copy',title:'Detalle',content:'Texto editado',enabled:true,open:false});tree=render();
assert.equal(buttons(tree,'tejido: seda')[0].props['aria-pressed'],true); // unrelated live edit preserves valid selection
product.content.colors.find(c=>c.id==='grey').variantIds=['cotton'];tree=render();
assert.ok(content(classes(tree,'mp-single-variant')[0]).includes('algodón')); // invalid selection reconciles to sole remaining variant
assert.ok(classes(tree,'mp-buy').every(b=>!b.props.disabled));
product.content.colors=product.content.colors.filter(c=>c.id!=='grey');tree=render();
assert.equal(label(tree,'Color Rosa').props['aria-pressed'],true);assert.equal(buttons(tree,'S').length,1);assert.equal(buttons(tree,'MAgotado').length,1);
assert.ok(classes(tree,'mp-buy').every(b=>b.props.disabled));assert.equal(buttons(tree,'tejido: seda').length,0); // removed color cannot expose other colors' variants
console.log('PASS ficha: selección automática única, tallas reales, agotado/desconocido, cambio de color y atributos que distinguen variantes.');
