-- Preview-only ledger reconciliation after the claim DDL committed but the
-- migration ledger rejected a same-second version. This does not repeat DDL.
do $$
declare f oid; idx text;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
   or current_user <> 'postgres' then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED'; end if;
 f:=to_regprocedure('public.store_carrier_quote_claim_v1(text,text,text)');
 if f is null or (select md5(prosrc) from pg_proc where oid=f) is distinct from '4352db2c0be5f629a2010e9436586b6b'
   or not (select prosecdef and proconfig @> array['search_path=public'] from pg_proc where oid=f)
   or has_function_privilege('anon',f,'execute') or has_function_privilege('authenticated',f,'execute')
   or not has_function_privilege('service_role',f,'execute') then raise exception 'CLAIM_FUNCTION_MISMATCH'; end if;
 idx:=pg_get_indexdef(to_regclass('public.store_carrier_quote_claim_v1_idx'));
 if idx is distinct from 'CREATE INDEX store_carrier_quote_claim_v1_idx ON public.store_shipping_quotes USING btree (brand_id, verified_at, owner_hash) WHERE (provider = ''CARRIER_CLAIM_V1''::text)'
   then raise exception 'CLAIM_INDEX_MISMATCH'; end if;
end $$;
