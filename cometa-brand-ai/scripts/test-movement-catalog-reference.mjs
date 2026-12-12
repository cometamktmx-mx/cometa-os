import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import postcss from 'postcss';

const nativeRequire = createRequire(import.meta.url), cache = new Map();
function load(file) {
  file=path.resolve(file);
  if(cache.has(file)) return cache.get(file).exports;
  const current={exports:{}};cache.set(file,current);
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(js,{module:current,exports:current.exports,require:name=>{
    if(!name.startsWith('.'))return nativeRequire(name);
    const base=path.resolve(path.dirname(file),name);
    for(const suffix of ['.ts','.tsx'])if(fs.existsSync(base+suffix))return load(base+suffix);
    throw Error(name);
  },URLSearchParams,Intl,console});
  return current.exports;
}
const {Catalog}=load('packages/own-storefront/catalog.tsx');
const {catalogQuery,defaultCatalog}=load('packages/own-storefront/catalog-contract.ts');
const slug='fixture', base='https://fixture.test/storage/v1/object/public/pos-products/';
const banner=`${slug}/web/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg`;
const mobile=`${slug}/web/11111111-1111-4111-8111-111111111111/33333333-3333-4333-8333-333333333333.jpg`;
const data={products:[],total:0,page:1,perPage:24,categories:[{value:'11111111-1111-4111-8111-111111111111',label:'Shorts',count:1}],colors:[],sizes:[]};
const query=catalogQuery(new URLSearchParams('q=leggins&available=1&sort=name'));
const render=(config,mediaLayout)=>renderToStaticMarkup(React.createElement(Catalog,{data,query,config,mediaBase:base,mediaLayout}));
const withPhoto=render({...defaultCatalog(),title:'Movimiento real',description:'Contenido de marca',banner},{[banner]:{x:24,y:41,mobileX:62,mobileY:33,mobileImage:mobile}});
assert.match(withPhoto,/mc-banner-with-image/);
assert.match(withPhoto,/mc-banner-copy/);
assert.ok(withPhoto.includes('Movimiento real')&&withPhoto.includes('Contenido de marca'));
assert.ok(withPhoto.includes(base+banner)&&withPhoto.includes(base+mobile));
assert.ok(withPhoto.includes('object-position:24% 41%')&&withPhoto.includes('object-position:62% 33%'));
assert.match(withPhoto,/class="mag-photo-desktop"/);assert.match(withPhoto,/class="mag-photo-mobile"/);
assert.match(withPhoto,/name="q"/);assert.match(withPhoto,/value="leggins"/);
assert.ok(withPhoto.includes('Filtrar y ordenar')&&withPhoto.includes('Solo disponibles')&&withPhoto.includes('Ordenar'));
assert.ok(withPhoto.includes('Shorts')&&withPhoto.includes('No hay productos con estos filtros.'));
const withoutPhoto=render({...defaultCatalog(),title:'Sin banner',banner:''},{});
assert.ok(!withoutPhoto.includes('mc-banner-with-image'));
assert.ok(withoutPhoto.includes('Sin banner')&&!withoutPhoto.includes(base));

// The dedicated stylesheet is shared by the live host and the isolated
// appearance iframe, and only adds an overlay when an image is configured.
const stylesheet='apps/magenta-storefront/app/atelier/movement-catalog.css';
const layout=fs.readFileSync('apps/magenta-storefront/app/layout.tsx','utf8');
const editor=fs.readFileSync('next.config.ts','utf8');
assert.ok(layout.includes('./atelier/movement-catalog.css'));
assert.ok(editor.includes(stylesheet));
const css=postcss.parse(fs.readFileSync(stylesheet,'utf8'));
const overlay=[];css.walkRules(rule=>{if(rule.selectors.some(s=>s.includes('mc-banner-with-image::after')))overlay.push(rule);});
assert.equal(overlay.length,1);
assert.ok(overlay[0].selectors.every(s=>s.startsWith('.atelier-store .mc-catalog ')));
assert.ok(css.nodes.some(node=>node.type==='atrule'&&node.name==='media'&&node.params.includes('650px')));
console.log('PASS catálogo Movimiento: banner con original y encuadres, búsqueda/filtros, estado sin imagen y CSS compartido con editor.');
