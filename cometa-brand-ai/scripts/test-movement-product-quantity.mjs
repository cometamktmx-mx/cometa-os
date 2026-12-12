import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';

// Exercise the real component's event handlers with deterministic hook state.
// This is not a browser/layout test and does not contact a backend.
const nativeRequire = createRequire(import.meta.url), cache = new Map(), state = [];
let cursor = 0;
const reactHooks = {
  useState(initial) {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  },
  useId: () => ':quantity:', useEffect: () => {}, useRef: initial => ({current: initial}),
};
function load(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file).exports;
  const module = {exports:{}}; cache.set(file, module);
  const js = ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const require = name => {
    if (name === 'react') return reactHooks;
    if (name === 'next/link') return {default: 'a'};
    if (!name.startsWith('.')) return nativeRequire(name);
    const base = path.resolve(path.dirname(file),name);
    for (const ext of ['.ts','.tsx']) if (fs.existsSync(base+ext)) return load(base+ext);
    throw Error(`Missing ${name}`);
  };
  vm.runInNewContext(js,{module,exports:module.exports,require,URLSearchParams,Intl,console});
  return module.exports;
}
const {ProductDetail} = load('packages/own-storefront/product.tsx');
const colors = [
  {id:'pink',name:'Rosa',variantIds:['v1'],hex:'',swatchPath:'',photos:[{path:'brand/one.jpg',alt:'uno'},{path:'brand/two.jpg',alt:'dos'}]},
  {id:'blue',name:'Azul',variantIds:['v2'],hex:'',swatchPath:'',photos:[]},
];
const product = {id:'product',brandId:'brand',name:'Prenda',currency:'MXN',generalImage:'brand/general.jpg',content:{colors,benefits:[],details:[],guide:{content:'',imagePath:'',rows:[],columns:[]},wholesale:{enabled:false,content:'',title:''}},variants:[{id:'v1',name:'S',price:75,available:true,options:{}},{id:'v2',name:'M',price:75,available:true,options:{}}],related:[]};
const render = () => {cursor = 0; return ProductDetail({product,mediaBase:'https://example.test/',initialVariant:'v1',preview:true});};
function find(node, predicate, out=[]) {
  if (Array.isArray(node)) { for (const child of node) find(child,predicate,out); return out; }
  if (!node || typeof node !== 'object' || !node.props) return out;
  if (predicate(node)) out.push(node);
  find(node.props.children,predicate,out);
  return out;
}
const byLabel = (tree,label) => find(tree,node=>node.props['aria-label']===label)[0];
const byClass = (tree,name) => find(tree,node=>String(node.props.className||'').split(' ').includes(name));
let tree = render();
assert.equal(byLabel(tree,'Cantidad').props.value,1);
assert.equal(byLabel(tree,'Disminuir cantidad').props.disabled,true);
assert.equal(byLabel(tree,'Aumentar cantidad').props.disabled,false);
assert.equal(byClass(tree,'mp-thumbs').length,1);
byLabel(tree,'Aumentar cantidad').props.onClick(); tree=render();
assert.equal(byLabel(tree,'Cantidad').props.value,2);
byLabel(tree,'Cantidad').props.onChange({target:{value:'99'}}); tree=render();
assert.equal(byLabel(tree,'Aumentar cantidad').props.disabled,true);
byLabel(tree,'Disminuir cantidad').props.onClick(); tree=render();
assert.equal(byLabel(tree,'Cantidad').props.value,98);
byLabel(tree,'Cantidad').props.onChange({target:{value:'100'}}); tree=render();
assert.ok(byClass(tree,'mp-buy').every(button=>button.props.disabled));
byLabel(tree,'Disminuir cantidad').props.onClick(); tree=render();
assert.equal(byLabel(tree,'Cantidad').props.value,99);
byLabel(tree,'Cantidad').props.onChange({target:{value:''}}); tree=render();
assert.ok(byClass(tree,'mp-buy').every(button=>button.props.disabled));
byLabel(tree,'Aumentar cantidad').props.onClick(); tree=render();
assert.equal(byLabel(tree,'Cantidad').props.value,1);
byLabel(tree,'Color Azul').props.onClick(); tree=render();
assert.equal(byLabel(tree,'Color Azul').props['aria-pressed'],true);
assert.equal(byClass(tree,'mp-thumbs').length,0); // general image is not fabricated into color photos
assert.ok(byClass(tree,'mp-buy').every(button=>!button.props.disabled)); // the only real variant is selected automatically
assert.equal(byClass(tree,'mp-single-variant').length,1);
assert.equal(byClass(tree,'mp-general-image-notice').length,1);
console.log('PASS Movimiento product: quantity boundaries, invalid input, color selection and truthful gallery.');
