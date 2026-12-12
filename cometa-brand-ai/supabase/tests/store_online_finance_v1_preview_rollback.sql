-- Execute only inside an explicit transaction after the exact candidate SQL.
-- All fixtures are new, synthetic, and rolled back; no payment provider is called.
do $$
declare
  bid uuid; loc uuid; prod uuid; variant uuid; quote_id uuid; ord uuid;
  other_id uuid; other_slug text := 'qa-finance-' || replace(gen_random_uuid()::text,'-','');
  suffix text := replace(gen_random_uuid()::text,'-','');
  owner text := repeat('a',64); ev1 text; ev2 text; refund_id text;
  account_id text; intent_id text; t bigint := extract(epoch from now())::bigint;
  v jsonb; report jsonb; rowdata jsonb; refundrow jsonb; rejected boolean;
begin
  select b.id,l.id into strict bid,loc from brands b join pos_locations l on l.brand_slug=b.slug
    where b.slug='magenta-preview' and l.active limit 1;
  select v.product_id,v.id into strict prod,variant from pos_product_variants v
    where v.brand_slug='magenta-preview' limit 1;
  ev1:='evt_Qa' || suffix || '1'; ev2:='evt_Qa' || suffix || '2';
  refund_id:='re_Qa' || suffix; account_id:='acct_Qa' || suffix; intent_id:='pi_Qa' || suffix;
  insert into brands(slug,name,status) values(other_slug,'QA temporary brand','active') returning id into other_id;
  insert into store_shipping_quotes(brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at)
    values(bid,owner,repeat('b',64),loc,'MXN',2000,'QA_SYNTHETIC',suffix,now(),now()+interval '30 minutes') returning id into quote_id;
  insert into store_orders(brand_id,location_id,owner_hash,attempt_id,request,contact,status,currency,subtotal_cents,shipping_cents,total_cents,shipping_quote_id,stripe_account_ref,payment_intent_id,paid_at,expires_at)
    values(bid,loc,owner,gen_random_uuid(),'{}','{}','PAID','MXN',6500,2000,8500,quote_id,account_id,intent_id,now(),now()+interval '30 minutes') returning id into ord;
  insert into store_order_items(order_id,product_id,variant_id,quantity,unit_cents,snapshot)
    values(ord,prod,variant,1,6500,'{"retailUnitCents":7500,"unitCents":6500,"totalCents":6500,"discountUnitCents":1000,"discountCents":1000}'::jsonb);
  v:=store_record_stripe_refund_v1('magenta-preview',ord,ev1,t,account_id,intent_id,refund_id,'pending',3000,'MXN');
  if v->>'recorded'<>'true' or v->>'status'<>'pending' then raise exception 'pending refund failed'; end if;
  v:=store_record_stripe_refund_v1('magenta-preview',ord,ev1,t,account_id,intent_id,refund_id,'pending',3000,'MXN');
  if v->>'recorded'<>'false' then raise exception 'duplicate event was not idempotent'; end if;
  v:=store_record_stripe_refund_v1('magenta-preview',ord,ev2,t+1,account_id,intent_id,refund_id,'succeeded',3000,'MXN');
  if v->>'recorded'<>'true' or v->>'status'<>'succeeded' then raise exception 'confirmed refund failed'; end if;
  v:=store_record_stripe_refund_v1('magenta-preview',ord,ev2,t+1,account_id,intent_id,refund_id,'succeeded',3000,'MXN');
  if v->>'recorded'<>'false' or (select count(*) from store_payment_events where order_id=ord)<>2 then raise exception 'duplicate confirmed refund'; end if;
  rejected:=false;
  begin perform store_record_stripe_refund_v1(other_slug,ord,'evt_QaForeign'||suffix,t,account_id,intent_id,refund_id,'succeeded',3000,'MXN');
  exception when others then if sqlerrm='STORE_ORDER_NOT_FOUND' then rejected:=true; else raise; end if; end;
  if not rejected then raise exception 'foreign brand refund accepted'; end if;
  rejected:=false;
  begin perform store_record_stripe_refund_v1('magenta-preview',ord,'evt_QaWrong'||suffix,t,'acct_Wrong',intent_id,refund_id,'succeeded',3000,'MXN');
  exception when others then if sqlerrm='STORE_REFUND_MISMATCH' then rejected:=true; else raise; end if; end;
  if not rejected then raise exception 'wrong Stripe account accepted'; end if;
  report:=store_online_finance_report_v1('magenta-preview',now()-interval '1 day',now()+interval '1 day',loc);
  select x into rowdata from jsonb_array_elements(report->'orders') x where x->>'orderId'=ord::text;
  if rowdata is null or (rowdata->>'regularSubtotalCents')::int<>7500 or (rowdata->>'discountCents')::int<>1000
     or (rowdata->>'subtotalCents')::int<>6500 or (rowdata->>'shippingCents')::int<>2000
     or (rowdata->>'totalCents')::int<>8500 or (rowdata->>'cashDrawerCents')::int<>0
     or (rowdata->>'confirmedRefundCents')::int<>3000 or rowdata->>'channel'<>'ONLINE'
     or rowdata->>'priceBreakdownValid'<>'true' then raise exception 'incorrect online report'; end if;
  select x into refundrow from jsonb_array_elements(report->'confirmedRefunds') x where x->>'orderId'=ord::text;
  if refundrow is null or (refundrow->>'amountCents')::int<>3000
     or (select count(*) from jsonb_array_elements(report->'confirmedRefunds') x where x->>'orderId'=ord::text)<>1
     then raise exception 'incorrect refund report'; end if;
  report:=store_online_finance_report_v1(other_slug,now()-interval '1 day',now()+interval '1 day',null);
  if jsonb_array_length(report->'orders')<>0 or jsonb_array_length(report->'confirmedRefunds')<>0 then raise exception 'cross-brand report leak'; end if;
  if has_function_privilege('anon','public.store_record_stripe_refund_v1(text,uuid,text,bigint,text,text,text,text,bigint,text)','execute')
     or has_function_privilege('authenticated','public.store_online_finance_report_v1(text,timestamptz,timestamptz,uuid)','execute')
     or not has_function_privilege('service_role','public.store_online_finance_report_v1(text,timestamptz,timestamptz,uuid)','execute')
     or not has_function_privilege('service_role','public.store_record_stripe_refund_v1(text,uuid,text,bigint,text,text,text,text,bigint,text)','execute')
     then raise exception 'unexpected function ACL'; end if;
  raise notice 'PASS: synthetic reporting, refund idempotence, brand isolation, ACL';
end $$;
