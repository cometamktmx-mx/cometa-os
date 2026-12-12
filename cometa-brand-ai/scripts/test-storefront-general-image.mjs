import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import path from 'node:path';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const source = fs.readFileSync('packages/own-storefront/product-images.ts', 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
const module = {exports:{}};
vm.runInNewContext(compiled, {module, exports:module.exports});
const {productImages, generalImageNotice} = module.exports;
const color = [{path:'brand/web/product/color.jpg', alt:'Color'}];
const general = 'brand/web/product/general.jpg';
assert.equal(productImages(color, general, []).kind, 'color');
assert.equal(productImages(color, general, []).photos[0].path, color[0].path);
assert.equal(productImages([], general, []).kind, 'general');
assert.equal(productImages(color, general, [color[0].path]).photos[0].path, general);
assert.equal(productImages([], general, [general]).kind, 'missing');
assert.equal(productImages([], null, []).kind, 'missing');
assert.equal(color.length, 1);
assert.equal(generalImageNotice, 'Imagen general del modelo. Fotografía del color seleccionado pendiente');

// Render the actual storefront components, including the components used by
// the appearance editor, with each color selected independently.
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function load(file) {
  file = path.resolve(file);
  if (modules.has(file)) return modules.get(file).exports;
  const current = {exports:{}}; modules.set(file, current);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  const localRequire = name => {
    if (name === 'next/link') return {__esModule:true, default:({children,...props}) => React.createElement('a',props,children)};
    if (!name.startsWith('.')) return nativeRequire(name);
    const base = path.resolve(path.dirname(file),name);
    for (const suffix of ['.ts','.tsx']) if (fs.existsSync(base+suffix)) return load(base+suffix);
    throw Error(`Missing module: ${name}`);
  };
  vm.runInNewContext(js,{module:current,exports:current.exports,require:localRequire,URLSearchParams,Intl,console});
  return current.exports;
}
const {CatalogCard} = load('packages/own-storefront/catalog.tsx');
const {ProductDetail} = load('packages/own-storefront/product.tsx');
const {defaultCatalog} = load('packages/own-storefront/catalog-contract.ts');
const colors = [
  {id:'rose',name:'Rosa',hex:'',swatch:'',swatchPath:'',variantIds:['v1'],photos:[{path:'brand/web/rose.jpg',alt:'Foto rosa'}],min:75,max:75,available:true},
  {id:'blue',name:'Azul',hex:'',swatch:'',swatchPath:'',variantIds:['v2'],photos:[],min:75,max:75,available:true},
];
const base = {id:'product',name:'Prenda',currency:'MXN',generalImage:general,colors,min:75,max:75,available:true};
const renderCard = (c, image=general) => renderToStaticMarkup(React.createElement(CatalogCard,{product:{...base,generalImage:image},config:defaultCatalog(),mediaBase:'https://example.test/',initialColor:c}));
const rosaCard = renderCard('Rosa'), azulCard = renderCard('Azul'), emptyCard = renderCard('Azul',null);
assert.match(rosaCard,/brand\/web\/rose.jpg/); assert.ok(!rosaCard.includes(generalImageNotice));
assert.ok(azulCard.includes(general)); assert.ok(azulCard.includes(generalImageNotice)); assert.match(azulCard,/aria-label="Azul" aria-pressed="true"/);
assert.match(azulCard,/class="mc-general-photo"/);
assert.match(azulCard,/class="mc-view-product" href="\/productos\/product\?color=blue"/);
assert.doesNotMatch(rosaCard,/class="mc-general-photo"/);
const movementCatalogCss=fs.readFileSync('apps/magenta-storefront/app/atelier/movement-catalog.css','utf8');
assert.match(movementCatalogCss,/\.mc-photo\s*>\s*\.mc-general-photo\s*\{\s*object-fit:\s*contain/);
assert.ok(emptyCard.includes('Fotografía no disponible')); assert.ok(!emptyCard.includes(generalImageNotice));
const product = {id:'product',brandId:'brand',name:'Prenda',currency:'MXN',generalImage:general,content:{colors,benefits:[],details:[],guide:{content:'',imagePath:'',rows:[],columns:[]},wholesale:{enabled:false,content:'',title:''}},variants:[{id:'v1',name:'S',price:75,available:true,options:{}},{id:'v2',name:'M',price:75,available:true,options:{}}],related:[]};
const renderProduct = (initialColor, image=general) => renderToStaticMarkup(React.createElement(ProductDetail,{product:{...product,generalImage:image},mediaBase:'https://example.test/',initialColor,preview:true}));
const rosaDetail=renderProduct('rose'), azulDetail=renderProduct('blue'), emptyDetail=renderProduct('blue',null);
assert.match(rosaDetail,/brand\/web\/rose.jpg/); assert.ok(!rosaDetail.includes(generalImageNotice));
assert.ok(azulDetail.includes(general)); assert.ok(azulDetail.includes(generalImageNotice)); assert.match(azulDetail,/aria-label="Color Azul" aria-pressed="true"/);
assert.ok(emptyDetail.includes('Fotografía no disponible para este color')); assert.ok(!emptyDetail.includes(generalImageNotice));
assert.match(azulDetail, /class="mp-stage mp-stage-has-photo mp-stage-general/);
assert.doesNotMatch(rosaDetail, /mp-stage-general/);
assert.doesNotMatch(emptyDetail, /mp-stage-general/);
console.log('PASS: catálogo y ficha renderizan fotos del color, imagen general con aviso y ausencia; selección preservada.');
