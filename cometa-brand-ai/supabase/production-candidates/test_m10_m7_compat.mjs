// Generate isolated synthetic fixtures using exact M7 bodies from the migration.
// Helper stubs simulate dependencies; this is not an end-to-end order test.
import {readFileSync,writeFileSync} from 'node:fs';
const source=readFileSync('supabase/migrations/20261014160000_store_operations_m7.sql','utf8');
const names=['store_settings_save_m7','store_quote_m7','store_order_create_m7'];
const defs=names.map(n=>{const m=source.match(new RegExp('create function public\\.'+n+'\\([\\s\\S]*?end \\$\\$;','gi'));if(m?.length!==1)throw Error(n);return m[0];}).join('\n');
const setup=`
create table brands(id uuid primary key,slug text,status text);
create table store_settings(brand_id uuid primary key,revision integer not null,document jsonb not null,updated_by uuid not null,updated_at timestamptz not null default now());
create table store_checkout_configuration(brand_id uuid primary key,location_id uuid,pricing_mode text,currency text,stripe_account_ref text,reviewed_at timestamptz,reviewed_by uuid);
create table pos_locations(id uuid primary key,brand_slug text,currency text,active boolean);
create table pos_products(id uuid primary key,brand_slug text);
create table pos_product_variants(id uuid primary key,product_id uuid,brand_slug text);
create table store_shipping_quotes(id uuid primary key default gen_random_uuid(),brand_id uuid,owner_hash text,request_hash text,location_id uuid,currency text,amount_cents bigint,provider text,provider_reference text,verified_at timestamptz,expires_at timestamptz);
create table store_orders(id uuid primary key default gen_random_uuid(),brand_id uuid,attempt_id uuid,owner_hash text,request jsonb,contact jsonb,delivery_method text,payment_method text,subtotal_cents bigint,total_cents bigint,delivery_snapshot jsonb);
create table store_order_items(order_id uuid,variant_id uuid,unit_cents bigint,snapshot jsonb);
create function store_actor_m7(uuid,uuid) returns void language plpgsql as $$ begin return;end $$;
create function store_cart_m7(text,jsonb) returns jsonb language sql as $$ select jsonb_build_object('items',jsonb_build_array(jsonb_build_object('variantId','20000000-0000-0000-0000-000000000001','unitCents',6500)),'subtotalCents',6500) $$;
create function store_order_create_m6(p_brand text,p_owner text,p_attempt uuid,p_lines jsonb,p_contact jsonb,p_quote uuid,p_hash text) returns store_orders language plpgsql as $$
declare o store_orders%rowtype;bid uuid;begin select id into bid from brands where slug=p_brand;
 insert into store_orders(brand_id,attempt_id,owner_hash,request,contact) values(bid,p_attempt,p_owner,jsonb_build_object('lines',p_lines),p_contact) returning * into o;
 insert into store_order_items(order_id,variant_id) values(o.id,'20000000-0000-0000-0000-000000000001');return o;end $$;
insert into brands values('00000000-0000-0000-0000-000000000001','magenta-fitwear','active'),('00000000-0000-0000-0000-000000000002','other-brand','active');
insert into pos_locations values('30000000-0000-0000-0000-000000000001','magenta-fitwear','MXN',true),('30000000-0000-0000-0000-000000000002','other-brand','MXN',true);
insert into pos_products values('10000000-0000-0000-0000-000000000001','magenta-fitwear');
insert into pos_product_variants values('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','magenta-fitwear');
`;
const tests=`
do $$ declare r record;begin
 for r in select * from (values ('store_settings_save_m7','31645065e2d22aef8aac2a275a2ae399'),('store_quote_m7','13e810e5fdd59940607b9697f9cde283'),('store_order_create_m7','28685d7adde2fb2b1387519ce6a86d06')) x(name,hash) loop
  if not exists(select 1 from pg_proc where proname=r.name and md5(prosrc)=r.hash) then raise exception 'M7 body differs from observed production: %',r.name; end if;
 end loop;end $$;
create function fixture_doc(l uuid) returns jsonb language sql as $$ select jsonb_build_object('status','OPEN','name','Fixture','currency','MXN','locationId',l,'shipping',jsonb_build_object('enabled',false),'pickup',jsonb_build_object('enabled',true),'payments',jsonb_build_object('stripe',true,'whatsapp',false),'recipients','[]'::jsonb,'tiers','[]'::jsonb) $$;
-- Exercise original five-column INSERT before adding the candidate field.
select store_settings_save_m7('magenta-fitwear','90000000-0000-0000-0000-000000000001',0,fixture_doc('30000000-0000-0000-0000-000000000001'),'acct_FixtureTest');
alter table store_settings add column location_m10_enabled boolean not null default false;
-- Exercise INSERT for a new brand and an ON CONFLICT UPDATE of an opted-in row.
select store_settings_save_m7('other-brand','90000000-0000-0000-0000-000000000001',0,fixture_doc('30000000-0000-0000-0000-000000000002'),'acct_FixtureTest');
update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';
select store_settings_save_m7('magenta-fitwear','90000000-0000-0000-0000-000000000001',1,fixture_doc('30000000-0000-0000-0000-000000000001'),'acct_FixtureTest');
do $$ declare q jsonb;o store_orders%rowtype;h text:=repeat('a',64);lines jsonb:=jsonb_build_array(jsonb_build_object('productId','10000000-0000-0000-0000-000000000001','variantId','20000000-0000-0000-0000-000000000001','quantity',1));begin
 if not (select location_m10_enabled and revision=2 from store_settings where brand_id='00000000-0000-0000-0000-000000000001') or (select location_m10_enabled from store_settings where brand_id='00000000-0000-0000-0000-000000000002') then raise exception 'INSERT/default or update changed flag';end if;
 q:=store_quote_m7('magenta-fitwear',h,lines,'{}','PICKUP','STRIPE',h);
 if q->>'totalCents'<>'6500' or q->>'shippingCents'<>'0' then raise exception 'M7 quote changed';end if;
 o:=store_order_create_m7('magenta-fitwear',h,'80000000-0000-0000-0000-000000000001',lines,'{}','PICKUP','STRIPE',h);
 if o.total_cents<>6500 or o.delivery_method<>'PICKUP' or o.delivery_snapshot->>'settingsRevision'<>'2' then raise exception 'M7 order rowtype changed';end if;
end $$;
select 'PASS: real M7 bodies match production hashes; settings INSERT/update, quote and order rowtypes work with added flag; dependencies simulated' as result;
`;
writeFileSync('/private/tmp/m10-m7-compat-synthetic.sql',setup+defs+tests,{flag:'w'});
