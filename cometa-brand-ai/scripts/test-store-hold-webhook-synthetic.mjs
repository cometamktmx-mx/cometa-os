// Isolated PostgreSQL + real webhook handler/signature under a per-brand hold.
// Requires an existing local Supabase PostgreSQL image and Docker permission.
// The disposable container has no network, no ports, no mounts and no real data.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Stripe from 'stripe';
import {certifyWebhook} from './test-store-webhook-local.mjs';

const image='public.ecr.aws/supabase/postgres:17.6.1.155';
const name='magenta-hold-synthetic-'+randomUUID();
const run=(args,input='')=>new Promise((resolve,reject)=>{
 const p=spawn('docker',args,{stdio:['pipe','pipe','pipe']});let out='',err='';
 p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>err+=b);
 p.on('error',reject);p.on('close',code=>code===0?resolve(out.trim()):reject(Error('Docker command failed: '+err.trim())));
 p.stdin.end(input);
});
const sql=q=>run(['exec','-i',name,'psql','-X','-q','-t','-A','-v','ON_ERROR_STOP=1','-h','/tmp','-U','postgres','-d','postgres'],q);
const quote=s=>"'"+String(s).replaceAll("'","''")+"'";
const ids=Object.fromEntries(['brand','location','product','variant','inventory','order','item'].map(k=>[k,randomUUID()]));
const migrations=fs.readFileSync('supabase/migrations/20261011160000_storefront_checkout_m6.sql','utf8');
const functionDefinition=(functionName)=>{
 const pattern=new RegExp('^create function public\\.'+functionName+'\\([\\s\\S]*?^end \\$\\$;','m');
 const matches=migrations.match(pattern);assert.ok(matches,'Missing source function '+functionName);return matches[0];
};
const runtime={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('packages/own-storefront/stripe-runtime.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:runtime,exports:runtime.exports,process:{env:{}}});
const env={STOREFRONT_PURCHASE_BLOCKED_BRANDS:'magenta-preview',STOREFRONT_PAYMENTS_MODE:'test',VERCEL_ENV:'preview',STOREFRONT_STRIPE_TEST_SECRET_KEY:'sk_test_synthetic_only',STOREFRONT_STRIPE_TEST_CONNECT_WEBHOOK_SECRET:'whsec_synthetic_only'};
Object.assign(process.env,env);
assert.equal(runtime.exports.storePurchasesBlocked('magenta-preview',env),true);
assert.equal(runtime.exports.storePurchasesBlocked('another-brand',env),false);
assert.equal(runtime.exports.storeStripeRuntime(env).mode,'test');

let started=false;
try{
 await run(['run','--pull','never','--rm','-d','--network','none','--name',name,'--user','postgres','--entrypoint','/bin/sh',image,'-c',"export PATH=/usr/lib/postgresql/17/bin:$PATH; initdb -D /tmp/hold-pg --no-locale --auth=trust >/dev/null && exec postgres -D /tmp/hold-pg -c listen_addresses='' -c unix_socket_directories=/tmp"]);started=true;
 let ready=false;
 for(let n=0;n<60;n++){try{await run(['exec',name,'pg_isready','-h','/tmp','-U','postgres']);ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
 assert.ok(ready,'Isolated PostgreSQL did not start');
 await sql(`do $$ begin if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end $$;
 create table brands(id uuid primary key,slug text unique not null);
 create table store_orders(id uuid primary key,brand_id uuid not null,location_id uuid not null,status text not null,currency text not null,total_cents bigint not null,stripe_account_ref text not null,stripe_session_id text,payment_intent_id text,expires_at timestamptz not null,paid_at timestamptz);
 create table store_order_items(id uuid primary key,order_id uuid not null,variant_id uuid not null,quantity integer not null);
 create table pos_inventory(id uuid primary key,brand_id uuid not null,brand_slug text not null,location_id uuid not null,variant_id uuid not null,quantity integer not null,reserved_quantity integer not null,updated_at timestamptz default now());
 create table store_order_inventory_effects(order_id uuid not null,variant_id uuid not null,effect text not null,quantity integer not null,created_at timestamptz default now(),primary key(order_id,variant_id,effect));
 create table store_payment_events(event_id text primary key,order_id uuid not null,kind text not null,received_at timestamptz default now());
 create table pos_inventory_movements(id bigint generated always as identity,brand_id uuid,brand_slug text,location_id uuid,variant_id uuid,movement_type text,quantity_delta integer,quantity_before integer,quantity_after integer,reference_type text,reference_id uuid,notes text,created_by uuid);
 ${functionDefinition('store_order_resolve_m6')}
 ${functionDefinition('store_order_attach_session_m6')}
 grant execute on function store_order_resolve_m6(uuid,text,text,text,text,bigint,text),store_order_attach_session_m6(uuid,text) to service_role;
 insert into brands values('${ids.brand}','magenta-preview');
 insert into pos_inventory(id,brand_id,brand_slug,location_id,variant_id,quantity,reserved_quantity) values('${ids.inventory}','${ids.brand}','magenta-preview','${ids.location}','${ids.variant}',1,1);
 insert into store_orders(id,brand_id,location_id,status,currency,total_cents,stripe_account_ref,expires_at) values('${ids.order}','${ids.brand}','${ids.location}','PENDING','MXN',10000,'acct_synthetic_only',now()+interval '30 minutes');
 insert into store_order_items values('${ids.item}','${ids.order}','${ids.variant}',1);
 insert into store_order_inventory_effects(order_id,variant_id,effect,quantity) values('${ids.order}','${ids.variant}','RESERVE',1);`);
 // The source handler has no hold gate. Provider, SQL transport and fixture are
 // local; signature checks and the M6 resolution function are the real code.
 await certifyWebhook({sql,quote,brandId:ids.brand,order:{id:ids.order,stripe_account_ref:'acct_synthetic_only',total_cents:10000},slug:'magenta-preview',connect:true});
 // A distinct later event about the already-paid session must also be safe.
 const stripe=new Stripe('sk_test_synthetic_only'),secret='whsec_synthetic_only';
 const db={from:table=>{const filters={};const chain={select:()=>chain,eq:(key,value)=>{filters[key]=value;return chain;},maybeSingle:async()=>{
  assert.ok(['brands','store_orders'].includes(table));
  const where=Object.entries(filters).map(([key,value])=>{assert.ok(['id','slug','brand_id'].includes(key));return key+'='+quote(value);}).join(' and ');
  return {data:JSON.parse(await sql(`select coalesce((select to_jsonb(x) from ${table} x where ${where}),'null'::jsonb)`)),error:null};
 }};return chain;},rpc:async(name,p)=>{assert.equal(name,'store_order_resolve_m6');try{return {data:JSON.parse(await sql(`set role service_role;select to_jsonb(store_order_resolve_m6(${quote(p.p_order)},${quote(p.p_action)},${quote(p.p_event)},${quote(p.p_session)},${quote(p.p_intent)},${p.p_amount},${quote(p.p_currency)}))`)),error:null};}catch{return {data:null,error:{message:'synthetic failure'}};}}};
 const loaded={exports:{}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('apps/magenta-storefront/lib/payment-webhook.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:loaded,exports:loaded.exports,Response,require:()=>({checkoutStore:()=>({slug:'magenta-preview',db}),stripePayments:()=>stripe,storeStripeRuntime:()=>({mode:'test',live:false,connectWebhook:secret}),assertStoreAccount:()=>{}})});
 const session=await sql(`select stripe_session_id from store_orders where id='${ids.order}'`),intent=await sql(`select payment_intent_id from store_orders where id='${ids.order}'`);
 const second={id:'evt_'+randomUUID(),type:'checkout.session.async_payment_succeeded',livemode:false,account:'acct_synthetic_only',data:{object:{id:session,livemode:false,payment_status:'paid',client_reference_id:ids.order,metadata:{store_order_id:ids.order,store_brand_id:ids.brand},payment_intent:intent,amount_total:10000,currency:'mxn'}}};
 const payload=JSON.stringify(second),signature=stripe.webhooks.generateTestHeaderString({payload,secret});
 assert.equal((await loaded.exports.paymentWebhook(new Request('http://local/api/stripe/connect-webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload}),true)).status,200);
 assert.equal(await sql(`select count(*) from pos_inventory_movements where reference_id='${ids.item}' and movement_type='sale'`),'1');
 assert.equal(await sql(`select count(*) from store_order_inventory_effects where order_id='${ids.order}' and effect='SALE'`),'1');
 assert.equal(await sql(`select quantity||','||reserved_quantity from pos_inventory where id='${ids.inventory}'`),'0,0');
 console.log('PASS hold active: signed connected webhook, concurrent replay and a second event for the same paid session resolve once; one SALE effect and one inventory movement. No network or real provider.');
}finally{
 if(started)await run(['stop','--time','1',name]);
}
