import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';

const product={id:'published-id',name:'Prenda publicada',image:null};
const calls=[];
const store={slug:'fixture',client:{rpc:async(name,args)=>{calls.push({name,args});if(name==='store_brand_context_m6')return {data:{brandId:'brand'},error:null};if(name==='store_public_settings_m7')return {data:null,error:null};if(name==='brand_storefront_catalog_m4')return {data:{products:[product]},error:null};throw Error(name);}}};
const deps={
  'react/jsx-runtime':jsx,
  './atelier-content':{atelierContent:()=>({testPreview:true})},
  '../../../packages/own-storefront/movement-home':{MovementHome:()=>null},
  './public-store':{publicStore:()=>store},
  '../../../src/lib/pos/storefront-general-images':{addGeneralImages:async()=>{throw Error('projection unavailable');}},
};
const module={exports:{}};
const source=fs.readFileSync('apps/magenta-storefront/lib/atelier-store.tsx','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
vm.runInNewContext(code,{module,exports:module.exports,require:name=>{if(name in deps)return deps[name];throw Error(name);},Promise,console});
const rendered=await module.exports.AtelierStore({appearance:{sections:[{enabled:true,kind:'featured',entries:[{productId:'published-id'}]}]},mediaBase:'https://example.test/'});
assert.ok(React.isValidElement(rendered));
assert.equal(rendered.props.catalogProducts.length,1);
assert.equal(rendered.props.catalogProducts[0].id,'published-id');
assert.equal(rendered.props.catalogProducts[0].generalImage,null);
assert.equal(calls.find(call=>call.name==='brand_storefront_catalog_m4').args.p_brand_slug,'fixture');
console.log('PASS portada: si falla la imagen opcional conserva las tarjetas públicas sin inventar medios.');
