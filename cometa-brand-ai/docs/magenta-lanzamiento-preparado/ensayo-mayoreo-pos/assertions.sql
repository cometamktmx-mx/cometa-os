-- Calls the production-definition POS quote on synthetic fixtures only.
do $$
declare q jsonb; a constant uuid:='30000000-0000-4000-8000-000000000001'; b constant uuid:='30000000-0000-4000-8000-000000000002';
 band constant uuid:='30000000-0000-4000-8000-000000000003'; c constant uuid:='30000000-0000-4000-8000-000000000004'; zeroitem constant uuid:='30000000-0000-4000-8000-000000000005'; otheritem constant uuid:='30000000-0000-4000-8000-000000000006';
 loc constant uuid:='10000000-0000-4000-8000-000000000001'; otherloc constant uuid:='10000000-0000-4000-8000-000000000002'; bad boolean:=false;
begin
 if md5(pg_get_functiondef('public.pos_retail_quote_v1(text,uuid,jsonb)'::regprocedure))<>'656574e8e8394eb0cbd7529849d778ff' or md5(pg_get_functiondef('public.pos_retail_quote_customer_v1(text,uuid,jsonb,uuid)'::regprocedure))<>'601ee365fcfae54b5a450abab2ac2236' then raise exception 'POS function definition differs from observed metadata';end if;
 q:=public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',a,'quantity',24),jsonb_build_object('variant_id',b,'quantity',25)));
 if (q->>'total')::numeric<>3675 or (q->>'discount_total')::numeric<>0 then raise exception '49 pieces failed: %',q;end if;
 q:=public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',a,'quantity',25),jsonb_build_object('variant_id',b,'quantity',25)));
 if (q->>'total')::numeric<>3250 or (q->>'discount_total')::numeric<>500 or exists(select 1 from jsonb_array_elements(q->'items') x where (x->>'unit_price')::numeric<>65) then raise exception '50 mixed variants failed: %',q;end if;
 q:=public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',a,'quantity',26),jsonb_build_object('variant_id',b,'quantity',25)));
 if (q->>'total')::numeric<>3315 or (q->>'discount_total')::numeric<>510 then raise exception '51 pieces failed: %',q;end if;
 q:=public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',a,'quantity',25),jsonb_build_object('variant_id',c,'quantity',25)));
 if (q->>'total')::numeric<>3750 or (q->>'discount_total')::numeric<>0 then raise exception 'mixed models must not qualify: %',q;end if;
 q:=public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',band,'quantity',50)));
 if (q->>'total')::numeric<>500 or (q->>'discount_total')::numeric<>250 or (q->'items'->0->>'unit_price')::numeric<>10 then raise exception 'override failed: %',q;end if;
 q:=public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',zeroitem,'quantity',50)));
 if (q->>'total')::numeric<>0 or (q->'items'->0->>'unit_price')::numeric<>0 then raise exception 'zero semantics failed: %',q;end if;
 q:=public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',a,'quantity',1)));
 if (q->'items'->0->>'unit_price')::numeric<>75 or q ? 'customer_factory_benefit' then raise exception 'guest inherited customer benefit: %',q;end if;
 q:=public.pos_retail_quote_customer_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',a,'quantity',1)),'40000000-0000-4000-8000-000000000001');
 if (q->'items'->0->>'unit_price')::numeric<>65 then raise exception 'fixture customer benefit not recognized: %',q;end if;
 q:=public.pos_retail_quote_v1('fixture-b',otherloc,jsonb_build_array(jsonb_build_object('variant_id',otheritem,'quantity',5)));
 if (q->'items'->0->>'unit_price')::numeric<>97 then raise exception 'other brand rule changed: %',q;end if;
 update public.pos_retail_rules set pricing_mode='factory_price' where brand_slug='fixture-b';
 insert into public.pos_factory_prices(brand_slug,product_id,variant_id,price) values('fixture-b','20000000-0000-4000-8000-000000000005',null,80);
 q:=public.pos_retail_quote_v1('fixture-b',otherloc,jsonb_build_array(jsonb_build_object('variant_id',otheritem,'quantity',5)));
 if (q->'items'->0->>'unit_price')::numeric<>80 then raise exception 'other brand factory price changed: %',q;end if;
 begin perform public.pos_retail_quote_v1('fixture-a',loc,jsonb_build_array(jsonb_build_object('variant_id',otheritem,'quantity',50)));exception when others then if SQLERRM like '%POS_PRODUCT_UNAVAILABLE%' then bad:=true;else raise;end if;end;
 if not bad then raise exception 'foreign variant accepted';end if;
 raise notice 'PASS synthetic production POS definition: 49/50/51, mixed variants, models separated, override, zero, guest, foreign brand';
end $$;
