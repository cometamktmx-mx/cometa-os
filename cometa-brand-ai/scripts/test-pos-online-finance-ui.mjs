import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import jsx from 'react/jsx-runtime';
const source=fs.readFileSync('src/app/brand/[brandSlug]/components/pos-online-finance.tsx','utf8');
const script=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
async function render(body){
 const state=[];let i=0,effect=false;const react={useState(initial){const index=i++;if(!(index in state))state[index]=initial;return[state[index],v=>{state[index]=typeof v==='function'?v(state[index]):v;}];},useEffect(fn){if(!effect){effect=true;fn();}}};
 const module={exports:{}};vm.runInNewContext(script,{module,exports:module.exports,require:p=>p==='react'?react:p==='react/jsx-runtime'?jsx:null,fetch:async()=>({ok:true,json:async()=>body}),AbortController,Date,Number,BigInt,Intl});
 const component=module.exports.default;function show(){i=0;return renderToStaticMarkup(component({base:'/api',params:'from=x',zone:'UTC',onTimezone:()=>{}}));}
 show();await new Promise(resolve=>setImmediate(resolve));return show();
}
const order={orderId:'order-one',currency:'MXN',paidAt:'2026-12-01T01:00:00Z',paymentState:'PAID',regularSubtotalCents:51000,discountCents:1000,subtotalCents:50000,shippingCents:9000,totalCents:59000,confirmedRefundCents:3000,pendingRefundCents:500,reviewRefundCents:200,failedRefundCents:100,refundRequired:true,refundDueCents:56000};
let html=await render({ok:true,enabled:true,data:{channel:'ONLINE',timezone:'America/Mexico_City',asOf:'2026-12-01T02:00:00Z',orders:[order],confirmedRefunds:[{orderId:'order-one',refundId:'refund-one',currency:'MXN',amountCents:3000,confirmedEventAt:'2026-12-01T01:30:00Z'}]}});
for(const s of ['Ventas online','Precio regular','Descuento','Envío','MXN 590.00','MXN 30.00','MXN 5.00','MXN 2.00','MXN 1.00','refund-one','no se descuentan dos veces','separados del efectivo','Pendiente o requiere gestión'])assert.ok(html.includes(s),s);
assert.ok(html.includes('Reembolso requerido no confirmado'));
html=await render({ok:true,enabled:true,data:{channel:'ONLINE',timezone:'America/Mexico_City',asOf:'2026-12-01T02:00:00Z',orders:[{...order,confirmedRefundCents:59000,pendingRefundCents:0,reviewRefundCents:0,failedRefundCents:0,refundDueCents:0}],confirmedRefunds:[]}});assert.ok(!html.includes('Reembolso requerido no confirmado'));assert.ok(html.includes('MXN 590.00'));
html=await render({ok:true,enabled:true,data:{channel:'ONLINE',timezone:'America/Mexico_City',asOf:'2026-12-01T02:00:00Z',orders:[{...order,paymentState:'REVIEW',paidAt:null,regularSubtotalCents:null,discountCents:null}],confirmedRefunds:[]}});assert.ok(html.includes('En revisión'));assert.ok(html.includes('Sin confirmar'));assert.ok(html.includes('Sin desglose'));
html=await render({ok:true,enabled:true,unsupportedFilters:true});assert.ok(html.includes('no aplican a pagos online'));
html=await render({ok:true,enabled:true,data:{channel:'ONLINE',timezone:'America/Mexico_City',asOf:'2026-12-01T02:00:00Z',orders:[{...order,totalCents:-1}],confirmedRefunds:[]}});assert.ok(html.includes('Respuesta online inválida'));assert.ok(!html.includes('order-one'));
html=await render({ok:true,enabled:false});assert.equal(html,'');
// Physical report failure must not unmount the independently loaded online panel.
const parentSource=fs.readFileSync('src/app/brand/[brandSlug]/components/pos-retail-reports.tsx','utf8');
const parentCode=ts.transpileModule(parentSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
let stateIndex=0;const parentReact={useState(initial){const ix=stateIndex++;return [ix===3?false:ix===4?'Error del reporte físico':typeof initial==='function'?initial():initial,()=>{}]},useMemo:fn=>fn(),useCallback:fn=>fn,useEffect:()=>{},useRef:initial=>({current:initial})};
const parentDeps={'react':parentReact,'react/jsx-runtime':jsx,'./pos-shell':{usePosContext:()=>({brand:{slug:'magenta-preview'}})},'./pos-online-finance':{__esModule:true,default:()=>React.createElement('p',null,'Panel online independiente')},'@/lib/pos/retail-report':{periodDates:()=>({from:'2026-03-08',to:'2026-03-08'})}};
const parentModule={exports:{}};vm.runInNewContext(parentCode,{module:parentModule,exports:parentModule.exports,require:p=>parentDeps[p],URLSearchParams,Date,Intl});
html=renderToStaticMarkup(parentModule.exports.default());assert.ok(html.includes('Error del reporte físico'));assert.ok(html.includes('Panel online independiente'));
console.log('POS online finance UI: confirmed, pending, review, filters, malformed, disabled and independent physical failure passed');
