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
  vm.runInNewContext(js, { module: mod, exports: mod.exports, URL, require: name => name === '@/lib/pos/product-web-contract' ? load(contractFile) : require(name) }, { filename: file });
  return mod.exports;
}
const { generalProductImageUrl, emptyWebContent } = load(contractFile);
const { ProductWebPreview } = load(previewFile);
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
const render = (document, product = catalog, media = {}) => renderToStaticMarkup(React.createElement(ProductWebPreview, { content: document, catalog: product, media, related: [] }));
const original = JSON.stringify(content);
const fallback = render(content);
assert.match(fallback, /Imagen general del modelo\. Fotografía del color seleccionado pendiente/);
assert.ok(fallback.includes(general));
assert.ok(fallback.includes('Color de prueba'));
assert.equal(JSON.stringify(content), original);
const colorPath = 'fixture/web/photo.jpg';
const colorDocument = { ...content, colors: [{ ...color, photos: [{ path: colorPath, alt: 'Foto verificada' }] }] };
const specific = render(colorDocument, catalog, { [colorPath]: '/verified.jpg' });
assert.ok(specific.includes('/verified.jpg'));
assert.ok(!specific.includes(general));
assert.ok(!specific.includes('Imagen general del modelo.'));
const empty = render(content, { ...catalog, generalImageUrl: null });
assert.ok(empty.includes('Sin fotos asignadas a este color'));
assert.ok(!empty.includes('Imagen general del modelo.'));
console.log('PASS ficha web POS: prioridad por color, imagen general con aviso, ausencia, documento intacto y origen/bucket/marca validados.');
