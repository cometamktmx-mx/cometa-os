// Generate review-only production candidates from the already-tested Preview
// bodies. Never run these files without an explicit production approval,
// fresh schema/ledger review, backup and a rehearsed restoration. No network.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const dir='supabase/production-candidates';
const source='supabase/preview-only/migrations';
const expected={
 '20261208211500_store_pos_confirmed_quote_v1.sql':'f83101b89afb20af760effcc3bdb484830afc12aaed1542458f2084d8549d5c2',
 '20261208212000_store_carrier_quote_claim_v1.sql':'7707ca8fbde046cabca21c5e5b052101bcf185536310fbfd450ccc31d0decadc',
 '20261208213000_store_factory_product_info_v1.sql':'236214d8fb039da9a3c2b65e0da8e025cc03e5cde6d06318a79ccb3b2687fc60'
};
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=name=>{const b=readFileSync(join(source,name));if(sha(b)!==expected[name])throw Error('Preview source changed: '+name);return b.toString('utf8');};
const checks=[
 ['public.pos_retail_quote_v1(text,uuid,jsonb)','7ac4432b08f009d8efaecdcf7e8284a7'],
 ['public.store_web_location_m10(text)','b4f480552c71fbe9adbee78bff8ab679'],
 ['public.brand_storefront_product_m5(text,uuid)','0d6808b71788d1ae5fb0989db78e17c9'],
 ['public.store_cart_m6(text,jsonb)','112ab3224dba82f54e99606d4cde6bb6'],
 ['public.store_order_create_m6(text,text,uuid,jsonb,jsonb,uuid,text)','b6303bf03cb9701f50ea40ddbc048dcb'],
 ['public.store_quote_m7(text,text,jsonb,jsonb,text,text,text)','13e810e5fdd59940607b9697f9cde283'],
 ['public.store_carrier_context_get_v1(text)','79682bff20f27439163da4005b4048a2']
];
const shaSql=(sig,hash)=>`if (select md5(prosrc) from pg_proc where oid=to_regprocedure('${sig}')) is distinct from '${hash}' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: ${sig}';end if;`;
const identity=`if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if;`;
const prefix=(specific)=>`-- REVIEW CANDIDATE ONLY; requires explicit production approval.\n-- Stop on changed dependencies; never weaken these checks to force execution.\nbegin;\nset local lock_timeout='3s';\ndo $$begin ${identity} end$$;\ndo $$begin raise exception 'PRODUCTION_CANDIDATE_NOT_RELEASED'; end$$;\nlock table public.store_settings,public.store_orders,public.store_shipping_quotes in share row exclusive mode;\ndo $$begin\n ${identity}\n ${specific}\nend$$;\n`;
const expectedChecks=checks.map(([a,b])=>shaSql(a,b)).join('\n ');
const settingsSchema=`if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='carrier_context' and data_type='jsonb') or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_shipping_quotes' and column_name='quote_metadata' and data_type='jsonb') then raise exception 'PRODUCTION_CARRIER_SCHEMA_MISSING';end if;`;
const absent=(signature)=>`if to_regprocedure('${signature}') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: ${signature}';end if;`;
const body=(s)=>s.replace(/^begin;\s*/i,'').replace(/\s*commit;\s*$/i,'\n');
const emit=(name,text)=>writeFileSync(join(dir,name),text,{flag:'wx'});
const m1=read('20261208211500_store_pos_confirmed_quote_v1.sql');
const m2=read('20261208212000_store_carrier_quote_claim_v1.sql');
const m3=read('20261208213000_store_factory_product_info_v1.sql');
emit('20261210010000_store_pos_confirmed_quote_candidate.sql',prefix(`${expectedChecks}\n ${settingsSchema}\n if exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required') or exists(select 1 from pg_trigger where tgrelid='public.store_orders'::regclass and tgname='store_order_confirmed_guard_v1' and not tgisinternal) then raise exception 'PRODUCTION_CONFIRMED_GUARD_EXISTS';end if;\n ${[['public.store_order_confirmed_guard_v1()'],['public.store_request_hash_v1(jsonb,jsonb,text,text)'],['public.store_cart_pos_v1(text,jsonb)'],['public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)'],['public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)']].map(x=>absent(x[0])).join('\n ')}`)+body(m1)+'commit;\n');
emit('20261210011000_store_carrier_quote_claim_candidate.sql',prefix(`${settingsSchema}\n ${shaSql('public.store_carrier_context_get_v1(text)','79682bff20f27439163da4005b4048a2')}\n if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required' and data_type='boolean') or not exists(select 1 from pg_trigger where tgrelid='public.store_orders'::regclass and tgname='store_order_confirmed_guard_v1' and not tgisinternal) then raise exception 'PRODUCTION_CONFIRMED_GUARD_MISSING';end if;\n ${absent('public.store_carrier_quote_claim_v1(text,text,text)')}\n if to_regclass('public.store_carrier_quote_claim_v1_idx') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: claim_index';end if;`)+body(m2)+'commit;\n');
emit('20261210012000_store_factory_product_info_candidate.sql',prefix(`${expectedChecks}\n ${settingsSchema}\n if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required' and data_type='boolean') then raise exception 'PRODUCTION_CONFIRMED_GUARD_MISSING';end if;\n if exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='factory_product_info_enabled') then raise exception 'PRODUCTION_FACTORY_FLAG_EXISTS';end if;\n ${absent('public.store_factory_product_info_v1(text,uuid)')}`)+body(m3)+'commit;\n');
console.log('Generated three review-only candidates; no database connections were made.');
