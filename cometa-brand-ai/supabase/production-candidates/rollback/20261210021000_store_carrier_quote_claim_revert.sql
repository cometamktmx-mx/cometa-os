-- REVIEW ONLY. Drain carrier-quote traffic and retain every order/quote row.
begin;
set local lock_timeout='3s';
do $$begin
 if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if;
end$$;
do $$begin raise exception 'PRODUCTION_CANDIDATE_NOT_RELEASED'; end$$;
lock table public.store_settings,public.store_shipping_quotes in access exclusive mode;
do $$begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_carrier_quote_claim_v1(text,text,text)')) is distinct from '4352db2c0be5f629a2010e9436586b6b' or to_regclass('public.store_carrier_quote_claim_v1_idx') is null then raise exception 'PRODUCTION_CARRIER_CLAIM_CHANGED';end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.store_carrier_quote_claim_v1(text,text,text)') and prosecdef and pg_get_userbyid(proowner)='postgres') then raise exception 'PRODUCTION_CARRIER_CLAIM_OWNER_CHANGED';end if;
 if (select pg_get_indexdef(indexrelid) from pg_index where indexrelid=to_regclass('public.store_carrier_quote_claim_v1_idx')) is distinct from 'CREATE INDEX store_carrier_quote_claim_v1_idx ON public.store_shipping_quotes USING btree (brand_id, verified_at, owner_hash) WHERE (provider = ''CARRIER_CLAIM_V1''::text)' then raise exception 'PRODUCTION_CARRIER_INDEX_CHANGED';end if;
 if exists(select 1 from public.store_shipping_quotes where provider='CARRIER_CLAIM_V1' and expires_at>clock_timestamp()) then raise exception 'PRODUCTION_CARRIER_CLAIMS_PENDING';end if;
 if has_function_privilege('anon','public.store_carrier_quote_claim_v1(text,text,text)','EXECUTE') or has_function_privilege('authenticated','public.store_carrier_quote_claim_v1(text,text,text)','EXECUTE') or not has_function_privilege('service_role','public.store_carrier_quote_claim_v1(text,text,text)','EXECUTE') then raise exception 'PRODUCTION_CARRIER_CLAIM_ACL_CHANGED';end if;
end$$;
drop function public.store_carrier_quote_claim_v1(text,text,text);
drop index public.store_carrier_quote_claim_v1_idx;
commit;
