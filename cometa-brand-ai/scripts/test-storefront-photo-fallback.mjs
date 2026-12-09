// Exercise the actual catalog card with synthetic image failures; no browser or network.
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
let cursor=0, tree; const slots=[];
const react={useRef:()=>({current:null}),useState:init=>{const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;}];}};
const imageModule={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('packages/own-storefront/product-images.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:imageModule,exports:imageModule.exports});
const deps={'react':react,'./product-contract':{productHref:()=>'/fixture'},'./contract':{mediaUrl:(_base,path)=>path},'./catalog-contract':{},'./product-images':imageModule.exports,'./movement-arrow':{MovementArrow:()=>null}};
const module={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('packages/own-storefront/catalog.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{module,exports:module.exports,require:n=>deps[n]??require(n)});
const props={product:{id:'p',name:'Fixture',min:10,max:10,currency:'MXN',available:true,colors:[{id:'a',name:'Rosa',hex:'#ff0000',swatch:'',min:10,max:10,available:true,photos:[{path:'a-1',alt:''},{path:'a-2',alt:''}]},{id:'b',name:'Azul',hex:'#0000ff',swatch:'',min:10,max:10,available:true,photos:[]}]},config:{ratio:'portrait',secondImage:false,swatches:true},mediaBase:''};
const render=()=>{cursor=0;tree=module.exports.CatalogCard(props);};
const nodes=()=>{const all=[];const walk=n=>{if(Array.isArray(n))return n.forEach(walk);if(n&&typeof n==='object'){all.push(n);walk(n.props?.children);}};walk(tree);return all;};
render();assert.equal(nodes().find(n=>n.type==='img').props.src,'a-1');nodes().find(n=>n.type==='img').props.onError();render();assert.equal(nodes().find(n=>n.type==='img').props.src,'a-2');nodes().find(n=>n.type==='img').props.onError();render();assert.ok(nodes().some(n=>n.props?.className==='mc-placeholder'));nodes().find(n=>n.type==='button'&&n.props['aria-label']==='Azul').props.onClick();render();assert.ok(nodes().some(n=>n.props?.className==='mc-placeholder'));assert.ok(!nodes().some(n=>n.type==='img'));console.log('PASS photo fallback: next photo from same color, then clear placeholder; never borrow another color. Synthetic rendering.');
