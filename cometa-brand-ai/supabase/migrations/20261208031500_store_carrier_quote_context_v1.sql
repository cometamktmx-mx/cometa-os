begin;
-- Adds no policies or RLS changes. Public settings never include this column.
alter table public.store_settings add column carrier_context jsonb;
alter table public.store_shipping_quotes add column quote_metadata jsonb;

-- The actor is authorized again inside the database. The calling POS API
-- must additionally enforce its existing session/operator/settings checks.
create function public.store_carrier_context_save_v1(
 p_brand text,p_actor uuid,p_revision integer,p_context jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare b brands%rowtype;s store_settings%rowtype;o jsonb;v jsonb;k text;next_context jsonb;
begin
 select * into b from brands where slug=p_brand for share;
 if b.id is null then raise exception 'POS_WEB_DENIED';end if;
 perform store_actor_m7(b.id,p_actor);
 select * into s from store_settings where brand_id=b.id for update;
 if s.brand_id is null or p_revision is null or p_revision<>coalesce((s.carrier_context->>'revision')::integer,0) then raise exception 'POS_WEB_CONFLICT';end if;
 if jsonb_typeof(p_context) is distinct from 'object' or octet_length(p_context::text)>60000
  or (select count(*) from jsonb_object_keys(p_context))<>4
  or not p_context ?& array['locationId','origin','profiles','packingMode']
  or p_context->>'packingMode' is distinct from 'per-product'
  or p_context->>'locationId' is distinct from s.document->>'locationId'
  or jsonb_typeof(p_context->'origin') is distinct from 'object'
  or jsonb_typeof(p_context->'profiles') is distinct from 'array'
  or jsonb_array_length(p_context->'profiles') not between 1 and 100 then raise exception 'POS_VALIDATION_ERROR';end if;
 if not exists(select 1 from pos_locations where id=(p_context->>'locationId')::uuid and brand_slug=b.slug and active and currency=s.document->>'currency') then raise exception 'POS_VALIDATION_ERROR';end if;
 o:=p_context->'origin';
 if (select count(*) from jsonb_object_keys(o))<>5 or not o ?& array['countryCode','postalCode','state','city','district']
  or coalesce(o->>'countryCode','') !~ '^[A-Z]{2}$' then raise exception 'POS_VALIDATION_ERROR';end if;
 foreach k in array array['postalCode','state','city','district'] loop
  if jsonb_typeof(o->k) is distinct from 'string' or length(btrim(o->>k)) not between 1 and 160
   or o->>k<>btrim(o->>k) or o->>k ~ '[[:cntrl:]]' then raise exception 'POS_VALIDATION_ERROR';end if;
 end loop;
 for v in select value from jsonb_array_elements(p_context->'profiles') loop
  if jsonb_typeof(v) is distinct from 'object' or (select count(*) from jsonb_object_keys(v))<>7
   or not v ?& array['productId','maxPieces','unitWeightGrams','packagingWeightGrams','lengthMm','widthMm','heightMm']
   or coalesce(v->>'productId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or not exists(select 1 from pos_products where id=(v->>'productId')::uuid and brand_slug=b.slug and brand_id=b.id::text)
   then raise exception 'POS_VALIDATION_ERROR';end if;
  foreach k in array array['maxPieces','unitWeightGrams','packagingWeightGrams','lengthMm','widthMm','heightMm'] loop
   if jsonb_typeof(v->k) is distinct from 'number' or coalesce(v->>k,'') !~ '^[0-9]{1,7}$'
    or (v->>k)::numeric>1000000 or ((v->>k)::numeric=0 and k<>'packagingWeightGrams')
    or (k='maxPieces' and (v->>k)::numeric>99) then raise exception 'POS_VALIDATION_ERROR';end if;
  end loop;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_context->'profiles') x group by x->>'productId' having count(*)>1) then raise exception 'POS_VALIDATION_ERROR';end if;
 next_context:=p_context||jsonb_build_object('revision',p_revision+1);
 update store_settings set carrier_context=next_context,updated_by=p_actor,updated_at=clock_timestamp() where brand_id=b.id;
 return jsonb_build_object('revision',p_revision+1,'context',next_context);
end $$;

