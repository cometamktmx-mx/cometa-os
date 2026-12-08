// Disconnected component and pure model. No DB, Stripe, network or real data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url),jsx=require('react/jsx-runtime'),{renderToStaticMarkup}=require('react-dom/server');
const source=fs.readFileSync('packages/own-storefront/factory-price-preview.tsx','utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const mod={exports:{}};
vm.runInNewContext(js,{module:mod,exports:mod.exports,Intl,Map,Set,Number,Array,Date:{now:()=>1000},require:name=>{
  if(name==='react/jsx-runtime')return jsx;
  if(name==='./product-contract')return {uuidPattern:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i};
  throw Error('Unexpected dependency: '+name);
}});
const {factoryPricePreview,FactoryPricePreview}=mod.exports;
const brand='10000000-0000-4000-8000-000000000001',otherBrand='10000000-0000-4000-8000-000000000002';
const product='20000000-0000-4000-8000-000000000001',otherProduct='20000000-0000-4000-8000-000000000002';
const first='30000000-0000-4000-8000-000000000001',second='30000000-0000-4000-8000-000000000002',other='30000000-0000-4000-8000-000000000003';
const projection={version:1,brandId:brand,productId:product,scope:'product',combineVariants:true,minQuantity:50,currency:'MXN',pricesIncludeTax:true,expiresAt:2000,
  variants:[{variantId:first,retailUnitCents:7500,factoryUnitCents:6500},{variantId:second,retailUnitCents:7300,factoryUnitCents:6300}]};
const line=(id,quantity,p=product)=>({productId:p,variantId:id,quantity});
const currentVariants=projection.variants.map(({variantId,retailUnitCents})=>({variantId,retailUnitCents}));
const props=(lines=[],overrides={})=>({brandId:brand,productId:product,selectedVariantId:first,currentCurrency:'MXN',currentVariants,projection,lines,nowMs:1000,...overrides});
const render=value=>renderToStaticMarkup(jsx.jsx(FactoryPricePreview,value));

let value=factoryPricePreview(props([line(first,24),line(second,25),line(other,99,otherProduct)]));
assert.equal(value.quantity,49);assert.equal(value.qualifies,false);assert.equal(value.factoryUnitCents,6500);
assert.match(render(props([line(first,24),line(second,25)])),/49 de 50 piezas/);
value=factoryPricePreview(props([line(first,25),line(second,25)]));assert.equal(value.quantity,50);assert.equal(value.qualifies,true);
assert.match(render(props([line(first,25),line(second,25)])),/Precio de fábrica para esta selección/);
value=factoryPricePreview(props([line(first,26),line(second,25)]));assert.equal(value.quantity,51);assert.equal(value.qualifies,true);
value=factoryPricePreview(props([line(first,25),line(other,25,otherProduct)]));assert.equal(value.quantity,25);assert.equal(value.qualifies,false);
value=factoryPricePreview(props([line(first,25),line(second,25)],{selectedVariantId:second}));assert.equal(value.factoryUnitCents,6300);
assert.match(render(props([line(first,25),line(second,25)],{selectedVariantId:second})),/63[.,]00/);

const differentRule={...projection,minQuantity:3,currency:'USD',variants:[{variantId:first,retailUnitCents:2500,factoryUnitCents:1900}]};
value=factoryPricePreview(props([line(first,3)],{projection:differentRule,currentCurrency:'USD',currentVariants:[{variantId:first,retailUnitCents:2500}]}));assert.equal(value.qualifies,true);assert.equal(value.factoryUnitCents,1900);assert.equal(value.currency,'USD');
const largeRule={...projection,variants:[{variantId:first,retailUnitCents:Number.MAX_SAFE_INTEGER,factoryUnitCents:9007199254740987}]};
assert.match(render(props([line(first,50)],{projection:largeRule,currentVariants:[{variantId:first,retailUnitCents:Number.MAX_SAFE_INTEGER}]})),/90,071,992,547,409\.87/); // Number division would render .88.
const invalid=[
 props([],{projection:null}),props([],{brandId:otherBrand}),props([],{productId:otherProduct}),props([],{selectedVariantId:other}),
 props([],{projection:{...projection,expiresAt:1000}}),props([],{projection:{...projection,expiresAt:999},nowMs:0}),props([],{nowMs:-1}),props([],{projection:{...projection,scope:'all'}}),
 props([],{projection:{...projection,combineVariants:false}}),props([],{projection:{...projection,minQuantity:0}}),
 props([],{projection:{...projection,currency:'MX'}}),props([],{projection:{...projection,currency:'ZZZ'}}),props([],{projection:{...projection,pricesIncludeTax:false}}),props([],{projection:{...projection,variants:[{variantId:first,retailUnitCents:7500,factoryUnitCents:0}]}}),
 props([],{projection:{...projection,variants:[{variantId:first,retailUnitCents:7500,factoryUnitCents:8000}]}}),
 props([],{projection:{...projection,variants:[projection.variants[0],projection.variants[0]]}}),
 props([],{currentCurrency:'USD'}),props([],{currentVariants:[{variantId:first,retailUnitCents:7600},{variantId:second,retailUnitCents:7300}]}),
 props([],{projection:{...projection,variants:[projection.variants[0],{variantId:other,retailUnitCents:7500,factoryUnitCents:6500}]}}),
 props([],{currentVariants:[currentVariants[0],currentVariants[0]]}),
 props([line(first,25),line(first,25)]),props([line(other,50)]),props([line(first,1.5)]),props([line(first,100)]),
];
for(const item of invalid){assert.equal(factoryPricePreview(item),null);assert.equal(render(item),'');}
assert.equal(factoryPricePreview(props([])).quantity,0);
console.log('PASS disconnected factory price: 49/50/51, combined variants, separate products, data-driven price, stale and invalid projection fail closed. No checkout or network.');
