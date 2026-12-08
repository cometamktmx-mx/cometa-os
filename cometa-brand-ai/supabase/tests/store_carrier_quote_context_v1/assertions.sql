set timezone='UTC';
do $$declare context jsonb;result jsonb;option jsonb;digest text; old_document jsonb; row_count bigint; rejected bool; provider_expiry timestamptz; quote_expiry timestamptz; quote_verified timestamptz; begin
 if not (select relrowsecurity from pg_class where oid='public.store_settings'::regclass)
  or not (select relrowsecurity from pg_class where oid='public.store_shipping_quotes'::regclass) then raise exception 'RLS changed';end if;
 if has_function_privilege('anon','public.store_carrier_context_get_v1(text)','execute')
  or has_function_privilege('authenticated','public.store_carrier_context_get_v1(text)','execute')
  or not has_function_privilege('service_role','public.store_carrier_context_get_v1(text)','execute')
  or has_function_privilege('anon','public.store_carrier_context_save_v1(text,uuid,integer,jsonb)','execute')
  or has_function_privilege('authenticated','public.store_shipping_quote_register_v1(text,text,text,text,text,jsonb)','execute')
  or not has_function_privilege('service_role','public.store_shipping_quote_register_v1(text,text,text,text,text,jsonb)','execute') then raise exception 'bad ACL';end if;
 select document into old_document from store_settings where brand_id='11111111-1111-4111-8111-111111111111';
 context:='{"locationId":"33333333-3333-4333-8333-333333333333","packingMode":"per-product","origin":{"countryCode":"MX","postalCode":"01000","state":"synthetic","city":"synthetic","district":"synthetic"},"profiles":[{"productId":"55555555-5555-4555-8555-555555555555","maxPieces":5,"unitWeightGrams":100,"packagingWeightGrams":20,"lengthMm":100,"widthMm":100,"heightMm":100}]}'::jsonb;
 result:=store_carrier_context_save_v1('fixture-a','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,context);
 if (result->>'revision')::int<>1 then raise exception 'bad first revision';end if;
 if (select document is distinct from old_document or revision<>1 from store_settings where brand_id='11111111-1111-4111-8111-111111111111') then raise exception 'existing settings document or revision changed';end if;
 result:=store_carrier_context_get_v1('fixture-a');
 if result->'context'->>'packingMode'<>'per-product' or length(result->>'contextFingerprint')<>64 then raise exception 'bad context getter';end if;
 rejected:=false;begin perform store_carrier_context_save_v1('fixture-a','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,context);exception when others then if sqlerrm like '%POS_WEB_CONFLICT%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'stale accepted';end if;
 rejected:=false;begin perform store_carrier_context_save_v1('fixture-a','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,context);exception when others then if sqlerrm like '%POS_WEB_DENIED%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'unauthorized accepted';end if;
 rejected:=false;begin perform store_carrier_context_save_v1('fixture-a','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,jsonb_set(context,'{profiles,0,productId}','"66666666-6666-4666-8666-666666666666"'));exception when others then if sqlerrm like '%POS_VALIDATION_ERROR%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'foreign product accepted';end if;
 select encode(extensions.digest(carrier_context::text,'sha256'),'hex') into digest from store_settings where brand_id='11111111-1111-4111-8111-111111111111';
 provider_expiry:=date_trunc('second',clock_timestamp()+interval '2 minutes');
 option:=jsonb_build_array(jsonb_build_object('providerQuoteId','q_synth','providerRateId','r_synth','carrier','Fixture','serviceCode','STD','serviceName','Synthetic','etaDays',2,'amountCents',555,'originVerificationRequired',false,'providerExpiresAt',to_char(provider_expiry,'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
 result:=store_shipping_quote_register_v1('fixture-a',repeat('a',64),repeat('b',64),'SHIPPING',digest,option);
 if jsonb_array_length(result)<>1 or (result->0->>'amountCents')::int<>555 then raise exception 'incorrect quote';end if;
 select expires_at,verified_at into quote_expiry,quote_verified from store_shipping_quotes where id=(result->0->>'id')::uuid;
 if quote_expiry<>provider_expiry or quote_expiry>quote_verified+interval '10 minutes' then raise exception 'provider expiry not honored';end if;
 provider_expiry:=date_trunc('second',clock_timestamp()+interval '20 minutes');
 option:=jsonb_set(option,'{0,providerExpiresAt}',to_jsonb(to_char(provider_expiry,'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
 result:=store_shipping_quote_register_v1('fixture-a',repeat('a',64),repeat('b',64),'SHIPPING',digest,option);
 select expires_at,verified_at into quote_expiry,quote_verified from store_shipping_quotes where id=(result->0->>'id')::uuid;
 if quote_expiry<>quote_verified+interval '10 minutes' or quote_expiry>=provider_expiry then raise exception '10 minute cap not honored';end if;
 rejected:=false;begin perform store_shipping_quote_register_v1('fixture-a',repeat('a',64),repeat('b',64),'SHIPPING',digest,jsonb_set(option,'{0,providerExpiresAt}',to_jsonb(to_char(clock_timestamp()-interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"'))));exception when others then if sqlerrm like '%STORE_CARRIER_QUOTE_UNAVAILABLE%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'expired quote accepted';end if;
 rejected:=false;begin perform store_shipping_quote_register_v1('fixture-a',repeat('a',64),repeat('b',64),'SHIPPING',digest,jsonb_build_array((option->0)-'providerExpiresAt'));exception when others then if sqlerrm like '%STORE_CARRIER_QUOTE_UNAVAILABLE%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'missing expiry accepted';end if;
 select count(*) into row_count from store_shipping_quotes;
 rejected:=false;begin perform store_shipping_quote_register_v1('fixture-a',repeat('a',64),repeat('b',64),'SHIPPING',digest,option||jsonb_build_array(jsonb_set(option->0,'{providerRateId}','"other_synth"')-'providerExpiresAt'));exception when others then if sqlerrm like '%STORE_CARRIER_QUOTE_UNAVAILABLE%' then rejected:=true;else raise;end if;end;
 if not rejected or (select count(*) from store_shipping_quotes)<>row_count then raise exception 'partial batch registration';end if;
 rejected:=false;begin perform store_shipping_quote_register_v1('fixture-b',repeat('a',64),repeat('b',64),'SHIPPING',digest,option);exception when others then if sqlerrm like '%STORE_CONFIGURATION_REQUIRED%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'foreign brand accepted';end if;
 rejected:=false;begin perform store_shipping_quote_register_v1('fixture-a',repeat('a',64),repeat('b',64),'SHIPPING',repeat('c',64),option);exception when others then if sqlerrm like '%STORE_CARRIER_CONTEXT_CHANGED%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'wrong context accepted';end if;
 rejected:=false;begin perform store_shipping_quote_register_v1('fixture-a',repeat('a',64),repeat('b',64),null,digest,option);exception when others then if sqlerrm like '%STORE_VALIDATION_ERROR%' then rejected:=true;else raise;end if;end;if not rejected then raise exception 'null delivery accepted';end if;
 raise notice 'PASS context and quote guards';
end$$;
-- Legacy M7 positional inserts supply five columns; trailing new column must default.
insert into store_settings values('22222222-2222-4222-8222-222222222222',1,'{}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now());
do $$begin if (select carrier_context is not null from store_settings where brand_id='22222222-2222-4222-8222-222222222222') then raise exception 'legacy insert default';end if;raise notice 'PASS legacy positional insert';end$$;
