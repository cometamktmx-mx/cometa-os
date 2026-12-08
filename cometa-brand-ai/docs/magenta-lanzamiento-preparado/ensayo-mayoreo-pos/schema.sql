-- Disposable synthetic database only. No real names, orders, stock or keys.
create table public.pos_locations(id uuid primary key,brand_slug text not null,active boolean not null,currency text not null,prices_include_tax boolean not null);
create table public.pos_products(id uuid primary key,brand_slug text not null,name text not null,tax_rate numeric not null,track_inventory boolean not null,active boolean not null,sellable boolean not null);
create table public.pos_product_variants(id uuid primary key,product_id uuid not null,brand_slug text not null,name text not null,sku text not null,active boolean not null,price numeric not null,unit_code text not null);
create table public.pos_retail_rules(brand_slug text primary key,wholesale_enabled boolean,minimum_pieces integer,grouping text,combine_variants boolean,pricing_mode text,per_piece_discount numeric,product_discounts jsonb,customer_benefit_exclusions jsonb);
create table public.pos_customers(id uuid primary key,brand_slug text,active boolean);
create table public.pos_customer_factory_benefits(customer_id uuid,brand_slug text,enabled boolean);
create table public.pos_factory_prices(brand_slug text,product_id uuid,variant_id uuid,price numeric);
create function public.pos_require_retail_profile_v1(text) returns void language plpgsql as $$begin if $1 not in ('fixture-a','fixture-b') then raise exception 'synthetic brand invalid';end if;end$$;
insert into public.pos_locations values ('10000000-0000-4000-8000-000000000001','fixture-a',true,'MXN',true),('10000000-0000-4000-8000-000000000002','fixture-b',true,'MXN',true);
insert into public.pos_products values
 ('20000000-0000-4000-8000-000000000001','fixture-a','Modelo A',0,true,true,true),
 ('20000000-0000-4000-8000-000000000002','fixture-a','Modelo B',0,true,true,true),
 ('20000000-0000-4000-8000-000000000003','fixture-a','Modelo C',0,true,true,true),
 ('20000000-0000-4000-8000-000000000004','fixture-a','Modelo cero',0,true,true,true),
 ('20000000-0000-4000-8000-000000000005','fixture-b','Otra marca',0,true,true,true);
insert into public.pos_product_variants values
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','fixture-a','A uno','A1',true,75,'piece'),
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','fixture-a','A dos','A2',true,75,'piece'),
 ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','fixture-a','B uno','B1',true,15,'piece'),
 ('30000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000003','fixture-a','C uno','C1',true,75,'piece'),
 ('30000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000004','fixture-a','Cero uno','Z1',true,8,'piece'),
 ('30000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000005','fixture-b','B otro','O1',true,100,'piece');
insert into public.pos_retail_rules values
 ('fixture-a',true,50,'product',true,'per_piece_discount',10,'{"20000000-0000-4000-8000-000000000002":5}'::jsonb,'[]'::jsonb),
 ('fixture-b',true,5,'product',true,'per_piece_discount',3,'{}'::jsonb,'[]'::jsonb);
insert into public.pos_customers values ('40000000-0000-4000-8000-000000000001','fixture-a',true);
insert into public.pos_customer_factory_benefits values ('40000000-0000-4000-8000-000000000001','fixture-a',true);
