begin;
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
