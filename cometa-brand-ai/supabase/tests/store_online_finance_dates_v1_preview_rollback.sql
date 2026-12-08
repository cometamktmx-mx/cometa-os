-- Execute only after preflight in ephmrsjnpkcgddulvckj, inside a transaction
-- followed by ROLLBACK. The first rehearsal staged the exact 20261208042421
-- body without its BEGIN/COMMIT; the second used the already installed RPC.
-- The assertions deliberately create only synthetic, transaction-local brands.
do $$ declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); la uuid:=gen_random_uuid(); lb uuid:=gen_random_uuid(); r jsonb;
begin
 insert into public.brands(id,slug,name) values(a,'fixture-finance-dates-alpha','Fixture dates alpha'),(b,'fixture-finance-dates-beta','Fixture dates beta');
 insert into public.pos_locations(id,brand_id,brand_slug,name,code,timezone,currency) values
  (la,a::text,'fixture-finance-dates-alpha','Fixture NY','NY','America/New_York','USD'),
  (lb,b::text,'fixture-finance-dates-beta','Fixture MX','MX','America/Mexico_City','MXN');
 r:=public.store_online_finance_dates_v1('fixture-finance-dates-alpha','2026-03-08','2026-03-08',la);
 if (r->>'from')::timestamptz<>'2026-03-08 05:00:00+00'::timestamptz or (r->>'to')::timestamptz<>'2026-03-09 04:00:00+00'::timestamptz or r->>'timezone'<>'America/New_York' or r->>'channel'<>'ONLINE' or r->'orders'<>'[]'::jsonb or r->'confirmedRefunds'<>'[]'::jsonb then raise exception 'DST_BOUNDARY_OR_SCOPE_FAILED'; end if;
 r:=public.store_online_finance_dates_v1('fixture-finance-dates-beta','2026-03-08','2026-03-08',lb);
 if (r->>'from')::timestamptz<>'2026-03-08 06:00:00+00'::timestamptz or (r->>'to')::timestamptz<>'2026-03-09 06:00:00+00'::timestamptz or r->>'timezone'<>'America/Mexico_City' or r->'orders'<>'[]'::jsonb then raise exception 'MX_BOUNDARY_OR_SCOPE_FAILED'; end if;
 begin perform public.store_online_finance_dates_v1('fixture-finance-dates-beta','2026-03-08','2026-03-08',la); raise exception 'FOREIGN_LOCATION_ACCEPTED'; exception when raise_exception then if sqlerrm<>'POS_LOCATION_INVALID' then raise; end if; end;
 begin perform public.store_online_finance_dates_v1('fixture-finance-dates-absent','2026-03-08','2026-03-08',lb); raise exception 'OTHER_BRAND_ACCEPTED'; exception when raise_exception then if sqlerrm<>'POS_LOCATION_INVALID' then raise; end if; end;
 begin perform public.store_online_finance_dates_v1('fixture-finance-dates-beta','2026-03-09','2026-03-08',lb); raise exception 'INVERTED_RANGE_ACCEPTED'; exception when raise_exception then if sqlerrm<>'POS_REPORTS_INVALID_RANGE' then raise; end if; end;
 begin perform public.store_online_finance_dates_v1('fixture-finance-dates-beta','2024-01-01','2026-03-08',lb); raise exception 'LONG_RANGE_ACCEPTED'; exception when raise_exception then if sqlerrm<>'POS_REPORTS_INVALID_RANGE' then raise; end if; end;
 if has_function_privilege('anon','public.store_online_finance_dates_v1(text,date,date,uuid)','execute') or has_function_privilege('authenticated','public.store_online_finance_dates_v1(text,date,date,uuid)','execute') or not has_function_privilege('service_role','public.store_online_finance_dates_v1(text,date,date,uuid)','execute') then raise exception 'BAD_ACL'; end if;
end $$;
