-- Run after store_online_finance_dates_v1_preview_rollback.sql inside the
-- same transaction, with the installed RPC, then ROLLBACK; test data only.
do $$
declare a uuid; b uuid; la uuid; lb uuid; lb2 uuid:=gen_random_uuid();
 qa uuid:=gen_random_uuid(); qb uuid:=gen_random_uuid(); qc uuid:=gen_random_uuid();
 oa uuid:=gen_random_uuid(); ob uuid:=gen_random_uuid(); oc uuid:=gen_random_uuid(); r jsonb;
begin
 select id into a from brands where slug='fixture-finance-dates-alpha';
 select id into b from brands where slug='fixture-finance-dates-beta';
 select id into la from pos_locations where brand_slug='fixture-finance-dates-alpha';
 select id into lb from pos_locations where brand_slug='fixture-finance-dates-beta';
 insert into pos_locations(id,brand_id,brand_slug,name,code,timezone,currency)
  values(lb2,b::text,'fixture-finance-dates-beta','Fixture MX 2','MX2','America/Mexico_City','MXN');
 insert into store_shipping_quotes(id,brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at) values
  (qa,a,repeat('a',64),repeat('a',64),la,'USD',200,'FIXTURE','SYNTHETIC-A',now()-interval '1 minute',now()+interval '1 hour'),
  (qb,b,repeat('b',64),repeat('b',64),lb,'MXN',400,'FIXTURE','SYNTHETIC-B',now()-interval '1 minute',now()+interval '1 hour'),
  (qc,b,repeat('c',64),repeat('c',64),lb2,'MXN',600,'FIXTURE','SYNTHETIC-C',now()-interval '1 minute',now()+interval '1 hour');
 insert into store_orders(id,brand_id,location_id,owner_hash,attempt_id,request,contact,status,currency,subtotal_cents,shipping_cents,total_cents,shipping_quote_id,stripe_account_ref,expires_at,payment_method,paid_at) values
  (oa,a,la,repeat('a',64),gen_random_uuid(),'{}','{}','PAID','USD',1000,200,1200,qa,'acct_synthetic',now()+interval '1 hour','STRIPE','2026-03-08 12:00:00+00'),
  (ob,b,lb,repeat('b',64),gen_random_uuid(),'{}','{}','PAID','MXN',3000,400,3400,qb,'acct_synthetic',now()+interval '1 hour','STRIPE','2026-03-08 12:00:00+00'),
  (oc,b,lb2,repeat('c',64),gen_random_uuid(),'{}','{}','PAID','MXN',5000,600,5600,qc,'acct_synthetic',now()+interval '1 hour','STRIPE','2026-03-08 12:00:00+00');
 r:=store_online_finance_dates_v1('fixture-finance-dates-alpha','2026-03-08','2026-03-08',la);
 if jsonb_array_length(r->'orders')<>1 or (r->'orders'->0->>'orderId')::uuid<>oa then raise exception 'ALPHA_ROW_SCOPE_FAILED'; end if;
 r:=store_online_finance_dates_v1('fixture-finance-dates-beta','2026-03-08','2026-03-08',lb);
 if jsonb_array_length(r->'orders')<>1 or (r->'orders'->0->>'orderId')::uuid<>ob then raise exception 'BETA_LOCATION_ROW_SCOPE_FAILED'; end if;
 r:=store_online_finance_dates_v1('fixture-finance-dates-beta','2026-03-08','2026-03-08',null);
 if jsonb_array_length(r->'orders')<>2 or exists(select 1 from jsonb_array_elements(r->'orders') x where (x->>'orderId')::uuid not in (ob,oc)) then raise exception 'BETA_BRAND_ROW_SCOPE_FAILED'; end if;
 r:=store_online_finance_dates_v1('fixture-finance-dates-beta','2026-03-09','2026-03-09',null);
 if jsonb_array_length(r->'orders')<>0 then raise exception 'DATE_SCOPE_FAILED'; end if;
end $$;
