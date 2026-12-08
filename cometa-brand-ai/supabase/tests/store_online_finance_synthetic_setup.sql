create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create table public.brands(id uuid primary key,slug text unique not null);
create table public.pos_locations(id uuid primary key,brand_slug text not null);
create table public.store_orders(
 id uuid primary key,brand_id uuid not null,location_id uuid not null,
 status text not null,payment_method text not null,currency text not null,
 subtotal_cents bigint not null,shipping_cents bigint not null,total_cents bigint not null,
 stripe_account_ref text not null,payment_intent_id text,stripe_session_id text,created_at timestamptz not null,
 paid_at timestamptz,refund_required boolean not null default false
);
create table public.store_order_items(
 id uuid primary key,order_id uuid not null,quantity integer not null,unit_cents bigint not null,snapshot jsonb not null
);
create table public.store_payment_events(
 event_id text primary key,order_id uuid not null,kind text not null,received_at timestamptz default now()
);
create table public.pos_inventory_movements(id uuid primary key);
alter table public.store_orders enable row level security;
alter table public.store_order_items enable row level security;
alter table public.store_payment_events enable row level security;
alter table public.pos_inventory_movements enable row level security;
revoke all on public.store_orders,public.store_order_items,public.store_payment_events,public.pos_inventory_movements from public,anon,authenticated,service_role;
grant select on public.store_orders,public.store_order_items to service_role;
insert into public.brands values
 ('10000000-0000-4000-8000-000000000001','test-brand-a'),
 ('10000000-0000-4000-8000-000000000002','test-brand-b');
insert into public.pos_locations values
 ('20000000-0000-4000-8000-000000000001','test-brand-a'),
 ('20000000-0000-4000-8000-000000000002','test-brand-b');
insert into public.store_orders(id,brand_id,location_id,status,payment_method,currency,subtotal_cents,shipping_cents,total_cents,stripe_account_ref,payment_intent_id,stripe_session_id,created_at,paid_at,refund_required) values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','PAID','STRIPE','MXN',13000,2000,15000,'acct_fixtureA','pi_fixtureA','cs_fixtureA',to_timestamp(1700000000),to_timestamp(1700000000),true),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','PAID','STRIPE','MXN',5000,500,5500,'acct_fixtureB','pi_fixtureB','cs_fixtureB',to_timestamp(1700000000),to_timestamp(1700000000),false),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','PAID','STRIPE','MXN',10000,0,10000,'acct_fixtureA','pi_fixtureRace','cs_fixtureRace',to_timestamp(1600000000),to_timestamp(1600000000),false);
insert into public.store_order_items values
 ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',2,6500,'{"retailUnitCents":7500,"unitCents":6500,"totalCents":13000,"discountUnitCents":1000,"discountCents":2000}'),
 ('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002',1,5000,'{"retailUnitCents":5000,"unitCents":5000,"totalCents":5000}');
