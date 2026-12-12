import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const contractFile = path.resolve('src/lib/pos/product-web-contract.ts');
const previewFile = path.resolve('src/app/brand/[brandSlug]/pos/products/product-web-preview.tsx');
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const mod = { exports: {} }; cache.set(file, mod);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(js, { module: mod, exports: mod.exports, URL, require: name => name === '@/lib/pos/product-web-contract' ? load(contractFile) : name.endsWith('/packages/own-storefront/product') ? {ProductDetail:()=>null} : name.endsWith('/apps/magenta-storefront/lib/atelier-reference.json') ? {default:require('../apps/magenta-storefront/lib/atelier-reference.json')} : require(name) }, { filename: file });
  return mod.exports;
}
const { generalProductImageUrl, emptyWebContent } = load(contractFile);
const { ProductWebPreview, productPreviewModel, ColorCircle } = load(previewFile);
const origin = 'https://preview.example.test';
const bucket = `${origin}/storage/v1/object/public/pos-products/`;
const id = '11111111-1111-4111-8111-111111111111';
const name = '22222222-2222-4222-8222-222222222222.jpg';
const general = `${bucket}fixture/${id}/${name}`;
const webGeneral = `${bucket}fixture/web/${id}/${name}`;
assert.equal(generalProductImageUrl(general, 'fixture', bucket), general);
assert.equal(generalProductImageUrl(webGeneral, 'fixture', bucket), webGeneral);
assert.equal(generalProductImageUrl(general.replace(/\.jpg$/, '.jpeg'), 'fixture', bucket), general.replace(/\.jpg$/, '.jpeg'));
for (const bad of [general.replace(origin, 'https://production.example.test'), general.replace('/fixture/', '/other/'), general.replace('/pos-products/', '/other-bucket/'), `${general}?token=secret`, `${general}#fragment`, `${bucket}fixture/${id}/../${name}`, `${bucket}fixture/${id}/not-an-image.svg`, 'https://attacker.test/pic.jpg']) {
  assert.equal(generalProductImageUrl(bad, 'fixture', bucket), null, bad);
}
const color = { id, name: 'Color de prueba', variantIds: [id], hex: '', swatchPath: '', photos: [] };
const content = { ...emptyWebContent(), colors: [color] };
const catalog = { id, name: 'Producto de prueba', brandName: 'Marca', currency: 'MXN', generalImageUrl: general, variants: [{ id, name: 'M', attributes: {}, price: 75, available: 5, active: true }] };
const original = JSON.stringify(content);
const eligible = {id:'44444444-4444-4444-8444-444444444444',name:'Complemento',image:null,price:120,currency:'MXN',soldOut:false};
const model=productPreviewModel(content,{...catalog,mediaBase:bucket,publicAvailability:{[id]:true},publicCurrency:'MXN'},[{id:eligible.id,name:eligible.name,card:eligible},{id:'55555555-5555-4555-8555-555555555555',name:'No publicado'}]);
assert.equal(model.generalImage, general.slice(bucket.length));
assert.equal(model.variants[0].available,true);
assert.equal(model.related.length,1);
assert.equal(model.related[0].id,eligible.id);
assert.equal(JSON.stringify(content), original);
assert.equal(productPreviewModel(content,{...catalog,publicAvailability:{}},[]).variants[0].available,null);
const frame=renderToStaticMarkup(React.createElement(ProductWebPreview,{content,catalog,media:{},related:[],movement:true}));
assert.match(frame,/iframe/);
const swatch=renderToStaticMarkup(React.createElement(ColorCircle,{color,media:{},selected:true,onClick:()=>{}}));
assert.ok(!swatch.includes('>?</span>'));
console.log('PASS ficha web POS: modelo compartido, disponibilidad desconocida, elegibilidad, documento intacto y origen/bucket/marca validados.');
