// Stripe SDK signature + real handler and SQL migration with synthetic data.
// No provider/network calls; PostgreSQL runs in a disposable networkless image.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Stripe from 'stripe';

const name='store-refund-synthetic-'+randomUUID();
const image='public.ecr.aws/supabase/postgres:17.6.1.155';
const run=(args,input='')=>new Promise((resolve,reject)=>{
 const p=spawn('docker',args,{stdio:['pipe','pipe','pipe']});let out='',err='';
 p.stdout.on('data',v=>out+=v);p.stderr.on('data',v=>err+=v);
 p.on('error',reject);p.on('close',code=>code===0?resolve(out.trim()):reject(Error(err)));
 p.stdin.end(input);
});
const sql=q=>run(['exec','-i',name,'psql','-X','-q','-t','-A','-v','ON_ERROR_STOP=1','-h','/tmp','-U','postgres','-d','postgres'],q);
const quote=v=>v===null?'null':"'"+String(v).replaceAll("'","''")+"'";
const secret='whsec_synthetic_only';
const stripe=new Stripe('sk_test_synthetic_only');
const brand='10000000-0000-4000-8000-000000000001',orderId='30000000-0000-4000-8000-000000000001';
let latest={id:'re_integration',object:'refund',payment_intent:'pi_fixtureA',charge:'ch_fixture',amount:2000,currency:'mxn',status:'succeeded'};
stripe.refunds.retrieve=async(id,_params,options)=>{assert.equal(id,latest.id);assert.equal(options.stripeAccount,'acct_fixtureA');return {...latest};};
stripe.checkout.sessions.list=async(params,options)=>{
 assert.equal(params.payment_intent,'pi_fixtureA');assert.equal(options.stripeAccount,'acct_fixtureA');
 return {data:[{id:'cs_fixtureA',livemode:false,payment_intent:'pi_fixtureA',amount_total:15000,currency:'mxn',client_reference_id:orderId,metadata:{store_brand_id:brand,store_order_id:orderId}}],has_more:false};
};
const db={
 from(table){const filters={};const q={
  select(){return q;},eq(key,value){filters[key]=value;return q;},
  async limit(){
   assert.equal(table,'store_orders');
   const count=await sql('select count(*) from public.store_orders where brand_id='+quote(filters.brand_id)+'::uuid and stripe_account_ref='+quote(filters.stripe_account_ref));
   return {data:Number(count)?[{id:orderId}]:[],error:null};
  },
  async maybeSingle(){
   if(table==='brands')return {data:{id:brand},error:null};
   if(table!=='store_orders')throw Error('unexpected table');
   const result=await sql('select row_to_json(o) from public.store_orders o where id='+quote(filters.id)+'::uuid and brand_id='+quote(filters.brand_id)+'::uuid');
   return {data:result?JSON.parse(result):null,error:null};
  },
 };return q;},
 async rpc(name,args){
  assert.equal(name,'store_record_stripe_refund_v1');
  const parameters=[args.p_brand,args.p_order,args.p_event,args.p_event_created,args.p_account,args.p_intent,args.p_refund,args.p_status,args.p_amount,args.p_currency].map(quote).join(',');
  try{return {data:JSON.parse(await sql('select public.store_record_stripe_refund_v1('+parameters+');')),error:null};}
  catch{return {data:null,error:{message:'synthetic SQL failed'}};}
 },
};
const deps={
 './checkout-server':{checkoutStore:()=>({slug:'test-brand-a',db}),stripePayments:()=>stripe,storeStripeRuntime:()=>({mode:'test',live:false,webhook:secret,connectWebhook:secret})},
 '../../../packages/own-storefront/stripe-runtime':{assertStoreAccount:()=>{}},
};
const loaded={exports:{}};
const js=ts.transpileModule(fs.readFileSync('apps/magenta-storefront/lib/payment-webhook.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(js,{module:loaded,exports:loaded.exports,Response,Number,Error,require:n=>{assert.ok(n in deps,n);return deps[n];}});
const deliver=async({id,status,created})=>{
 const event={id,object:'event',type:'refund.updated',created,livemode:false,account:'acct_fixtureA',data:{object:{...latest,status}}};
 const payload=JSON.stringify(event),signature=stripe.webhooks.generateTestHeaderString({payload,secret});
 return loaded.exports.paymentWebhook(new Request('https://fixture.invalid/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload}),true);
};
let started=false;
try{
 await run(['run','--pull','never','--rm','-d','--network','none','--name',name,'--user','postgres','--entrypoint','/bin/sh',image,'-c',"export PATH=/usr/lib/postgresql/17/bin:$PATH; initdb -D /tmp/refund-pg --no-locale --auth=trust >/dev/null && exec postgres -D /tmp/refund-pg -c listen_addresses='' -c unix_socket_directories=/tmp"]);started=true;
 let ready=false;for(let n=0;n<60;n++){try{await run(['exec',name,'pg_isready','-h','/tmp','-U','postgres']);ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
 assert.ok(ready,'synthetic PostgreSQL did not start');
 await sql(fs.readFileSync('supabase/tests/store_online_finance_synthetic_setup.sql','utf8'));
 await sql(fs.readFileSync('supabase/migrations/20261208041219_store_online_finance_v1.sql','utf8'));
 const results=await Promise.all([deliver({id:'evt_integration',status:'succeeded',created:1700000002}),deliver({id:'evt_integration',status:'succeeded',created:1700000002})]);
 assert.deepEqual(results.map(r=>r.status),[200,200]);
 assert.equal(await sql("select count(*) from public.store_payment_events where event_id='evt_integration'"),'1');
 assert.equal(await sql("select count(*) from public.store_orders o cross join lateral jsonb_each(o.finance_refunds_v1) x where o.id='"+orderId+"' and x.key='re_integration'"),'1');
 let report=JSON.parse(await sql("select public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null)"));
 assert.equal(report.orders[0].confirmedRefundCents,2000);assert.equal(report.orders[0].discountCents,2000);
 assert.equal(report.orders[0].cashDrawerCents,0);assert.equal(report.confirmedRefunds.length,1);
 latest={...latest,status:'failed'};
 assert.equal((await deliver({id:'evt_newer',status:'failed',created:1700000004})).status,200);
 assert.equal((await deliver({id:'evt_older',status:'succeeded',created:1700000002})).status,200);
 report=JSON.parse(await sql("select public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null)"));
 assert.equal(report.orders[0].confirmedRefundCents,0);assert.equal(report.orders[0].failedRefundCents,2000);
 assert.equal(await sql('select count(*) from public.pos_inventory_movements'),'0');
 console.log('PASS signed refund handler + PostgreSQL: duplicate concurrent event once, older event cannot overwrite newer failed refund, online report separates cash and preserves inventory. No Stripe/network.');
}finally{if(started)await run(['stop','--time','1',name]);}
