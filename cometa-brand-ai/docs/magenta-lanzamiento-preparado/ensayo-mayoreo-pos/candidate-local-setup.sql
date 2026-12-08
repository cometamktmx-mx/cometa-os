-- Minimal disposable substitutes for pre-existing Preview tables. No real data.
create role anon; create role authenticated; create role service_role;
create table public.brands(id uuid primary key default gen_random_uuid(),slug text not null);
create table public.pos_business_profiles(brand_slug text,profile_code text);
create table public.pos_locations(id uuid primary key,brand_slug text not null,active boolean not null,currency text not null,prices_include_tax boolean not null);
create table public.pos_products(id uuid primary key,brand_slug text not null,name text not null,tax_rate numeric not null,track_inventory boolean not null,active boolean not null,sellable boolean not null);
create table public.pos_product_variants(id uuid primary key,product_id uuid not null,brand_slug text not null,name text not null,sku text not null,active boolean not null,price numeric not null,unit_code text not null);
create table public.pos_customers(id uuid primary key,brand_slug text,active boolean);
create table public.pos_staff(id uuid primary key);
insert into public.brands(slug) values ('magenta-preview'),('fixture-a'),('fixture-b');
insert into public.pos_business_profiles values ('fixture-a','retail'),('fixture-b','retail');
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
insert into public.pos_customers values ('40000000-0000-4000-8000-000000000001','fixture-a',true);
insert into public.pos_staff values ('50000000-0000-4000-8000-000000000001');
