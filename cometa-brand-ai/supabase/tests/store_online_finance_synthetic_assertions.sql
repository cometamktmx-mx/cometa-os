do $$
declare r jsonb; result jsonb; saved jsonb; denied boolean;
begin
 if not (select relrowsecurity from pg_class where oid='public.store_orders'::regclass)
   or not (select relrowsecurity from pg_class where oid='public.store_payment_events'::regclass)
 then raise exception 'existing RLS changed'; end if;
 if has_function_privilege('anon','public.store_online_finance_report_v1(text,timestamptz,timestamptz,uuid)','execute')
   or has_function_privilege('authenticated','public.store_record_stripe_refund_v1(text,uuid,text,bigint,text,text,text,text,bigint,text)','execute')
 then raise exception 'public execute allowed';end if;
 if not has_function_privilege('service_role','public.store_record_stripe_refund_v1(text,uuid,text,bigint,text,text,text,text,bigint,text)','execute')
 then raise exception 'service execute missing';end if;

 r:=public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null);
 if jsonb_array_length(r->'orders')<>1 or (r->'orders'->0->>'regularSubtotalCents')::numeric<>15000
   or (r->'orders'->0->>'discountCents')::numeric<>2000
   or (r->'orders'->0->>'subtotalCents')::numeric<>13000
   or (r->'orders'->0->>'shippingCents')::numeric<>2000
   or (r->'orders'->0->>'totalCents')::numeric<>15000
   or (r->'orders'->0->>'cashDrawerCents')::numeric<>0
   or (r->'orders'->0->>'confirmedRefundCents')::numeric<>0
   or (r->'orders'->0->>'refundDueCents')::numeric<>15000
 then raise exception 'incorrect online finance projection %',r;end if;
 if r::text like '%acct_fixture%' or r::text like '%pi_fixture%' then raise exception 'provider identifiers leaked';end if;
 update store_order_items set snapshot=jsonb_set(snapshot,'{discountCents}','1999'::jsonb) where id='40000000-0000-4000-8000-000000000001';
 r:=public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null);
 if (r->'orders'->0->>'priceBreakdownValid')::boolean is distinct from false
   or r->'orders'->0->'discountCents' is distinct from 'null'::jsonb then raise exception 'inconsistent explicit discount accepted';end if;
 update store_order_items set snapshot=jsonb_set(snapshot,'{discountCents}','2000'::jsonb) where id='40000000-0000-4000-8000-000000000001';
 r:=public.store_online_finance_report_v1('test-brand-b',to_timestamp(1699999999),to_timestamp(1700000100),null);
 if jsonb_array_length(r->'orders')<>1 or (r->'orders'->0->>'totalCents')::numeric<>5500 then raise exception 'brand leakage';end if;

 result:=public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture1',1700000001,'acct_fixtureA','pi_fixtureA','re_fixture1','pending',2000,'mxn');
 if result->>'status'<>'pending' then raise exception 'pending not recorded';end if;
 result:=public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture1',1700000001,'acct_fixtureA','pi_fixtureA','re_fixture1','pending',2000,'mxn');
 if (result->>'recorded')::boolean then raise exception 'event duplicate applied';end if;
 perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture2',1700000002,'acct_fixtureA','pi_fixtureA','re_fixture1','succeeded',2000,'MXN');
 perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture3',1700000001,'acct_fixtureA','pi_fixtureA','re_fixture1','pending',2000,'MXN');
 perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture4',1700000003,'acct_fixtureA','pi_fixtureA','re_fixture1','succeeded',2000,'MXN');
 perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture5',1700000004,'acct_fixtureA','pi_fixtureA','re_fixture2','pending',1000,'MXN');
 perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture6',1700000005,'acct_fixtureA','pi_fixtureA','re_fixture2','failed',1000,'MXN');
 perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture7',1700000006,'acct_fixtureA','pi_fixtureA','re_fixture3','succeeded',1000,'MXN');
 r:=public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null);
 if (r->'orders'->0->>'confirmedRefundCents')::numeric<>3000
   or (r->'orders'->0->>'failedRefundCents')::numeric<>1000
   or (r->'orders'->0->>'refundDueCents')::numeric<>12000
   or jsonb_array_length(r->'confirmedRefunds')<>2 then raise exception 'partial refund aggregation incorrect %',r;end if;
 r:=public.store_online_finance_report_v1('test-brand-a',to_timestamp(1700000002),to_timestamp(1700000003),null);
 if jsonb_array_length(r->'confirmedRefunds')<>1 then raise exception 'repeat confirmation moved refund period';end if;
 -- Same-second conflicting status cannot be called a confirmed refund.
 perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture8',1700000006,'acct_fixtureA','pi_fixtureA','re_fixture3','failed',1000,'MXN');
 r:=public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null);
 if (r->'orders'->0->>'confirmedRefundCents')::numeric<>2000 or (r->'orders'->0->>'reviewRefundCents')::numeric<>1000 then raise exception 'conflict not flagged';end if;

 select finance_refunds_v1 into saved from store_orders where id='30000000-0000-4000-8000-000000000001';
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-b','30000000-0000-4000-8000-000000000001','evt_bad1',1700000010,'acct_fixtureA','pi_fixtureA','re_bad1','succeeded',100,'MXN');
 exception when others then denied:=true;end;if not denied then raise exception 'foreign brand accepted';end if;
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_bad2',1700000010,'acct_fixtureB','pi_fixtureA','re_bad1','succeeded',100,'MXN');
 exception when others then denied:=true;end;if not denied then raise exception 'foreign account accepted';end if;
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_bad3',1700000010,'acct_fixtureA','pi_fixtureA','re_bad1','succeeded',15001,'MXN');
 exception when others then denied:=true;end;if not denied then raise exception 'excessive refund accepted';end if;
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_bad4',1700000010,'acct_fixtureA','pi_wrong','re_bad1','succeeded',100,'MXN');
 exception when others then denied:=true;end;if not denied then raise exception 'wrong intent accepted';end if;
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_bad5',1700000010,'acct_fixtureA','pi_fixtureA','re_bad1','succeeded',100,'USD');
 exception when others then denied:=true;end;if not denied then raise exception 'wrong currency accepted';end if;
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_bad6',1700000010,'acct_fixtureA','pi_fixtureA','re_bad1','succeeded',13001,'MXN');
 exception when others then denied:=true;end;if not denied then raise exception 'aggregate over-refund accepted';end if;
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_bad7',1700000010,'acct_fixtureA','pi_fixtureA','re_bad1',null,100,'MXN');
 exception when others then denied:=true;end;if not denied then raise exception 'null refund status accepted';end if;
 denied:=false;begin
  perform public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000001','evt_fixture1',1700000001,'acct_fixtureA','pi_fixtureA','re_fixture1','pending',1000,'MXN');
 exception when others then denied:=true;end;if not denied then raise exception 'event collision accepted';end if;
 if (select finance_refunds_v1 from store_orders where id='30000000-0000-4000-8000-000000000001') is distinct from saved then raise exception 'failed request mutated state';end if;
 if (select count(*) from pos_inventory_movements)<>0 then raise exception 'finance changed inventory';end if;
 update store_order_items set snapshot='{}'::jsonb where id='40000000-0000-4000-8000-000000000002';
 r:=public.store_online_finance_report_v1('test-brand-b',to_timestamp(1699999999),to_timestamp(1700000100),null);
 if (r->'orders'->0->>'priceBreakdownValid')::boolean is distinct from false
   or r->'orders'->0->'discountCents' is distinct from 'null'::jsonb then raise exception 'unknown discount presented as zero';end if;
end $$;
set role anon;
do $$ declare rejected boolean:=false;begin
 begin
  perform public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null);
 exception when insufficient_privilege then rejected:=true;end;
 if not rejected then raise exception 'anonymous report executed';end if;
end $$;
reset role;
set role service_role;
select public.store_online_finance_report_v1('test-brand-a',to_timestamp(1699999999),to_timestamp(1700000100),null)->>'channel' as service_role_channel;
reset role;
select 'PASS online finance: RLS and grants, separate cash, prices, other brand, idempotency, partial/out-of-order/refund conflict and no inventory mutation' as result;
