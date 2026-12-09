-- REVIEW CANDIDATE ONLY; requires explicit production approval.
-- Stop on changed dependencies; never weaken these checks to force execution.
begin;
set local lock_timeout='3s';
do $$begin if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if; end$$;
do $$begin raise exception 'PRODUCTION_CANDIDATE_NOT_RELEASED'; end$$;
lock table public.store_settings,public.store_orders,public.store_shipping_quotes in share row exclusive mode;
do $$begin
 if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if;
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='carrier_context' and data_type='jsonb') or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_shipping_quotes' and column_name='quote_metadata' and data_type='jsonb') then raise exception 'PRODUCTION_CARRIER_SCHEMA_MISSING';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_carrier_context_get_v1(text)')) is distinct from '79682bff20f27439163da4005b4048a2' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.store_carrier_context_get_v1(text)';end if;
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required' and data_type='boolean') or not exists(select 1 from pg_trigger where tgrelid='public.store_orders'::regclass and tgname='store_order_confirmed_guard_v1' and not tgisinternal) then raise exception 'PRODUCTION_CONFIRMED_GUARD_MISSING';end if;
 if to_regprocedure('public.store_carrier_quote_claim_v1(text,text,text)') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: public.store_carrier_quote_claim_v1(text,text,text)';end if;
 if to_regclass('public.store_carrier_quote_claim_v1_idx') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: claim_index';end if;
end$$;
-- Internal claim IDs must never reach the browser; the confirmed-order path
-- rejects this provider. Legacy M6 must be blocked before enabling the API.
create index store_carrier_quote_claim_v1_idx on public.store_shipping_quotes(brand_id,verified_at,owner_hash)
 where provider='CARRIER_CLAIM_V1';
create function public.store_carrier_quote_claim_v1(p_brand text,p_owner text,p_hash text)
returns void language plpgsql security definer set search_path=public as $$
declare b brands%rowtype;s store_settings%rowtype;now_at timestamptz;
begin
 if coalesce(p_owner,'') !~ '^[0-9a-f]{64}$' or coalesce(p_hash,'') !~ '^[0-9a-f]{64}$' then raise exception 'STORE_VALIDATION_ERROR';end if;
 select * into b from brands where slug=p_brand and status='active' for share;
 if b.id is null then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 select * into s from store_settings where brand_id=b.id for share;
 if s.brand_id is null or s.document->>'status'<>'OPEN' or s.carrier_context is null
  or s.carrier_context->>'locationId' is distinct from s.document->>'locationId'
  or not coalesce((s.document->'shipping'->>'enabled')::boolean,false)
  or not exists(select 1 from pos_locations where id=(s.document->>'locationId')::uuid and brand_slug=b.slug and active and currency=s.document->>'currency')
  then raise exception 'STORE_CARRIER_CONTEXT_UNAVAILABLE';end if;
 perform pg_advisory_xact_lock(hashtextextended('store:carrier:claim:'||b.id::text,0));
 now_at:=clock_timestamp();
 delete from store_shipping_quotes q where q.brand_id=b.id and q.provider='CARRIER_CLAIM_V1'
  and q.expires_at<now_at and not exists(select 1 from store_orders o where o.shipping_quote_id=q.id);
 if (select count(*) from store_shipping_quotes q where q.brand_id=b.id and q.provider='CARRIER_CLAIM_V1' and q.verified_at>now_at-interval '1 minute')>=100
  or (select count(*) from store_shipping_quotes q where q.brand_id=b.id and q.provider='CARRIER_CLAIM_V1' and q.owner_hash=p_owner and q.verified_at>now_at-interval '1 minute')>=5
  then raise exception 'STORE_CARRIER_RATE_LIMITED';end if;
 insert into store_shipping_quotes(brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at,quote_metadata)
 values(b.id,p_owner,p_hash,(s.document->>'locationId')::uuid,s.document->>'currency',0,'CARRIER_CLAIM_V1','INTERNAL_RATE_LIMIT',now_at,now_at+interval '10 minutes',jsonb_build_object('version',1,'delivery','CLAIM'));
end $$;
revoke all on function public.store_carrier_quote_claim_v1(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.store_carrier_quote_claim_v1(text,text,text) to service_role;
commit;