-- Server-only read: the origin is operational data, not public settings.
create function public.store_carrier_context_get_v1(p_brand text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare b brands%rowtype;s store_settings%rowtype;
begin
 select * into b from brands where slug=p_brand and status='active';
 select * into s from store_settings where brand_id=b.id;
 if b.id is null or s.brand_id is null or s.document->>'status'<>'OPEN' or s.carrier_context is null
  or s.carrier_context->>'locationId' is distinct from s.document->>'locationId'
  or not exists(select 1 from pos_locations where id=(s.document->>'locationId')::uuid and brand_slug=b.slug and active and currency=s.document->>'currency')
  then raise exception 'STORE_CARRIER_CONTEXT_UNAVAILABLE';end if;
 return jsonb_build_object('context',s.carrier_context,'settingsRevision',s.revision,
  'currency',s.document->>'currency','contextFingerprint',encode(extensions.digest(s.carrier_context::text,'sha256'),'hex'));
end $$;

-- Only the trusted server may register validated carrier responses. This is
-- not a provider authenticity check; it must never be exposed to the browser.
create function public.store_shipping_quote_register_v1(
 p_brand text,p_owner text,p_hash text,p_delivery text,p_context_fingerprint text,p_options jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare b brands%rowtype;s store_settings%rowtype;q store_shipping_quotes%rowtype;
 o jsonb;out_rows jsonb:='[]';context_hash text;amount bigint;now_at timestamptz;provider_expiry timestamptz;
begin
 if coalesce(p_owner,'') !~ '^[0-9a-f]{64}$' or coalesce(p_hash,'') !~ '^[0-9a-f]{64}$'
  or p_delivery is null or p_delivery not in ('SHIPPING','PICKUP') then raise exception 'STORE_VALIDATION_ERROR';end if;
 select * into b from brands where slug=p_brand and status='active' for share;
 if b.id is null then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 select * into s from store_settings where brand_id=b.id for share;
 if s.brand_id is null or s.document->>'status'<>'OPEN' or s.document->>'currency' not in ('MXN','USD','EUR')
  or not exists(select 1 from store_checkout_configuration c join pos_locations l on l.id=c.location_id and l.brand_slug=b.slug
   where c.brand_id=b.id and l.active and c.location_id=(s.document->>'locationId')::uuid and c.currency=s.document->>'currency')
  then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 now_at:=clock_timestamp();
 if p_delivery='PICKUP' then
  if not coalesce((s.document->'pickup'->>'enabled')::boolean,false) then raise exception 'STORE_SHIPPING_REQUIRED';end if;
  insert into store_shipping_quotes(brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at,quote_metadata)
  values(b.id,p_owner,p_hash,(s.document->>'locationId')::uuid,s.document->>'currency',0,'PICKUP','PICKUP',now_at,now_at+interval '10 minutes',
   jsonb_build_object('version',1,'delivery','PICKUP','settingsRevision',s.revision))
  returning * into q;
  return jsonb_build_array(jsonb_build_object('id',q.id,'currency',q.currency,'amountCents',0,'expiresAt',q.expires_at));
 end if;
 if not coalesce((s.document->'shipping'->>'enabled')::boolean,false) or s.carrier_context is null
  or s.carrier_context->>'locationId' is distinct from s.document->>'locationId' then raise exception 'STORE_CARRIER_CONTEXT_UNAVAILABLE';end if;
 context_hash:=encode(extensions.digest(s.carrier_context::text,'sha256'),'hex');
 if coalesce(p_context_fingerprint,'') !~ '^[0-9a-f]{64}$' or p_context_fingerprint<>context_hash then raise exception 'STORE_CARRIER_CONTEXT_CHANGED';end if;
 if jsonb_typeof(p_options) is distinct from 'array' or jsonb_array_length(p_options) not between 1 and 100 then raise exception 'STORE_CARRIER_QUOTE_UNAVAILABLE';end if;
 if exists(select 1 from jsonb_array_elements(p_options) x group by x->>'providerRateId' having count(*)>1) then raise exception 'STORE_CARRIER_QUOTE_UNAVAILABLE';end if;
 for o in select value from jsonb_array_elements(p_options) loop
  if jsonb_typeof(o) is distinct from 'object' or (select count(*) from jsonb_object_keys(o))<>9
   or not o ?& array['providerQuoteId','providerRateId','carrier','serviceCode','serviceName','etaDays','amountCents','originVerificationRequired','providerExpiresAt']
   or coalesce(o->>'providerQuoteId','') !~ '^[A-Za-z0-9_-]{1,160}$' or coalesce(o->>'providerRateId','') !~ '^[A-Za-z0-9_-]{1,160}$'
   or jsonb_typeof(o->'originVerificationRequired') is distinct from 'boolean' or (o->>'originVerificationRequired')::boolean
   or jsonb_typeof(o->'etaDays') is distinct from 'number' or coalesce(o->>'etaDays','') !~ '^[0-9]{1,3}$' or (o->>'etaDays')::integer>365
   or jsonb_typeof(o->'amountCents') is distinct from 'number' or coalesce(o->>'amountCents','') !~ '^[0-9]{1,12}$'
   or (o->>'amountCents')::bigint<=0 then raise exception 'STORE_CARRIER_QUOTE_UNAVAILABLE';end if;
  if jsonb_typeof(o->'providerExpiresAt') is distinct from 'string'
   or coalesce(o->>'providerExpiresAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?Z$'
   then raise exception 'STORE_CARRIER_QUOTE_UNAVAILABLE';end if;
  provider_expiry:=(o->>'providerExpiresAt')::timestamptz;
  if provider_expiry<=now_at then raise exception 'STORE_CARRIER_QUOTE_UNAVAILABLE';end if;
  if jsonb_typeof(o->'carrier') is distinct from 'string' or length(btrim(o->>'carrier')) not between 1 and 160
   or jsonb_typeof(o->'serviceCode') is distinct from 'string' or length(btrim(o->>'serviceCode')) not between 1 and 160
   or jsonb_typeof(o->'serviceName') is distinct from 'string' or length(btrim(o->>'serviceName')) not between 1 and 160
   or o->>'carrier' ~ '[[:cntrl:]]' or o->>'serviceCode' ~ '[[:cntrl:]]' or o->>'serviceName' ~ '[[:cntrl:]]'
   then raise exception 'STORE_CARRIER_QUOTE_UNAVAILABLE';end if;
  amount:=(o->>'amountCents')::bigint;
  insert into store_shipping_quotes(brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at,quote_metadata)
  values(b.id,p_owner,p_hash,(s.document->>'locationId')::uuid,s.document->>'currency',amount,'SKYDROPX',o->>'providerRateId',now_at,least(provider_expiry,now_at+interval '10 minutes'),
   jsonb_build_object('version',1,'delivery','SHIPPING','settingsRevision',s.revision,'contextFingerprint',context_hash,
    'providerQuoteId',o->>'providerQuoteId','providerRateId',o->>'providerRateId','carrier',o->>'carrier','serviceCode',o->>'serviceCode',
    'serviceName',o->>'serviceName','etaDays',(o->>'etaDays')::integer,'originVerificationRequired',false,'providerExpiresAt',provider_expiry,
    'providerTotalCents',amount,'buyerChargeCents',amount,'merchantSubsidyCents',0,'promotionVersion',null))
  returning * into q;
  out_rows:=out_rows||jsonb_build_array(jsonb_build_object('id',q.id,'carrierName',o->>'carrier','serviceName',o->>'serviceName',
   'currency',q.currency,'amountCents',amount,'providerCostCents',amount,'merchantSubsidyCents',0,'promotionVersion',null,
   'originVerificationRequired',false,'deliveryDays',(o->>'etaDays')::integer,'expiresAt',q.expires_at));
 end loop;
 return out_rows;
end $$;

revoke all on function public.store_carrier_context_save_v1(text,uuid,integer,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.store_carrier_context_get_v1(text) from public,anon,authenticated,service_role;
revoke all on function public.store_shipping_quote_register_v1(text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.store_carrier_context_save_v1(text,uuid,integer,jsonb) to service_role;
grant execute on function public.store_carrier_context_get_v1(text) to service_role;
grant execute on function public.store_shipping_quote_register_v1(text,text,text,text,text,jsonb) to service_role;
commit;
