import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url),cache=new Map();
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;const require=name=>{if(name==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};if(!name.startsWith('.'))return nativeRequire(name);const base=path.resolve(path.dirname(file),name);for(const ext of ['.ts','.tsx'])if(fs.existsSync(base+ext))return load(base+ext);throw Error(name);};vm.runInNewContext(js,{module:m,exports:m.exports,require,URL,URLSearchParams,Intl,console});return m.exports;}
const {ProductDetail}=load('packages/own-storefront/product.tsx');
const product={id:'main',brandId:'brand',name:'Principal',currency:'MXN',generalImage:'brand/main.jpg',content:{colors:[{id:'c',name:'Azul',hex:'',swatchPath:'',photos:[],variantIds:['v']}],benefits:[],details:[],guide:{content:'',imagePath:'',rows:[],columns:[]},wholesale:{enabled:false,content:'',title:''},relatedIds:['two','one','main']},variants:[{id:'v',name:'Única',price:75,available:true,options:{talla:'Única'}}],related:[{id:'one',name:'Uno',image:'brand/main.jpg',generalImage:null,price:90,currency:'MXN',soldOut:false},{id:'two',name:'Dos',image:null,generalImage:'brand/related.jpg',price:125,currency:'MXN',soldOut:false},{id:'main',name:'No duplicar',image:null,price:null,currency:null,soldOut:false}]};
const html=renderToStaticMarkup(React.createElement(ProductDetail,{product,mediaBase:'https://test.invalid/',preview:true,resolveMedia:path=>'/storage/'+path}));
const emptyColor=renderToStaticMarkup(React.createElement(ProductDetail,{product:{...product,variants:[]},mediaBase:'https://test.invalid/',preview:true}));
assert.match(emptyColor,/No hay variantes disponibles para este color\./);
assert.doesNotMatch(emptyColor,/Selecciona una talla o variante para continuar\./);
const begin=html.indexOf('<section class="mp-related"');
const related=html.slice(begin,html.indexOf('</section>',begin));
assert.ok(related.indexOf('Dos')<related.indexOf('Uno'));assert.ok(related.includes('/storage/brand/related.jpg'));assert.ok(related.includes('Fotografía no disponible'));assert.ok(!related.includes('/storage/brand/main.jpg'));assert.ok(!related.includes('No duplicar'));assert.ok(related.includes('Ver producto'));assert.ok(related.includes('/productos/two'));assert.ok(related.includes('125'));
// Exercise the same public projection the page passes to ProductDetail. M5's
// card and content ordering differs from the separately projected order.
const {addProductGeneralImages}=load('src/lib/pos/storefront-general-images.ts');
const main='11111111-1111-4111-8111-111111111111', one='22222222-2222-4222-8222-222222222222', two='33333333-3333-4333-8333-333333333333';
const m5={...product,id:main,content:{...product.content,relatedIds:[one,two]},related:[{...product.related[0],id:one},{...product.related[1],id:two}]};
const projected=await addProductGeneralImages(m5,'brand',async()=>({data:[],error:null}),async id=>({data:{product:{id,content:{colors:[]}}},error:null}),async()=>({data:[two,one],error:null}));
const rendered=renderToStaticMarkup(React.createElement(ProductDetail,{product:projected,mediaBase:'https://test.invalid/',preview:true,resolveMedia:path=>'/storage/'+path}));
const renderedRelated=rendered.slice(rendered.indexOf('<section class="mp-related"'),rendered.indexOf('</section>',rendered.indexOf('<section class="mp-related"')));
assert.ok(renderedRelated.indexOf('Dos')>=0 && renderedRelated.indexOf('Dos')<renderedRelated.indexOf('Uno'));
assert.deepEqual(m5.content.relatedIds,[one,two]);
console.log('PASS relacionados: orden editorial, imagen general propia, ausencia, precio y destino, sin imagen ni producto principal.');
