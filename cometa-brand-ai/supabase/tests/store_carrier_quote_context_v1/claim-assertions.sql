set timezone='UTC';
update store_settings set document='{"locationId":"44444444-4444-4444-8444-444444444444","currency":"MXN","status":"OPEN","shipping":{"enabled":true},"pickup":{"enabled":true}}' where brand_id='22222222-2222-4222-8222-222222222222';
select store_carrier_context_save_v1('fixture-b','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'{"locationId":"44444444-4444-4444-8444-444444444444","packingMode":"per-product","origin":{"countryCode":"MX","postalCode":"02000","state":"synthetic","city":"synthetic","district":"synthetic"},"profiles":[{"productId":"66666666-6666-4666-8666-666666666666","maxPieces":5,"unitWeightGrams":100,"packagingWeightGrams":20,"lengthMm":100,"widthMm":100,"heightMm":100}]}') is not null as configured;
do $$declare rejected bool:=false; attached uuid; removed uuid; begin
 if has_function_privilege('anon','public.store_carrier_quote_claim_v1(text,text,text)','execute')
  or has_function_privilege('authenticated','public.store_carrier_quote_claim_v1(text,text,text)','execute')
  or not has_function_privilege('service_role','public.store_carrier_quote_claim_v1(text,text,text)','execute')
  or not (select relrowsecurity from pg_class where oid='public.store_shipping_quotes'::regclass) then raise exception 'claim ACL/RLS changed';end if;
 for n in 1..5 loop perform store_carrier_quote_claim_v1('fixture-a',repeat('d',64),repeat('b',64));end loop;
 begin perform store_carrier_quote_claim_v1('fixture-a',repeat('d',64),repeat('b',64));exception when others then if sqlerrm like '%STORE_CARRIER_RATE_LIMITED%' then rejected:=true;else raise;end if;end;
 if not rejected then raise exception 'sixth claim allowed';end if;
 perform store_carrier_quote_claim_v1('fixture-b',repeat('d',64),repeat('b',64));
 if (select count(*) from store_shipping_quotes where brand_id='22222222-2222-4222-8222-222222222222' and owner_hash=repeat('d',64) and provider='CARRIER_CLAIM_V1')<>1 then raise exception 'cross brand rate limit';end if;
 insert into store_shipping_quotes(brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at)
 values('11111111-1111-4111-8111-111111111111',repeat('e',64),repeat('b',64),'33333333-3333-4333-8333-333333333333','MXN',0,'CARRIER_CLAIM_V1','INTERNAL_RATE_LIMIT',clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour') returning id into attached;
 insert into store_orders(shipping_quote_id) values(attached);
 insert into store_shipping_quotes(brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at)
 values('11111111-1111-4111-8111-111111111111',repeat('e',64),repeat('b',64),'33333333-3333-4333-8333-333333333333','MXN',0,'CARRIER_CLAIM_V1','INTERNAL_RATE_LIMIT',clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour') returning id into removed;
 perform store_carrier_quote_claim_v1('fixture-a',repeat('e',64),repeat('b',64));
 if not exists(select 1 from store_shipping_quotes where id=attached) or exists(select 1 from store_shipping_quotes where id=removed) then raise exception 'incorrect claim cleanup';end if;
 raise notice 'PASS claim limiter, brand isolation, ACL/RLS, linked claim preservation';
end$$;
