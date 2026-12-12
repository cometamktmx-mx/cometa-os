import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),jsx=require('react/jsx-runtime'),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const source=fs.readFileSync('packages/own-storefront/shipping-options.tsx','utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function load(react){const compiled={exports:{}};vm.runInNewContext(js,{module:compiled,exports:compiled.exports,Error,Intl,BigInt,Set,require:name=>{if(name==='react')return react;if(name==='react/jsx-runtime')return jsx;throw Error('Unexpected dependency '+name);}});return compiled.exports.ShippingOptions;}
const ShippingOptions=load(React);
const options=[{id:'rate-a',carrierName:'Paquetería de prueba',serviceName:'Servicio de prueba',currency:'MXN',amountCents:123456,providerCostCents:123456,merchantSubsidyCents:0,promotionVersion:null,originVerificationRequired:false,deliveryDays:2},{id:'rate-b',carrierName:'Otra de prueba',serviceName:'Otro servicio',currency:'MXN',amountCents:0,providerCostCents:1000,merchantSubsidyCents:1000,promotionVersion:'fixture-promotion',originVerificationRequired:false,deliveryDays:1}];
const view=(props={})=>renderToStaticMarkup(React.createElement(ShippingOptions,{status:'ready',options,selectedId:null,onSelect:()=>{},...props}));
let html=view();assert.match(html,/Opciones de envío/);assert.match(html,/type="radio"/);assert.match(html,/Paquetería de prueba/);assert.match(html,/1,234\.56/);assert.match(html,/Plazo estimado/);assert.match(html,/0\.00/);assert.doesNotMatch(html,/checked=""/);
html=view({selectedId:'rate-b'});assert.match(html,/checked=""/);
for(const currency of ['USD','EUR'])assert.match(view({options:[{...options[0],currency}]}),/type="radio"/);
assert.match(view({status:'idle'}),/Consulta el envío/);assert.match(view({status:'loading'}),/role="status"/);assert.match(view({status:'error'}),/role="alert"/);assert.match(view({options:[]}),/No hay opciones de envío disponibles/);
for(const invalid of [
 [{...options[0],currency:undefined}], [{...options[0],amountCents:undefined}], [{...options[0],amountCents:-1}],
 [{...options[0],currency:'JPY'}], [{...options[0],currency:'ZZZ'}],
 [{...options[0],amountCents:NaN}], [{...options[0],amountCents:1.5}], [{...options[0],deliveryDays:undefined}],
 [{...options[0],carrierName:''}], [{...options[0],carrierName:'bad\u202ename'}], [{...options[0],id:' '}], [options[0],options[0]],
 [{...options[0],providerCostCents:undefined}], [{...options[0],providerCostCents:0}], [{...options[0],merchantSubsidyCents:undefined}],
 [{...options[0],merchantSubsidyCents:1}], [{...options[0],merchantSubsidyCents:Number.MAX_SAFE_INTEGER+1}],
 [{...options[1],promotionVersion:null}], [{...options[1],promotionVersion:undefined}], [{...options[1],promotionVersion:''}],
 [{...options[0],originVerificationRequired:true}], [{...options[0],originVerificationRequired:null}], [{...options[0],originVerificationRequired:undefined}],
]){html=view({options:invalid});assert.match(html,/role="alert"/);assert.doesNotMatch(html,/type="radio"/);}
// Large safe integer still displays its exact fraction, avoiding float rounding.
html=view({options:[{...options[0],amountCents:Number.MAX_SAFE_INTEGER,providerCostCents:Number.MAX_SAFE_INTEGER}]});assert.match(html,/90,071,992,547,409\.91/);
// Radio inputs are native keyboard controls nested inside large clickable labels.
// Invoking the same handler synthetically verifies the ID passed to the caller.
let selected=null;const FakeShippingOptions=load({useId:()=> 'fixture-group'});
const tree=FakeShippingOptions({status:'ready',options,selectedId:'rate-b',onSelect:id=>{selected=id;}});
const labels=tree.props.children.flat().filter(child=>child?.type==='label');assert.equal(labels.length,2);
const radios=labels.map(label=>label.props.children[0]);assert.ok(radios.every(radio=>radio.type==='input'&&radio.props.type==='radio'&&radio.props.name==='fixture-group'));
assert.equal(labels[0].props.style.minHeight,48);assert.equal(radios[0].props.checked,false);assert.equal(radios[1].props.checked,true);
radios[0].props.onChange();assert.equal(selected,'rate-a');
console.log('PASS disconnected shipping options: real server rendering, explicit rates, statuses, invalid values rejected, native radios and synthetic ID selection. No browser, network or provider.');
