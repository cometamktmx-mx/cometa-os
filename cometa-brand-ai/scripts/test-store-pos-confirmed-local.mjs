// Disposable PostgreSQL only. No external network, provider, or real data.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const name='store-confirmed-fixture-'+randomUUID();
const run=(args,input='')=>new Promise((resolve,reject)=>{
 const child=spawn('docker',args,{stdio:['pipe','pipe','pipe']});let out='',err='';
 child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);
 child.on('error',reject);child.on('close',code=>code===0?resolve(out.trim()):reject(Error(err.trim())));
 child.stdin.end(input);
});
const sql=q=>run(['exec','-i',name,'psql','-X','-q','-t','-A','-v','ON_ERROR_STOP=1','-h','/tmp','-U','postgres','-d','postgres'],q);
const q=s=>"'"+String(s).replaceAll("'","''")+"'";
const j=s=>q(JSON.stringify(s))+'::jsonb';
const src=fs.readFileSync('supabase/migrations/20261011160000_storefront_checkout_m6.sql','utf8');
const m10=fs.readFileSync('supabase/migrations/20261201100000_storefront_location_availability_m10.sql','utf8');
const extract=(source,pattern)=>{const found=source.match(pattern);assert.ok(found,'Missing real SQL body');return found[0];};
const orderM6=extract(src,/create function public\.store_order_create_m6\([\s\S]*?\nend \$\$;/);
const cartM6=extract(m10,/create or replace function public\.store_cart_m6\([\s\S]*?\nend \$\$;/);
const pos=fs.readFileSync('docs/magenta-lanzamiento-preparado/ensayo-mayoreo-pos/pos-quote-production-definition.sql','utf8');
const base=fs.readFileSync('docs/magenta-lanzamiento-preparado/ensayo-mayoreo-pos/schema.sql','utf8');
const carrierMigration=fs.readFileSync('supabase/migrations/20261208031500_store_carrier_quote_context_v1.sql','utf8');
const migration=fs.readFileSync('supabase/preview-only/migrations/20261208211500_store_pos_confirmed_quote_v1.sql','utf8');
const factoryInfoMigration=fs.readFileSync('supabase/preview-only/migrations/20261208213000_store_factory_product_info_v1.sql','utf8');
let started=false;
try{
 await run(['run','--pull','never','--rm','-d','--network','none','--name',name,'--user','postgres','--entrypoint','/bin/sh','public.ecr.aws/supabase/postgres:17.6.1.155','-c',"export PATH=/usr/lib/postgresql/17/bin:$PATH; initdb -D /tmp/confirmed-pg --no-locale --auth=trust >/dev/null && exec postgres -D /tmp/confirmed-pg -c listen_addresses='' -c unix_socket_directories=/tmp"]);started=true;
 let ready=false;for(let i=0;i<60;i++){try{await run(['exec',name,'pg_isready','-h','/tmp','-U','postgres']);ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}assert.ok(ready);
 await sql(`create schema extensions;create extension pgcrypto with schema extensions;
 do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role;end if;end$$;
 ${base}
 alter table pos_products add column web_published boolean not null default true,add column web_channel_enabled boolean not null default true;
 alter table pos_factory_prices add column id uuid default gen_random_uuid();
 create table brands(id uuid primary key,slug text unique,status text);
 insert into brands values('90000000-0000-4000-8000-000000000001','fixture-a','active'),('90000000-0000-4000-8000-000000000002','fixture-b','active');
 create table store_settings(brand_id uuid primary key,revision int,document jsonb);
 create table store_checkout_configuration(brand_id uuid primary key,location_id uuid,pricing_policy text,currency text,stripe_account_ref text);
 create table store_shipping_quotes(id uuid primary key default gen_random_uuid(),brand_id uuid,owner_hash text,request_hash text,location_id uuid,currency text,amount_cents bigint,provider text,provider_reference text,verified_at timestamptz,expires_at timestamptz);
 create table store_orders(id uuid primary key default gen_random_uuid(),brand_id uuid,location_id uuid,owner_hash text,attempt_id uuid,request jsonb,contact jsonb,status text default 'PENDING',currency text,subtotal_cents bigint,shipping_cents bigint,total_cents bigint,shipping_quote_id uuid,stripe_account_ref text,expires_at timestamptz,payment_method text,delivery_method text,delivery_snapshot jsonb,unique(brand_id,attempt_id),unique(shipping_quote_id),check(total_cents=subtotal_cents+shipping_cents));
 create table store_order_items(id uuid primary key default gen_random_uuid(),order_id uuid,product_id uuid,variant_id uuid,quantity integer,unit_cents bigint,snapshot jsonb,unique(order_id,variant_id));
 create table store_order_inventory_effects(order_id uuid,variant_id uuid,effect text,quantity integer,created_at timestamptz,primary key(order_id,variant_id,effect));
 create table pos_inventory(id uuid primary key default gen_random_uuid(),brand_slug text,location_id uuid,variant_id uuid,quantity integer,reserved_quantity integer,updated_at timestamptz default now());
 insert into pos_inventory(brand_slug,location_id,variant_id,quantity,reserved_quantity) select v.brand_slug,l.id,v.id,200,0 from pos_product_variants v join pos_locations l on l.brand_slug=v.brand_slug;
 create function brand_storefront_home_m3(text) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function store_web_location_m10(p_brand text) returns uuid language sql as $$select c.location_id from brands b join store_checkout_configuration c on c.brand_id=b.id where b.slug=p_brand$$;
 create function brand_storefront_product_m5(p_brand text,p_product uuid) returns jsonb language sql as $$
  select jsonb_build_object('product',jsonb_build_object('name',p.name,'currency','MXN','variants',(select jsonb_agg(jsonb_build_object('id',v.id,'price',v.price)) from pos_product_variants v where v.product_id=p.id and v.brand_slug=p_brand and v.active))) from pos_products p where p.id=p_product and p.brand_slug=p_brand and p.active and p.sellable and p.web_published and p.web_channel_enabled
 $$;
 ${pos}
 ${cartM6}
 ${orderM6}
 revoke all on function public.store_order_create_m6(text,text,uuid,jsonb,jsonb,uuid,text) from public,anon,authenticated;
 grant execute on function public.store_order_create_m6(text,text,uuid,jsonb,jsonb,uuid,text) to service_role;
 insert into store_settings values('90000000-0000-4000-8000-000000000001',1,'{"status":"OPEN","currency":"MXN","locationId":"10000000-0000-4000-8000-000000000001","payments":{"stripe":true},"pickup":{"enabled":true},"shipping":{"enabled":true}}'),
 ('90000000-0000-4000-8000-000000000002',1,'{"status":"OPEN","currency":"MXN","locationId":"10000000-0000-4000-8000-000000000002","payments":{"stripe":true},"pickup":{"enabled":true},"shipping":{"enabled":true}}');
 insert into store_checkout_configuration values('90000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','RETAIL_GROSS','MXN','acct_synthetic'),('90000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','RETAIL_GROSS','MXN','acct_synthetic2');
 ${carrierMigration}
 ${migration}
 ${factoryInfoMigration}`);
 const brand='90000000-0000-4000-8000-000000000001',loc='10000000-0000-4000-8000-000000000001',product='20000000-0000-4000-8000-000000000001',v1='30000000-0000-4000-8000-000000000001',v2='30000000-0000-4000-8000-000000000002';
 const owner='a'.repeat(64),contact={name:'synthetic'};
 const lines=(a,b)=>[{productId:product,variantId:v1,quantity:a},{productId:product,variantId:v2,quantity:b}];
 const json=async(query)=>JSON.parse(await sql(query));
 const l=lines(25,25),hash=await sql(`select store_request_hash_v1(${j(l)},${j(contact)},'PICKUP','STRIPE')`);
 assert.equal(hash.length,64);
 assert.equal(await sql(`select store_request_hash_v1(${j([...l].reverse())},${j(contact)},'PICKUP','STRIPE')`),hash);
 assert.notEqual(await sql(`select store_request_hash_v1(${j(l)},${j({...contact,postalCode:'12345'})},'PICKUP','STRIPE')`),hash);
 assert.notEqual(await sql(`select store_request_hash_v1(${j(l)},${j(contact)},'SHIPPING','STRIPE')`),hash);
 await assert.rejects(()=>sql(`select store_request_hash_v1(${j([l[0],l[0]])},${j(contact)},'PICKUP','STRIPE')`),/STORE_REQUEST_INVALID/);
 await assert.rejects(()=>sql(`select store_request_hash_v1(${j([{...l[0],quantity:100}])},${j(contact)},'PICKUP','STRIPE')`),/STORE_REQUEST_INVALID/);
 await assert.rejects(()=>sql(`select store_request_hash_v1(${j(l)},${j(contact)},null,'STRIPE')`),/STORE_REQUEST_INVALID/);
 const cart=async l=>json(`select store_cart_pos_v1('fixture-a',${j(l)})`);
 assert.equal((await cart(lines(24,25))).subtotalCents,367500);
 assert.equal((await cart(lines(25,25))).subtotalCents,325000);
 assert.equal((await cart(lines(25,26))).subtotalCents,331500);
 const bandProduct='20000000-0000-4000-8000-000000000002',bandVariant='30000000-0000-4000-8000-000000000003';
 const bands=n=>[{productId:bandProduct,variantId:bandVariant,quantity:n}];
 assert.equal((await cart(bands(49))).subtotalCents,73500);
 assert.equal((await cart(bands(50))).subtotalCents,50000);
 assert.equal((await cart(bands(51))).subtotalCents,51000);
 const mixed=await cart([{productId:product,variantId:v1,quantity:25},{productId:bandProduct,variantId:bandVariant,quantity:25}]);
 assert.equal(mixed.discountCents,0);assert.equal(mixed.subtotalCents,225000);
 const rate=randomUUID();
 await sql(`insert into store_shipping_quotes values('${rate}','${brand}','${owner}','${hash}','${loc}','MXN',0,'PICKUP','PICKUP',now(),now()+interval '10 minutes','{"version":1,"delivery":"PICKUP","settingsRevision":1}');
 update store_settings set confirmed_checkout_required=true where brand_id='${brand}';`);
 assert.equal(await sql(`select store_factory_product_info_v1('fixture-a','${product}') is null`),'t');
 await sql(`update store_settings set factory_product_info_enabled=true where brand_id='${brand}'`);
 const info=await json(`select store_factory_product_info_v1('fixture-a','${product}')`);
 assert.equal(info.minimumPieces,50);assert.equal(info.variants[v1].regularCents,7500);assert.equal(info.variants[v1].unitCents,6500);
 const bandInfo=await json(`select store_factory_product_info_v1('fixture-a','${bandProduct}')`);
 assert.equal(bandInfo.variants[bandVariant].unitCents,1000);
 assert.equal((await json(`select store_factory_product_info_v1('fixture-a','${randomUUID()}')`)).available,false);
 assert.equal(await sql(`select store_factory_product_info_v1('fixture-b','${product}') is null`),'t');
 await sql(`update store_settings set confirmed_checkout_required=true,factory_product_info_enabled=true where brand_id='90000000-0000-4000-8000-000000000002'`);
 assert.equal((await json(`select store_factory_product_info_v1('fixture-b','${product}')`)).available,false);
 await sql(`update store_settings set confirmed_checkout_required=false,factory_product_info_enabled=false where brand_id='90000000-0000-4000-8000-000000000002'`);
 await sql(`update pos_products set active=false where id='${product}'`);
 assert.equal((await json(`select store_factory_product_info_v1('fixture-a','${product}')`)).available,false);
 await sql(`update pos_products set active=true where id='${product}'`);
 assert.equal(await sql(`select has_function_privilege('anon','store_factory_product_info_v1(text,uuid)','EXECUTE')`),'f');
 await sql(`update pos_retail_rules set wholesale_enabled=false where brand_slug='fixture-a'`);
 assert.equal((await json(`select store_factory_product_info_v1('fixture-a','${product}')`)).available,false);
 await sql(`update pos_retail_rules set wholesale_enabled=true where brand_slug='fixture-a'`);
 const attempt=randomUUID();
 const quote=async()=>json(`select store_quote_confirm_v1('fixture-a','${owner}',${j(l)},${j(contact)},'PICKUP','STRIPE','${hash}','${rate}')`);
 const before=await quote();assert.equal(before.discountCents,50000);assert.equal(before.totalCents,325000);
 const otherTimezone=await json(`set timezone='America/Mexico_City';select store_quote_confirm_v1('fixture-a','${owner}',${j(l)},${j(contact)},'PICKUP','STRIPE','${hash}','${rate}')`);
 assert.equal(otherTimezone.fingerprint,before.fingerprint);
 const claim=randomUUID();
 await sql(`insert into store_shipping_quotes select '${claim}',brand_id,owner_hash,request_hash,location_id,currency,amount_cents,'CARRIER_CLAIM_V1',provider_reference,verified_at,expires_at,quote_metadata from store_shipping_quotes where id='${rate}'`);
 await assert.rejects(()=>sql(`select store_quote_confirm_v1('fixture-a','${owner}',${j(l)},${j(contact)},'PICKUP','STRIPE','${hash}','${claim}')`),/STORE_SHIPPING_REQUIRED/);
 const create=(finger=before.fingerprint)=>json(`select to_jsonb(store_order_create_confirmed_v1('fixture-a','${owner}','${attempt}',${j(l)},${j(contact)},'PICKUP','STRIPE','${hash}','${rate}','${finger}'))`);
 await assert.rejects(()=>sql(`select store_order_create_m6('fixture-a','${owner}','${randomUUID()}',${j(l)},${j(contact)},'${rate}','${hash}')`),/STORE_CONFIRMED_CHECKOUT_REQUIRED/);
 await sql(`update pos_product_variants set price=76 where id='${v1}'`);
 await assert.rejects(()=>create(),/STORE_QUOTE_CHANGED/);
 assert.equal(await sql('select count(*) from store_orders'),'0');
 assert.equal(await sql('select sum(reserved_quantity) from pos_inventory'),'0');
 await sql(`update pos_product_variants set price=75 where id='${v1}'`);
 const [a,b]=await Promise.all([create(),create()]);assert.equal(a.id,b.id);assert.equal(a.total_cents,325000);
 assert.equal(await sql(`select count(*) from store_order_inventory_effects where order_id='${a.id}' and effect='RESERVE'`),'2');
 assert.equal(await sql(`select sum((snapshot->>'retailUnitCents')::bigint*quantity-unit_cents*quantity) from store_order_items where order_id='${a.id}'`),'50000');
 assert.equal(await sql(`select sum((snapshot->>'discountCents')::bigint) from store_order_items where order_id='${a.id}'`),'50000');
 await sql(`update pos_product_variants set price=79 where id='${v1}'`);
 assert.equal((await create()).id,a.id);
 assert.equal(await sql(`select total_cents from store_orders where id='${a.id}'`),'325000');
 await sql(`update brands set status='inactive' where id='${brand}';update store_settings set document=jsonb_set(document,'{status}','"CLOSED"') where brand_id='${brand}'`);
 assert.equal((await create()).id,a.id);
 await sql(`update brands set status='active' where id='${brand}';update store_settings set document=jsonb_set(document,'{status}','"OPEN"') where brand_id='${brand}'`);
 await assert.rejects(()=>sql(`select store_quote_confirm_v1('fixture-b','${owner}',${j(l)},${j(contact)},'PICKUP','STRIPE','${hash}','${rate}')`),/STORE_SHIPPING_REQUIRED/);
 const otherRate=randomUUID(),otherOwner='e'.repeat(64),otherHash='f'.repeat(64),otherBrand='90000000-0000-4000-8000-000000000002',otherLoc='10000000-0000-4000-8000-000000000002';
 const otherLines=[{productId:'20000000-0000-4000-8000-000000000005',variantId:'30000000-0000-4000-8000-000000000006',quantity:1}];
 await sql(`insert into store_shipping_quotes(id,brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at) values('${otherRate}','${otherBrand}','${otherOwner}','${otherHash}','${otherLoc}','MXN',900,'LEGACY','fixture',now(),now()+interval '10 minutes')`);
 const other=await json(`select to_jsonb(store_order_create_m6('fixture-b','${otherOwner}','${randomUUID()}',${j(otherLines)},${j(contact)},'${otherRate}','${otherHash}'))`);
 assert.equal(other.total_cents,10900);
 const shipOwner='c'.repeat(64),shipHash=await sql(`select store_request_hash_v1(${j(l)},${j(contact)},'SHIPPING','STRIPE')`),context={revision:1,locationId:loc,packingMode:'per-product',origin:{countryCode:'MX',postalCode:'00000',state:'fixture',city:'fixture',district:'fixture'},profiles:[{productId:product,maxPieces:99,unitWeightGrams:100,packagingWeightGrams:10,lengthMm:300,widthMm:200,heightMm:100}]};
 await sql(`update pos_product_variants set price=75 where id='${v1}'; update store_settings set carrier_context=${j(context)} where brand_id='${brand}';`);
 const contextHash=await sql(`select encode(extensions.digest(carrier_context::text,'sha256'),'hex') from store_settings where brand_id='${brand}'`);
 const options=[{providerQuoteId:'synthetic-quote',providerRateId:'synthetic-rate',serviceCode:'standard',serviceName:'Fixture',carrier:'Fixture',etaDays:3,amountCents:3500,originVerificationRequired:false,providerExpiresAt:new Date(Date.now()+1200000).toISOString()}];
 const registered=await json(`select store_shipping_quote_register_v1('fixture-a','${shipOwner}','${shipHash}','SHIPPING','${contextHash}',${j(options)})`);
 const shipRate=registered[0].id;assert.equal(registered[0].amountCents,3500);
 const shipQuote=()=>json(`select store_quote_confirm_v1('fixture-a','${shipOwner}',${j(l)},${j(contact)},'SHIPPING','STRIPE','${shipHash}','${shipRate}')`);
 const verified=await shipQuote();assert.equal(verified.totalCents,328500);assert.equal(verified.shippingCents,3500);
 await assert.rejects(()=>sql(`select store_quote_confirm_v1('fixture-a','${shipOwner}',${j(l)},${j({...contact,postalCode:'12345'})},'SHIPPING','STRIPE','${shipHash}','${shipRate}')`),/STORE_REQUEST_CHANGED/);
 await assert.rejects(()=>sql(`select store_quote_confirm_v1('fixture-a','${shipOwner}',${j(lines(25,26))},${j(contact)},'SHIPPING','STRIPE','${shipHash}','${shipRate}')`),/STORE_REQUEST_CHANGED/);
 const shipClaim=randomUUID();
 await sql(`insert into store_shipping_quotes select '${shipClaim}',brand_id,owner_hash,request_hash,location_id,currency,amount_cents,'CARRIER_CLAIM_V1',provider_reference,verified_at,expires_at,quote_metadata from store_shipping_quotes where id='${shipRate}'`);
 await assert.rejects(()=>sql(`select store_quote_confirm_v1('fixture-a','${shipOwner}',${j(l)},${j(contact)},'SHIPPING','STRIPE','${shipHash}','${shipClaim}')`),/STORE_CARRIER_CONTEXT_UNAVAILABLE/);
 await assert.rejects(()=>sql(`select store_quote_confirm_v1('fixture-a','${owner}',${j(l)},${j(contact)},'SHIPPING','STRIPE','${shipHash}','${shipRate}')`),/STORE_SHIPPING_REQUIRED/);
 const savedExpiry=await sql(`select quote_metadata->>'providerExpiresAt' from store_shipping_quotes where id='${shipRate}'`);
 await sql(`update store_shipping_quotes set quote_metadata=jsonb_set(quote_metadata,'{providerExpiresAt}',to_jsonb((now()-interval '1 minute')::timestamptz)) where id='${shipRate}'`);
 await assert.rejects(()=>shipQuote(),/STORE_CARRIER_CONTEXT_UNAVAILABLE/);
 await sql(`update store_shipping_quotes set quote_metadata=jsonb_set(quote_metadata,'{providerExpiresAt}',to_jsonb(${q(savedExpiry)}::text)) where id='${shipRate}'`);
 await assert.rejects(()=>sql(`select store_shipping_quote_register_v1('fixture-a','${shipOwner}','${shipHash}','SHIPPING','${contextHash}',${j([{...options[0],providerExpiresAt:undefined}])})`),/STORE_CARRIER_QUOTE_UNAVAILABLE/);
 await sql(`update store_settings set carrier_context=jsonb_set(carrier_context,'{revision}','2') where brand_id='${brand}'`);
 await assert.rejects(()=>shipQuote(),/STORE_CARRIER_CONTEXT_UNAVAILABLE/);
 await sql(`update store_settings set carrier_context=${j(context)} where brand_id='${brand}'`);
 const shipAttempt=randomUUID();
 const shipped=await json(`select to_jsonb(store_order_create_confirmed_v1('fixture-a','${shipOwner}','${shipAttempt}',${j(l)},${j(contact)},'SHIPPING','STRIPE','${shipHash}','${shipRate}','${verified.fingerprint}'))`);
 assert.equal(shipped.total_cents,328500);assert.equal(shipped.shipping_cents,3500);
 assert.equal(await sql(`select count(*) from store_order_inventory_effects where order_id='${shipped.id}' and effect='RESERVE'`),'2');
 const breakdown=await json(`select jsonb_build_object('regular',sum((snapshot->>'retailUnitCents')::bigint*quantity),'discount',sum((snapshot->>'discountCents')::bigint),'net',sum(unit_cents*quantity)) from store_order_items where order_id='${shipped.id}'`);
 assert.equal(breakdown.regular,375000);assert.equal(breakdown.discount,50000);assert.equal(breakdown.net,325000);
 assert.equal(breakdown.regular-breakdown.discount+shipped.shipping_cents,shipped.total_cents);
 // Actual continueOrder/payOrder with a deterministic provider fake, fed by
 // the order written by the real SQL above. No provider or live network.
 const sessions=new Map(),attached=new Map();let attachFail=true,creates=0,retrieves=0,sessionMismatch=false;
 const provider={accounts:{retrieveCurrent:async()=>({id:'acct_synthetic'}),retrieve:async id=>({id,charges_enabled:true,payouts_enabled:true,details_submitted:true})},checkout:{sessions:{
  create:async(payload,opts)=>{creates++;const key=opts.idempotencyKey,serialized=JSON.stringify(payload);let old=sessions.get(key);
   if(old)assert.equal(serialized,old.serialized);else {old={serialized,session:{id:'cs_fixture_'+sessions.size,livemode:false,client_reference_id:payload.client_reference_id,amount_total:payload.line_items[0].price_data.unit_amount,currency:payload.line_items[0].price_data.currency,status:'open',url:'https://stripe.example.invalid/synthetic'}};sessions.set(key,old);}
   assert.equal(payload.line_items.length,1);assert.equal(payload.line_items[0].quantity,1);assert.equal(payload.discounts,undefined);assert.equal(payload.allow_promotion_codes,undefined);
   return sessionMismatch?{...old.session,amount_total:old.session.amount_total+1}:old.session;},
  retrieve:async id=>{retrieves++;const entry=[...sessions.values()].find(s=>s.session.id===id);assert.ok(entry);return entry.session;}
 }}};
 const db={from:()=>{const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:{active:true},error:null})};return query;},rpc:async(name,args)=>{assert.equal(name,'store_order_attach_session_m6');if(attachFail){attachFail=false;return {error:{message:'synthetic lost attach response'}};}attached.set(args.p_order,args.p_session);return {error:null};}};
 const env={STOREFRONT_BRAND_SLUG:'fixture-a',STOREFRONT_SUPABASE_URL:'https://db.example.invalid',STOREFRONT_SUPABASE_SERVICE_ROLE_KEY:'synthetic',STOREFRONT_ORIGIN:'https://store.example.invalid'};
 const deps={'server-only':{},'@supabase/supabase-js':{createClient:()=>db},'stripe':class {constructor(){return provider;}},'node:crypto':{createHash:()=>{throw Error('Unexpected hash');}},'./payment-availability':{},'../../../packages/own-storefront/stripe-runtime':{storeStripeRuntime:()=>({key:'synthetic',live:false,mode:'test'}),assertStoreAccount:()=>{},hasStoreConnectWebhook:()=>true}};
 const mod={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('apps/magenta-storefront/lib/checkout-server.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{module:mod,exports:mod.exports,process:{env},URL,Date,Error,require:name=>{assert.ok(name in deps,`unexpected ${name}`);return deps[name];}});
 await assert.rejects(()=>mod.exports.continueOrder({...shipped,stripe_session_id:null}),/STORE_SESSION_PENDING/);
 const resumed=await mod.exports.continueOrder({...shipped,stripe_session_id:null});
 assert.equal(resumed.order.total_cents,328500);assert.equal(sessions.size,1);assert.equal(creates,2);
 const sent=JSON.parse(sessions.get('store-m6:'+shipped.id).serialized);
 assert.equal(sent.line_items[0].price_data.unit_amount,328500);assert.equal(sent.metadata.store_order_id,shipped.id);assert.equal(sent.metadata.store_brand_id,brand);
 const current=await mod.exports.continueOrder({...shipped,stripe_session_id:attached.get(shipped.id)});
 assert.equal(current.url,resumed.url);assert.equal(retrieves,1);assert.equal(creates,2);
 sessionMismatch=true;await assert.rejects(()=>mod.exports.continueOrder({...other,stripe_session_id:null}),/STORE_PAYMENT_MISMATCH/);sessionMismatch=false;
 await mod.exports.continueOrder({...other,stripe_session_id:null});assert.equal(JSON.parse(sessions.get('store-m6:'+other.id).serialized).line_items[0].price_data.unit_amount,10900);
 const raceOwner='7'.repeat(64),raceHash=hash,raceAttempt=randomUUID();
 const pickup=await json(`select store_shipping_quote_register_v1('fixture-a','${raceOwner}','${raceHash}','PICKUP',null,'[]'::jsonb)`),raceRate=pickup[0].id;
 const raceQuote=await json(`select store_quote_confirm_v1('fixture-a','${raceOwner}',${j(l)},${j(contact)},'PICKUP','STRIPE','${raceHash}','${raceRate}')`);
 const parallel=await Promise.allSettled([
  json(`select to_jsonb(store_order_create_m6('fixture-a','${raceOwner}','${raceAttempt}',${j(l)},${j(contact)},'${raceRate}','${raceHash}'))`),
  json(`select to_jsonb(store_order_create_confirmed_v1('fixture-a','${raceOwner}','${raceAttempt}',${j(l)},${j(contact)},'PICKUP','STRIPE','${raceHash}','${raceRate}','${raceQuote.fingerprint}'))`)
 ]);
 assert.equal(parallel[1].status,'fulfilled');
 if(parallel[0].status==='fulfilled')assert.equal(parallel[0].value.id,parallel[1].value.id);
 else assert.match(parallel[0].reason.message,/STORE_CONFIRMED_CHECKOUT_REQUIRED/);
 assert.equal(await sql(`select count(*) from store_orders where attempt_id='${raceAttempt}'`),'1');
 assert.equal(await sql(`select count(*) from store_order_inventory_effects where order_id='${parallel[1].value.id}' and effect='RESERVE'`),'2');
 // Two independent tabs with different attempt ids may race for one owner.
 // The database must serialize them and reserve exactly one order.
 const twoTabOwner='8'.repeat(64),twoTabAttempts=[randomUUID(),randomUUID()];
 const twoTabRates=await Promise.all(twoTabAttempts.map(()=>json(`select store_shipping_quote_register_v1('fixture-a','${twoTabOwner}','${hash}','PICKUP',null,'[]'::jsonb)`)));
 const twoTabQuotes=await Promise.all(twoTabRates.map(r=>json(`select store_quote_confirm_v1('fixture-a','${twoTabOwner}',${j(l)},${j(contact)},'PICKUP','STRIPE','${hash}','${r[0].id}')`)));
 const twoTabs=await Promise.allSettled(twoTabAttempts.map((id,i)=>json(`select to_jsonb(store_order_create_confirmed_v1('fixture-a','${twoTabOwner}','${id}',${j(l)},${j(contact)},'PICKUP','STRIPE','${hash}','${twoTabRates[i][0].id}','${twoTabQuotes[i].fingerprint}'))`)));
 assert.equal(twoTabs.filter(r=>r.status==='fulfilled').length,1);
 assert.match(twoTabs.find(r=>r.status==='rejected').reason.message,/STORE_PENDING_EXISTS/);
 const winner=twoTabs.find(r=>r.status==='fulfilled').value;
 assert.equal(await sql(`select count(*) from store_orders where owner_hash='${twoTabOwner}' and status='PENDING'`),'1');
 assert.equal(await sql(`select count(*) from store_order_inventory_effects where order_id='${winner.id}' and effect='RESERVE'`),'2');
 assert.equal(await sql(`select sum(quantity) from store_order_inventory_effects where order_id='${winner.id}' and effect='RESERVE'`),'50');
 const expired=randomUUID();
 await sql(`insert into store_shipping_quotes select '${expired}',brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,now()-interval '20 minutes',now()-interval '1 second',quote_metadata from store_shipping_quotes where id='${shipRate}'`);
 await assert.rejects(()=>sql(`select store_quote_confirm_v1('fixture-a','${shipOwner}',${j(l)},${j(contact)},'SHIPPING','STRIPE','${shipHash}','${expired}')`),/STORE_SHIPPING_REQUIRED/);
 const concurrentOwner='9'.repeat(64),concurrentHash=shipHash;
 const concurrentOptions=[{...options[0],providerRateId:'synthetic-concurrent',providerExpiresAt:new Date(Date.now()+1200000).toISOString()}];
 const concurrentRates=await json(`select store_shipping_quote_register_v1('fixture-a','${concurrentOwner}','${concurrentHash}','SHIPPING','${contextHash}',${j(concurrentOptions)})`);
 const concurrentRate=concurrentRates[0].id,concurrentAttempt=randomUUID();
 const concurrentQuote=await json(`select store_quote_confirm_v1('fixture-a','${concurrentOwner}',${j(l)},${j(contact)},'SHIPPING','STRIPE','${concurrentHash}','${concurrentRate}')`);
 const updateContext=sql(`begin;set local application_name='confirmed_context_writer';select 1 from store_settings where brand_id='${brand}' for update;select pg_sleep(2);update store_settings set carrier_context=jsonb_set(carrier_context,'{revision}','2') where brand_id='${brand}';commit;`);
 let locked=false;for(let i=0;i<30;i++){if(await sql("select count(*) from pg_stat_activity where application_name='confirmed_context_writer' and wait_event='PgSleep'")==='1'){locked=true;break;}await new Promise(r=>setTimeout(r,100));}assert.ok(locked);
 const concurrentCreate=json(`select to_jsonb(store_order_create_confirmed_v1('fixture-a','${concurrentOwner}','${concurrentAttempt}',${j(l)},${j(contact)},'SHIPPING','STRIPE','${concurrentHash}','${concurrentRate}','${concurrentQuote.fingerprint}'))`);
 const rejected=assert.rejects(concurrentCreate,/STORE_CARRIER_CONTEXT_UNAVAILABLE/);
 await updateContext;await rejected;
 assert.equal(await sql(`select count(*) from store_orders where attempt_id='${concurrentAttempt}'`),'0');
 const ruleOwner='5'.repeat(64),ruleHash=hash,ruleAttempt=randomUUID();
 const ruleRates=await json(`select store_shipping_quote_register_v1('fixture-a','${ruleOwner}','${ruleHash}','PICKUP',null,'[]'::jsonb)`),ruleRate=ruleRates[0].id;
 const ruleQuote=await json(`select store_quote_confirm_v1('fixture-a','${ruleOwner}',${j(l)},${j(contact)},'PICKUP','STRIPE','${ruleHash}','${ruleRate}')`);
 for(const column of ['web_published','web_channel_enabled']) {
  const unpublish=sql(`begin;set local application_name='confirmed_visibility_writer';select 1 from brands where id='${brand}' for update;update pos_products set ${column}=false where id='${product}';select pg_sleep(2);commit;`);
  locked=false;for(let i=0;i<30;i++){if(await sql("select count(*) from pg_stat_activity where application_name='confirmed_visibility_writer' and wait_event='PgSleep'")==='1'){locked=true;break;}await new Promise(r=>setTimeout(r,100));}assert.ok(locked);
  const blockedCreate=sql(`select store_order_create_confirmed_v1('fixture-a','${ruleOwner}','${ruleAttempt}',${j(l)},${j(contact)},'PICKUP','STRIPE','${ruleHash}','${ruleRate}','${ruleQuote.fingerprint}')`);
  const rejectedVisibility=assert.rejects(blockedCreate,/STORE_PRODUCT_UNAVAILABLE/);
  await unpublish;await rejectedVisibility;
  assert.equal(await sql(`select count(*) from store_orders where attempt_id='${ruleAttempt}'`),'0');
  await sql(`update pos_products set ${column}=true where id='${product}'`);
 }
 const savedRules=await json("select to_jsonb(r) from pos_retail_rules r where brand_slug='fixture-a'");
 await sql("delete from pos_retail_rules where brand_slug='fixture-a'");
 const insertRule=sql(`begin;set local application_name='confirmed_new_rule_writer';insert into pos_retail_rules select * from jsonb_populate_record(null::pos_retail_rules,${j(savedRules)});select pg_sleep(2);commit;`);
 locked=false;for(let i=0;i<30;i++){if(await sql("select count(*) from pg_stat_activity where application_name='confirmed_new_rule_writer' and wait_event='PgSleep'")==='1'){locked=true;break;}await new Promise(r=>setTimeout(r,100));}assert.ok(locked);
 await assert.rejects(()=>sql(`select store_order_create_confirmed_v1('fixture-a','${ruleOwner}','${ruleAttempt}',${j(l)},${j(contact)},'PICKUP','STRIPE','${ruleHash}','${ruleRate}','${ruleQuote.fingerprint}')`),/STORE_POS_PRICING_UNAVAILABLE/);
 await insertRule;
 assert.equal(await sql(`select count(*) from store_orders where attempt_id='${ruleAttempt}'`),'0');
 for(const fixture of [
  {table:'store_checkout_configuration',where:`brand_id='${brand}'`,error:/STORE_CONFIGURATION_REQUIRED/},
  {table:'pos_locations',where:`id='${loc}'`,error:/STORE_CONFIGURATION_REQUIRED/},
  {table:'pos_product_variants',where:`id='${v1}'`,error:/STORE_PRODUCT_UNAVAILABLE/},
  {table:'store_shipping_quotes',where:`id='${ruleRate}'`,error:/STORE_SHIPPING_REQUIRED/},
 ]) {
  const saved=await json(`select to_jsonb(x) from ${fixture.table} x where ${fixture.where}`);
  await sql(`delete from ${fixture.table} where ${fixture.where}`);
  const insertion=sql(`begin;set local application_name='confirmed_new_dependency_writer';insert into ${fixture.table} select * from jsonb_populate_record(null::${fixture.table},${j(saved)});select pg_sleep(2);commit;`);
  locked=false;for(let i=0;i<30;i++){if(await sql("select count(*) from pg_stat_activity where application_name='confirmed_new_dependency_writer' and wait_event='PgSleep'")==='1'){locked=true;break;}await new Promise(r=>setTimeout(r,100));}assert.ok(locked);
  await assert.rejects(()=>sql(`select store_order_create_confirmed_v1('fixture-a','${ruleOwner}','${ruleAttempt}',${j(l)},${j(contact)},'PICKUP','STRIPE','${ruleHash}','${ruleRate}','${ruleQuote.fingerprint}')`),fixture.error);
  await insertion;
  assert.equal(await sql(`select count(*) from store_orders where attempt_id='${ruleAttempt}'`),'0');
 }
 const updateRule=sql("begin;set local application_name='confirmed_rule_writer';select 1 from pos_retail_rules where brand_slug='fixture-a' for update;select pg_sleep(2);update pos_retail_rules set per_piece_discount=11 where brand_slug='fixture-a';commit;");
 locked=false;for(let i=0;i<30;i++){if(await sql("select count(*) from pg_stat_activity where application_name='confirmed_rule_writer' and wait_event='PgSleep'")==='1'){locked=true;break;}await new Promise(r=>setTimeout(r,100));}assert.ok(locked);
 const changedRule=json(`select to_jsonb(store_order_create_confirmed_v1('fixture-a','${ruleOwner}','${ruleAttempt}',${j(l)},${j(contact)},'PICKUP','STRIPE','${ruleHash}','${ruleRate}','${ruleQuote.fingerprint}'))`);
 const ruleRejected=assert.rejects(changedRule,/STORE_QUOTE_CHANGED/);
 await updateRule;await ruleRejected;
 assert.equal(await sql(`select count(*) from store_orders where attempt_id='${ruleAttempt}'`),'0');
 assert.equal(await sql("select has_function_privilege('anon','store_cart_pos_v1(text,jsonb)','execute')"),'f');
 assert.equal(await sql("select has_function_privilege('anon','store_order_create_m6(text,text,uuid,jsonb,jsonb,uuid,text)','execute')"),'f');
 assert.equal(await sql("select has_function_privilege('authenticated','store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)','execute')"),'f');
 assert.equal(await sql("select has_function_privilege('service_role','store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)','execute')"),'t');
 await assert.rejects(()=>sql(`set role anon;select store_cart_pos_v1('fixture-a',${j(l)})`),/permission denied/);
 console.log('PASS POS confirmed quote: real POS + M6 bodies, 49/50/51, opt-in legacy guard, price rollback, snapshot, concurrent replay, cross-brand/owner rejection and synthetic shipping context/expiry checks. Synthetic product projection; no Stripe or carrier.');
}finally{if(started)await run(['stop','--time','1',name]);}
