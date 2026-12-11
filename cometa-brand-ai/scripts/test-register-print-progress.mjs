// Isolated component/state test. No browser, POS session, payment or printer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const file='src/app/brand/[brandSlug]/pos/register/page.tsx';
const source=fs.readFileSync(file,'utf8');
const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const functionText=name=>{
  const node=tree.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===name);
  assert.ok(node,`missing ${name}`);
  return node.getText(tree);
};
const input=[functionText('printEntryNeedsAttention'),functionText('printEntryCanArchive'),functionText('updateSalePrint'),functionText('setSalePrintArchived'),functionText('SalePrintHistory'),functionText('SaleSuccessModal'),'module.exports={updateSalePrint,setSalePrintArchived,SalePrintHistory,SaleSuccessModal};'].join('\n');
const compiled=ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const exports={},module={exports};
vm.runInNewContext(compiled,{
  module,exports,require,
  PosModal:({children})=>React.createElement('div',null,children),
  PosButton:({children,type})=>React.createElement('button',{type},children),
  SuccessMetric:()=>null,
  buildPosHref:(brand,page)=>`/brand/${brand}/pos/${page}`,
  formatMoney:value=>String(value),formatInteger:value=>String(value),
});
const {updateSalePrint,setSalePrintArchived,SalePrintHistory,SaleSuccessModal}=module.exports;
const A='sale-a',B='sale-b',one='brand/user/operator',other='brand/user/other-operator';
const item=(saleId,state,message)=>({saleId,state,message});
const key=(scope,sale)=>JSON.stringify([scope,sale]);
let states=updateSalePrint({},one,A,'Folio A',item(A,'queued','Preparando ticket'));
states=updateSalePrint(states,one,B,'Folio B',item(B,'queued','Preparando ticket'));
states=updateSalePrint(states,other,A,'Folio A',item(A,'not_sent','No se envió'));
states=updateSalePrint(states,one,A,'Folio A',item(A,'uncertain','Resultado incierto: comprueba la impresora'));
assert.equal(states[key(one,B)].progress.state,'queued','late A must not modify B');
assert.equal(states[key(one,A)].progress.state,'uncertain','starting B must retain A');
assert.equal(states[key(other,A)].progress.state,'not_sent','operator scope must stay separate');
assert.equal(updateSalePrint(states,one,A,'Folio A',item(B,'spooled','wrong sale')),states,'wrong-sale callback ignored');
let day={};
day=updateSalePrint(day,one,'pending','Pendiente',item('pending','sending','Enviando'));
day=updateSalePrint(day,one,'uncertain','Incierto',{...item('uncertain','uncertain','Comprobar impresora'),jobId:'job-fixture'});
day=updateSalePrint(day,other,'private','Otra persona',item('private','not_sent','No se envió'));
for(let i=0;i<150;i++)day=updateSalePrint(day,one,`done-${i}`,`Folio ${i}`,item(`done-${i}`,'spooled','Ticket enviado a la cola'));
assert.equal(Object.values(day).filter(e=>e.progress.state==='spooled').length,5,'successful history must be bounded across the session');
assert.equal(day[key(one,'pending')].progress.state,'sending','pending work is never trimmed');
assert.equal(day[key(one,'uncertain')].progress.state,'uncertain','unresolved warnings are never trimmed');
let modalDay=updateSalePrint({},one,'modal','Venta modal',item('modal','spooled','Ticket enviado'));
for(let i=0;i<20;i++)modalDay=updateSalePrint(modalDay,one,`later-${i}`,`Respuesta ${i}`,item(`later-${i}`,'spooled','Ticket enviado'),key(one,'modal'));
assert.equal(modalDay[key(one,'modal')].progress.state,'spooled','late updates cannot evict the open sale modal status');
assert.ok(Object.values(modalDay).length<=6,'retention stays bounded even while protecting the open modal');
const beforeArchive=day[key(one,'uncertain')].progress;
day=setSalePrintArchived(day,one,'uncertain',true);
assert.equal(day[key(one,'uncertain')].archived,true);assert.equal(day[key(one,'uncertain')].progress,beforeArchive,'archiving never changes status or job reference');
assert.equal(day[key(one,'uncertain')].progress.jobId,'job-fixture');
day=setSalePrintArchived(day,one,'uncertain',false);assert.equal(day[key(one,'uncertain')].archived,false);
assert.equal(setSalePrintArchived(day,other,'uncertain',true),day,'another operator cannot archive this scope');
assert.equal(setSalePrintArchived(day,one,'pending',true),day,'an active sending operation cannot be hidden');
day=setSalePrintArchived(day,one,'uncertain',true);
day=updateSalePrint(day,one,'uncertain','Incierto',{...item('uncertain','uncertain','Comprobar impresora'),jobId:'job-fixture'});
assert.equal(day[key(one,'uncertain')].archived,true,'repeated identical updates do not revive an acknowledged warning');
day=updateSalePrint(day,one,'uncertain','Incierto',{...item('uncertain','uncertain','Nuevo detalle seguro'),jobId:'job-fixture'});
assert.notEqual(day[key(one,'uncertain')].archived,true,'a changed warning becomes visible again');
for(let i=0;i<30;i++)day=updateSalePrint(day,one,`warn-${i}`,`Aviso ${i}`,item(`warn-${i}`,'not_sent','No se envió'));
const visible=Object.values(day).filter(entry=>entry.scope===one);
const history=renderToStaticMarkup(React.createElement(SalePrintHistory,{entries:visible,brandSlug:'fixture',onArchive(){}}));
assert.match(history,/max-h-40 overflow-y-auto/,'numerous warnings are constrained to a scrollable region');
assert.match(history,/Avisos y trabajos de impresión pendientes/);assert.match(history,/Comprobar impresora|Nuevo detalle seguro/);assert.match(history,/Archivar aviso/);
assert.match(history,/<details/,'successes remain folded in a bounded history');assert.doesNotMatch(history,/Otra persona/,'other operator scope is not rendered');
assert.match(source,/entries=\{Object\.values\(salePrints\)\.filter\(entry=>entry\.scope===printScope\)\}/);
const recoveredHistory=renderToStaticMarkup(React.createElement(SalePrintHistory,{entries:[],brandSlug:'fixture',holdReference:'protected-job',onArchive(){}}));
assert.match(recoveredHistory,/protected-job/,'a new operator or reload must see the protected job even without local sale history');
assert.match(recoveredHistory,/\/brand\/fixture\/pos\/settings\/terminal/,'the action opens Terminal in the same brand');
assert.match(source,/printHoldState\?\.brand===brand\.slug\?printHoldState\.reference:null/,'do not expose a reference retained from another brand');
const sale={id:A,sale_number:'Folio A',total:10,points_redeemed:0,points_earned:0,tier_multiplier:1,tier_promoted:false,tier_after:null,reward_source:null,loyalty_discount:0,visits_earned:0,loyalty_balance:null,visit_unlocks_created:[],payment_applied:10,payment_received:10,change_due:0,tax_total:0};
const render=progress=>renderToStaticMarkup(React.createElement(SaleSuccessModal,{sale,currency:'MXN',customerName:null,printProgress:progress,onPrint(){},onClose(){}}));
const uncertain=render(item(A,'uncertain','Resultado incierto: comprueba la impresora'));
assert.match(uncertain,/Venta completada|Ticket de esta venta/);
assert.match(uncertain,/Resultado incierto: comprueba la impresora/);
assert.match(uncertain,/Ver venta/);
const protectedModal=renderToStaticMarkup(React.createElement(SaleSuccessModal,{sale,brandSlug:'fixture',holdReference:'protected-job',currency:'MXN',customerName:null,printProgress:item(A,'not_sent','No se envió'),onPrint(){},onClose(){}}));
assert.match(protectedModal,/Trabajo con protección: protected-job/);assert.match(protectedModal,/Revisar protección en Terminal/);assert.match(protectedModal,/Revisar no envía una impresión/);
const sent=render(item(A,'spooled','Ticket enviado a la cola'));
assert.match(sent,/Ticket enviado a la cola/);
assert.match(sent,/salida física todavía no está confirmada/);
const withDrawerWarning=render({...item(A,'spooled','Ticket enviado a la cola'),drawerMessage:'Resultado incierto del cajón.'});
assert.match(withDrawerWarning,/Ticket enviado a la cola/,'drawer warning must not overwrite ticket status');
assert.match(withDrawerWarning,/Aviso de cajón/);
assert.match(withDrawerWarning,/Resultado incierto del cajón/);
const food=render(undefined);
assert.match(food,/Imprimir ticket/);
assert.doesNotMatch(food,/Ticket de esta venta/);
assert.match(source,/isFoodProfile\(profileCode\)\?"&print=1":""/,'Retail must open the saved sale without auto-reprint');
assert.match(source,/Promise\.resolve\(\)\.then\(\(\)=>printSaleOperation/,'printing cannot throw into sale confirmation');
assert.match(source,/const actor=\{userId:user\?\.id \?\? "",operatorId:currentOperator\?\.id \?\? ""\}/,'printing must receive the current authenticated scope or fail closed');
assert.match(source,/\},actor\)\)\.catch/,'captured actor must be passed to the print operation');
assert.match(source,/Impresión de ventas de esta sesión/,'previous sale status must remain visible after closing the modal');
assert.match(source,/entry\.scope===printScope/,'visible history must be limited to the active scope');
console.log('PASS sale-correlated print status, late updates, operator isolation, modal uncertainty, QZ acceptance wording, saved-sale link and FOOD parity. Synthetic component/state test; no physical printer.');
