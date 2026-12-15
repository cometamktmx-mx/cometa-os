// Render the actual React components with synthetic catalog data. No browser or backend is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const nodeRequire=createRequire(import.meta.url), cache=new Map();
function load(file) {
  file=path.resolve(file);
  if(cache.has(file))return cache.get(file).exports;
  const module={exports:{}};cache.set(file,module);
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const localRequire=name=>{
    if(name==='next/link')return {__esModule:true,default:({href,children,...rest})=>React.createElement('a',{href,...rest},children)};
    if(!name.startsWith('.'))return nodeRequire(name);
    const base=path.resolve(path.dirname(file),name), filename=[base+'.ts',base+'.tsx',base].find(p=>fs.existsSync(p));
    if(!filename)throw Error('Module not found: '+name);
    return load(filename);
  };
  vm.runInThisContext('(function(require,module,exports){'+source+'\n})',{filename:file})(localRequire,module,module.exports);
  return module.exports;
}
const {CatalogCard}=load('packages/own-storefront/catalog.tsx');
const {defaultCatalog}=load('packages/own-storefront/catalog-contract.ts');
const {ProductDetail}=load('packages/own-storefront/product.tsx');
const {defaultProduct}=load('packages/own-storefront/product-contract.ts');
const productId='33333333-3333-4333-8333-333333333333',variantId='44444444-4444-4444-8444-444444444444';
const color={id:'rosa',name:'Rosa',hex:'#bb397d',swatch:'',photos:[],min:100,max:100,available:null};
const catalog={id:productId,name:'Fixture',min:100,max:100,currency:'MXN',available:null,colors:[color]};
const renderCard=p=>renderToStaticMarkup(React.createElement(CatalogCard,{product:p,config:defaultCatalog(),mediaBase:'https://example.test/'}));
let html=renderCard(catalog);
assert.match(html,/Disponibilidad por confirmar/);assert.doesNotMatch(html,/Agotado/);
html=renderCard({...catalog,colors:[]});assert.match(html,/Disponibilidad por confirmar/);
html=renderCard({...catalog,available:false,colors:[{...color,available:false}]});assert.match(html,/Agotado/);assert.doesNotMatch(html,/Disponibilidad por confirmar/);
html=renderCard({...catalog,available:true,colors:[{...color,available:true}]});assert.doesNotMatch(html,/Agotado|Disponibilidad por confirmar/);
const product={id:productId,brandId:'fixture',name:'Fixture',currency:'MXN',variants:[{id:variantId,name:'Rosa M',price:100,available:null,options:{color:'Rosa',size:'M'}}],content:{colors:[{id:'rosa',name:'Rosa',variantIds:[variantId],hex:'#bb397d',swatchPath:'',photos:[]}],benefits:[],details:[],guide:{content:'',columns:[],rows:[],imagePath:''},relatedIds:[],wholesale:{enabled:false,title:'',content:''}},related:[]};
const renderProduct=p=>renderToStaticMarkup(React.createElement(ProductDetail,{product:p,config:defaultProduct(),mediaBase:'https://example.test/',initialVariant:variantId,preview:true}));
html=renderProduct(product);assert.match(html,/Disponibilidad por confirmar/);assert.match(html,/class="mp-buy" disabled=""/);assert.doesNotMatch(html,/Esta variante está agotada/);
html=renderProduct({...product,variants:[{...product.variants[0],available:false}]});assert.match(html,/Esta variante está agotada/);assert.match(html,/class="mp-buy" disabled=""/);
html=renderProduct({...product,variants:[{...product.variants[0],available:true}]});assert.match(html,/Disponible al consultar/);assert.doesNotMatch(html,/class="mp-buy" disabled=""/);
console.log('PASS availability component contracts: unknown, sold out, available and purchase disabled when unknown; synthetic React SSR only.');
