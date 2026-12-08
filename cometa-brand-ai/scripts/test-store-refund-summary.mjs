import assert from 'node:assert/strict';
import {summarizeRefunds,refundMessages,formatRefundCents} from '../packages/own-storefront/refund-summary.ts';

const total=10000,currency='MXN',entry=(amount,status,created=10)=>({amountCents:amount,currency,status,eventCreated:created,confirmedEventCreated:status==='succeeded'?created:null});
const unknown=summarizeRefunds(undefined,total,currency);
assert.equal(unknown.state,'unknown');
assert.match(refundMessages(unknown,true,total,String).join(' '),/No se pudo confirmar/);
assert.equal(refundMessages(undefined,true,total,String).some(x=>x.includes('confirmado:')),false);
assert.match(refundMessages(unknown,false,total,String).join(' '),/No se pudo consultar/);
const empty=summarizeRefunds({},total,currency);assert.equal(empty.state,'known');assert.match(refundMessages(empty,true,total,String).join(' '),/aún no confirmado/);
const partial=summarizeRefunds({re_Partial:entry(4000,'succeeded'),re_Pending:entry(2000,'pending'),re_Review:entry(1000,'reconcile'),re_Failed:entry(1000,'failed'),re_Canceled:entry(500,'canceled')},total,currency);
assert.deepEqual(partial,{state:'known',confirmedCents:4000,pendingCents:2000,actionCents:0,reviewCents:1000,failedCents:1000,canceledCents:500});
let text=refundMessages(partial,true,total,n=>String(n)).join(' ');for(const expected of ['Inventario reintegrado','Reembolso confirmado: 4000','Reembolso en proceso: 2000','pendiente de conciliación: 1000','fallidos: 1000','cancelados: 500','aún no confirmado como reembolsado: 6000'])assert.ok(text.includes(expected),expected);
const full=summarizeRefunds({re_Full:entry(total,'succeeded')},total,currency);text=refundMessages(full,true,total,String).join(' ');assert.match(text,/confirmado: 10000/);assert.doesNotMatch(text,/aún no confirmado/);
assert.match(refundMessages(summarizeRefunds({re_Action:entry(2000,'requires_action')},total,currency),false,total,String).join(' '),/requiere gestión/);
for(const [invalid,sum,curr] of [[null,total,currency],[[],total,currency],[{bad:entry(100,'pending')},total,currency],[{re_A:entry(0,'pending')},total,currency],[{re_A:{...entry(100,'pending'),currency:'USD'}},total,currency],[{re_A:entry(100,'not-a-status')},total,currency],[{re_A:{...entry(100,'succeeded'),confirmedEventCreated:null}},total,currency],[{re_A:entry(8000,'succeeded'),re_B:entry(3000,'pending')},total,currency],[{},Number.MAX_SAFE_INTEGER+1,currency],[{},total,'not-currency']])assert.equal(summarizeRefunds(invalid,sum,curr).state,'unknown');
assert.ok(!JSON.stringify(partial).includes('re_Partial'));assert.ok(!JSON.stringify(partial).includes('eventCreated'));
assert.match(formatRefundCents(Number.MAX_SAFE_INTEGER,'MXN'),/\.91/);assert.match(formatRefundCents(1,'MXN'),/\.01/);assert.equal(formatRefundCents(-1,'MXN'),'Importe no disponible');
console.log('PASS refund aggregate: partial, pending, confirmed, failed, ambiguous and unavailable; no Stripe identifiers returned.');
