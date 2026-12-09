-- REVIEW CANDIDATE ONLY; requires explicit production approval.
-- Stop on changed dependencies; never weaken these checks to force execution.
begin;
set local lock_timeout='3s';
do $$begin if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if; end$$;
do $$begin raise exception 'PRODUCTION_CANDIDATE_NOT_RELEASED'; end$$;
lock table public.store_settings,public.store_orders,public.store_shipping_quotes in share row exclusive mode;
do $$begin
 if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.pos_retail_quote_v1(text,uuid,jsonb)')) is distinct from '7ac4432b08f009d8efaecdcf7e8284a7' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.pos_retail_quote_v1(text,uuid,jsonb)';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_web_location_m10(text)')) is distinct from 'b4f480552c71fbe9adbee78bff8ab679' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.store_web_location_m10(text)';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.brand_storefront_product_m5(text,uuid)')) is distinct from '0d6808b71788d1ae5fb0989db78e17c9' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.brand_storefront_product_m5(text,uuid)';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_cart_m6(text,jsonb)')) is distinct from '112ab3224dba82f54e99606d4cde6bb6' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.store_cart_m6(text,jsonb)';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_order_create_m6(text,text,uuid,jsonb,jsonb,uuid,text)')) is distinct from 'b6303bf03cb9701f50ea40ddbc048dcb' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.store_order_create_m6(text,text,uuid,jsonb,jsonb,uuid,text)';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_quote_m7(text,text,jsonb,jsonb,text,text,text)')) is distinct from '13e810e5fdd59940607b9697f9cde283' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.store_quote_m7(text,text,jsonb,jsonb,text,text,text)';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_carrier_context_get_v1(text)')) is distinct from '79682bff20f27439163da4005b4048a2' then raise exception 'PRODUCTION_DEPENDENCY_CHANGED: public.store_carrier_context_get_v1(text)';end if;
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='carrier_context' and data_type='jsonb') or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_shipping_quotes' and column_name='quote_metadata' and data_type='jsonb') then raise exception 'PRODUCTION_CARRIER_SCHEMA_MISSING';end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required') or exists(select 1 from pg_trigger where tgrelid='public.store_orders'::regclass and tgname='store_order_confirmed_guard_v1' and not tgisinternal) then raise exception 'PRODUCTION_CONFIRMED_GUARD_EXISTS';end if;
 if to_regprocedure('public.store_order_confirmed_guard_v1()') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: public.store_order_confirmed_guard_v1()';end if;
 if to_regprocedure('public.store_request_hash_v1(jsonb,jsonb,text,text)') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: public.store_request_hash_v1(jsonb,jsonb,text,text)';end if;
 if to_regprocedure('public.store_cart_pos_v1(text,jsonb)') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: public.store_cart_pos_v1(text,jsonb)';end if;
 if to_regprocedure('public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)';end if;
 if to_regprocedure('public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)';end if;
end$$;
-- Explicit POS guest pricing; no settings, documents, prices or inventory are
-- changed by this migration. Existing store_cart_m7/quote_m7 remain untouched.
-- Requires versioned POS retail dependencies and the carrier quote metadata
-- migration. Direct execution is limited to the trusted storefront service.
alter table public.store_settings add column confirmed_checkout_required boolean not null default false;

-- For an explicitly opted-in store, legacy M6/M7 order creation cannot bypass
-- the confirmed-quote entry point. This does not protect against a compromised
-- service role or another privileged routine intentionally setting the GUC.
create function public.store_order_confirmed_guard_v1() returns trigger
language plpgsql security definer set search_path=public as $$
declare required boolean; request_hash text; expected text;
begin
 select confirmed_checkout_required into required from store_settings where brand_id=new.brand_id for share;
 if coalesce(required,false) then
  select q.request_hash into request_hash from store_shipping_quotes q
   where q.id=new.shipping_quote_id and q.brand_id=new.brand_id and q.owner_hash=new.owner_hash;
  if request_hash is null then raise exception 'STORE_CONFIRMED_CHECKOUT_REQUIRED';end if;
  expected:=new.brand_id::text||':'||new.owner_hash||':'||new.attempt_id::text||':'||new.shipping_quote_id::text||':'||request_hash;
  if current_setting('cometa.confirmed_order',true) is distinct from expected then raise exception 'STORE_CONFIRMED_CHECKOUT_REQUIRED';end if;
 end if;
 return new;
end $$;
revoke all on function public.store_order_confirmed_guard_v1() from public,anon,authenticated,service_role;
create trigger store_order_confirmed_guard_v1 before insert on public.store_orders
for each row execute function public.store_order_confirmed_guard_v1();

-- One database-owned hash contract for address/cart/delivery/method. The
-- server requests it; the browser never supplies a trusted amount or hash.
create function public.store_request_hash_v1(p_lines jsonb,p_contact jsonb,p_delivery text,p_method text)
returns text language plpgsql security definer set search_path=public as $$
declare normalized jsonb; line jsonb;
begin
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100
  or octet_length(p_lines::text)>40000 or jsonb_typeof(p_contact) is distinct from 'object'
  or octet_length(p_contact::text)>16000 or p_delivery is null or p_delivery not in ('PICKUP','SHIPPING')
  or p_method is null or p_method not in ('STRIPE','WHATSAPP')
  then raise exception 'STORE_REQUEST_INVALID';end if;
 for line in select value from jsonb_array_elements(p_lines) loop
  if jsonb_typeof(line) is distinct from 'object' or (select count(*) from jsonb_object_keys(line))<>3
   or not line ?& array['productId','variantId','quantity']
   or coalesce(line->>'productId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or coalesce(line->>'variantId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or jsonb_typeof(line->'quantity') is distinct from 'number' or coalesce(line->>'quantity','') !~ '^[0-9]{1,2}$'
   or (line->>'quantity')::integer not between 1 and 99 then raise exception 'STORE_REQUEST_INVALID';end if;
 end loop;
 if (select count(distinct lower(value->>'variantId')) from jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines)
  then raise exception 'STORE_REQUEST_INVALID';end if;
 select jsonb_agg(jsonb_build_object('productId',lower(value->>'productId'),'variantId',lower(value->>'variantId'),
  'quantity',(value->>'quantity')::integer) order by lower(value->>'variantId'))
 into normalized from jsonb_array_elements(p_lines);
 return encode(extensions.digest(jsonb_build_object('version',1,'lines',normalized,'contact',p_contact,
  'delivery',p_delivery,'method',p_method)::text,'sha256'),'hex');
end $$;

create function public.store_cart_pos_v1(p_brand text,p_lines jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare c jsonb; p jsonb; x jsonb; item jsonb; ids jsonb; loc uuid; currency text;
 settings_doc jsonb; subtotal bigint:=0; retail bigint:=0; regular bigint; final bigint; n integer; result jsonb;
begin
 if to_regprocedure('public.pos_retail_quote_v1(text,uuid,jsonb)') is null then raise exception 'STORE_POS_PRICING_UNAVAILABLE';end if;
 select cfg.location_id,cfg.currency,s.document into loc,currency,settings_doc
 from brands b join store_checkout_configuration cfg on cfg.brand_id=b.id
 join store_settings s on s.brand_id=b.id
 join pos_locations l on l.id=cfg.location_id and l.brand_slug=b.slug and l.active and l.prices_include_tax and l.currency=cfg.currency
 where b.slug=p_brand and b.status='active' and cfg.pricing_policy='RETAIL_GROSS';
 if loc is null or settings_doc->>'status' is distinct from 'OPEN' then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 if not exists(select 1 from pos_retail_rules where brand_slug=p_brand) then raise exception 'STORE_POS_PRICING_UNAVAILABLE';end if;
 c:=public.store_cart_m6(p_brand,p_lines);
 if c->>'currency' is distinct from currency or (c->>'configurationReady')::boolean is not true then raise exception 'STORE_CURRENCY_UNSUPPORTED';end if;
 if exists(select 1 from jsonb_array_elements(c->'items') v where (v->>'available')::boolean is not true) then raise exception 'STORE_STOCK_UNAVAILABLE';end if;
 select jsonb_agg(jsonb_build_object('variant_id',v->>'variantId','quantity',(v->>'quantity')::integer) order by v->>'variantId') into ids
 from jsonb_array_elements(c->'items') v;
 p:=public.pos_retail_quote_v1(p_brand,loc,ids);
 if p->>'currency' is distinct from currency or jsonb_typeof(p->'items') is distinct from 'array'
   or jsonb_array_length(p->'items')<>jsonb_array_length(c->'items') then raise exception 'STORE_POS_PRICE_MISMATCH';end if;
 result:='[]'::jsonb;
 for x in select value from jsonb_array_elements(c->'items') order by value->>'variantId' loop
  if (select count(*) from jsonb_array_elements(p->'items') v where v->>'variant_id'=x->>'variantId')<>1 then raise exception 'STORE_POS_PRICE_MISMATCH';end if;
  select value into item from jsonb_array_elements(p->'items') v where v.value->>'variant_id'=x->>'variantId';
  n:=(x->>'quantity')::integer;
  if jsonb_typeof(item->'unit_price') is distinct from 'number'
    or jsonb_typeof(item->'regular_price') is distinct from 'number'
    or jsonb_typeof(item->'line_total') is distinct from 'number'
    or jsonb_typeof(item->'discount_amount') is distinct from 'number'
    or item->>'product_id' is distinct from x->>'productId'
    or (item->>'quantity')::numeric is distinct from n::numeric
    or (item->>'regular_price')::numeric*100 is distinct from (x->>'unitCents')::numeric
    or coalesce((item->>'discount_amount')::numeric,0)<>0
    or (item->>'unit_price')::numeric*100<>trunc((item->>'unit_price')::numeric*100)
    or (item->>'line_total')::numeric*100<>trunc((item->>'line_total')::numeric*100)
    then raise exception 'STORE_POS_PRICE_MISMATCH';end if;
  regular:=(x->>'unitCents')::bigint;final:=((item->>'unit_price')::numeric*100)::bigint;
  -- Zero-priced lines require an independently verified Stripe policy.
  if final<=0 or final>regular or (item->>'line_total')::numeric*100<>final*n then raise exception 'STORE_POS_PRICE_UNAVAILABLE';end if;
  retail:=retail+regular*n;subtotal:=subtotal+final*n;
  result:=result||jsonb_build_array(x||jsonb_build_object('retailUnitCents',regular,'discountUnitCents',regular-final,
   'discountCents',(regular-final)*n,'unitCents',final,'totalCents',final*n));
 end loop;
 if (p->>'total')::numeric*100 is distinct from subtotal::numeric then raise exception 'STORE_POS_PRICE_MISMATCH';end if;
 return c||jsonb_build_object('items',result,'retailSubtotalCents',retail,'discountCents',retail-subtotal,'subtotalCents',subtotal);
end $$;

create function public.store_quote_confirm_v1(p_brand text,p_owner text,p_lines jsonb,p_contact jsonb,p_delivery text,p_method text,p_hash text,p_quote uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare s store_settings%rowtype; cfg store_checkout_configuration%rowtype; q store_shipping_quotes%rowtype; cart jsonb; payload jsonb; fingerprint text;
begin
 if p_owner is null or p_owner !~ '^[0-9a-f]{64}$' or p_hash is null or p_hash !~ '^[0-9a-f]{64}$'
   or p_quote is null or p_contact is null or jsonb_typeof(p_contact)<>'object' then raise exception 'STORE_UNAUTHORIZED';end if;
 if p_hash is distinct from public.store_request_hash_v1(p_lines,p_contact,p_delivery,p_method) then raise exception 'STORE_REQUEST_CHANGED';end if;
 select s0.* into s from store_settings s0 join brands b on b.id=s0.brand_id where b.slug=p_brand and b.status='active' for share of s0;
 select * into cfg from store_checkout_configuration where brand_id=s.brand_id;
 if s.brand_id is null or cfg.brand_id is null or s.document->>'status' is distinct from 'OPEN' then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 if p_method not in ('STRIPE','WHATSAPP') or not coalesce((s.document->'payments'->>lower(p_method))::boolean,false) then raise exception 'STORE_PAYMENT_UNAVAILABLE';end if;
 if p_delivery not in ('SHIPPING','PICKUP') or not coalesce((s.document->lower(p_delivery)->>'enabled')::boolean,false) then raise exception 'STORE_SHIPPING_REQUIRED';end if;
 select * into q from store_shipping_quotes where id=p_quote and brand_id=s.brand_id and owner_hash=p_owner
  and request_hash=p_hash and location_id=cfg.location_id and currency=cfg.currency and expires_at>clock_timestamp();
 if q.id is null or q.quote_metadata->>'version' is distinct from '1' or q.quote_metadata->>'delivery' is distinct from p_delivery
   or q.quote_metadata->>'settingsRevision' is distinct from s.revision::text then raise exception 'STORE_SHIPPING_REQUIRED';end if;
 if p_delivery='PICKUP' then
  if q.provider<>'PICKUP' or q.amount_cents<>0 then raise exception 'STORE_SHIPPING_REQUIRED';end if;
 else
  -- Compare with current server-owned context under the settings row lock.
  -- A missing or malformed profile never falls back to a fixed fee.
  if jsonb_typeof(s.carrier_context) is distinct from 'object'
   or s.carrier_context->>'locationId' is distinct from cfg.location_id::text
   or coalesce(s.carrier_context->>'revision','') !~ '^[1-9][0-9]*$'
   or q.provider is distinct from 'SKYDROPX'
   or q.quote_metadata->>'contextFingerprint' is distinct from encode(extensions.digest(s.carrier_context::text,'sha256'),'hex')
   or coalesce(q.quote_metadata->>'providerQuoteId','') !~ '^[A-Za-z0-9_-]{1,160}$'
   or coalesce(q.quote_metadata->>'providerRateId','') !~ '^[A-Za-z0-9_-]{1,160}$'
   or q.provider_reference is distinct from q.quote_metadata->>'providerRateId'
   or coalesce(q.quote_metadata->>'serviceCode','')=''
   or coalesce(q.quote_metadata->>'serviceName','')=''
   or coalesce(q.quote_metadata->>'carrier','')=''
   or coalesce(q.quote_metadata->>'etaDays','') !~ '^[0-9]{1,3}$'
   or q.quote_metadata->>'originVerificationRequired' is distinct from 'false'
   or jsonb_typeof(q.quote_metadata->'providerExpiresAt') is distinct from 'string'
   or (q.quote_metadata->>'providerExpiresAt')::timestamptz<=clock_timestamp()
   or q.expires_at>(q.quote_metadata->>'providerExpiresAt')::timestamptz
   or q.quote_metadata->>'providerTotalCents' is distinct from q.amount_cents::text
   or q.quote_metadata->>'buyerChargeCents' is distinct from q.amount_cents::text
   or q.quote_metadata->>'merchantSubsidyCents' is distinct from '0'
   or coalesce(jsonb_typeof(q.quote_metadata->'promotionVersion'),'null')<>'null'
   or q.amount_cents<=0 then raise exception 'STORE_CARRIER_CONTEXT_UNAVAILABLE';end if;
 end if;
 cart:=public.store_cart_pos_v1(p_brand,p_lines);
 payload:=jsonb_build_object('version',1,'brand',p_brand,'owner',p_owner,'requestHash',p_hash,
  'delivery',p_delivery,'method',p_method,'settingsRevision',s.revision,'cart',cart,
  'shippingQuote',jsonb_build_object('id',q.id,'brandId',q.brand_id,'ownerHash',q.owner_hash,
   'requestHash',q.request_hash,'locationId',q.location_id,'currency',q.currency,'amountCents',q.amount_cents,
   'provider',q.provider,'providerReference',q.provider_reference,
   'verifiedAtMicros',(extract(epoch from q.verified_at)*1000000)::bigint,
   'expiresAtMicros',(extract(epoch from q.expires_at)*1000000)::bigint,'metadata',q.quote_metadata),
  'totalCents',(cart->>'subtotalCents')::bigint+q.amount_cents);
 fingerprint:=encode(extensions.digest(payload::text,'sha256'),'hex');
 return cart||jsonb_build_object('quoteId',q.id,'shippingCents',q.amount_cents,
  'totalCents',(cart->>'subtotalCents')::bigint+q.amount_cents,'fingerprint',fingerprint,'ready',true,'blockers','[]'::jsonb);
end $$;

create function public.store_order_create_confirmed_v1(p_brand text,p_owner text,p_attempt uuid,p_lines jsonb,p_contact jsonb,p_delivery text,p_method text,p_hash text,p_quote uuid,p_expected_fingerprint text)
returns public.store_orders language plpgsql security definer set search_path=public as $$
declare b uuid; brand_status text; o store_orders%rowtype; confirmed jsonb; x jsonb; s store_settings%rowtype; prior_marker text; locked_count integer;
begin
 if p_owner is null or p_owner !~ '^[0-9a-f]{64}$' or p_attempt is null then raise exception 'STORE_UNAUTHORIZED';end if;
 if p_hash is distinct from public.store_request_hash_v1(p_lines,p_contact,p_delivery,p_method) then raise exception 'STORE_REQUEST_CHANGED';end if;
 select id,status into b,brand_status from brands where slug=p_brand for share;
 if b is null then raise exception 'STORE_UNAVAILABLE';end if;
 perform pg_advisory_xact_lock(hashtextextended('store:m6:owner:'||b||':'||p_owner,0));
 perform pg_advisory_xact_lock(hashtextextended('store:m6:key:'||b||':'||p_attempt,0));
 select * into o from store_orders where brand_id=b and attempt_id=p_attempt;
 if found then
  if o.owner_hash<>p_owner or o.request->'lines' is distinct from (select jsonb_agg(value order by value->>'variantId') from jsonb_array_elements(p_lines))
   or o.contact is distinct from p_contact or o.delivery_method is distinct from p_delivery or o.payment_method is distinct from p_method
   or o.shipping_quote_id is distinct from p_quote then raise exception 'STORE_IDEMPOTENCY_CONFLICT';end if;
  return o;
 end if;
 if brand_status is distinct from 'active' then raise exception 'STORE_UNAVAILABLE';end if;
 select * into s from store_settings where brand_id=b for share;
 if s.brand_id is null then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 if p_expected_fingerprint is null or p_expected_fingerprint !~ '^[0-9a-f]{64}$' then raise exception 'STORE_QUOTE_CHANGED';end if;
 -- Locks prevent a writer changing the approved pricing or product while the
 -- confirmed total and M6 reservation are committed in the same transaction.
 perform 1 from store_checkout_configuration where brand_id=b for share;
 if not found then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 perform 1 from pos_retail_rules where brand_slug=p_brand for share;
 if not found then raise exception 'STORE_POS_PRICING_UNAVAILABLE';end if;
 perform 1 from pos_locations where id=(select location_id from store_checkout_configuration where brand_id=b) and brand_slug=p_brand for share;
 if not found then raise exception 'STORE_CONFIGURATION_REQUIRED';end if;
 perform v.id from pos_product_variants v join pos_products p on p.id=v.product_id
  where v.brand_slug=p_brand and v.id in(select (value->>'variantId')::uuid from jsonb_array_elements(p_lines)) order by v.id for share of v,p;
 get diagnostics locked_count = row_count;
 if locked_count<>jsonb_array_length(p_lines) then raise exception 'STORE_PRODUCT_UNAVAILABLE';end if;
 perform id from pos_factory_prices where brand_slug=p_brand order by id for share;
 perform id from store_shipping_quotes where id=p_quote and brand_id=b for update;
 if not found then raise exception 'STORE_SHIPPING_REQUIRED';end if;
 confirmed:=public.store_quote_confirm_v1(p_brand,p_owner,p_lines,p_contact,p_delivery,p_method,p_hash,p_quote);
 if confirmed->>'fingerprint' is distinct from p_expected_fingerprint then raise exception 'STORE_QUOTE_CHANGED';end if;
 prior_marker:=current_setting('cometa.confirmed_order',true);
 perform set_config('cometa.confirmed_order',b::text||':'||p_owner||':'||p_attempt::text||':'||p_quote::text||':'||p_hash,true);
 o:=public.store_order_create_m6(p_brand,p_owner,p_attempt,p_lines,p_contact,p_quote,p_hash);
 perform set_config('cometa.confirmed_order',coalesce(prior_marker,''),true);
 for x in select value from jsonb_array_elements(confirmed->'items') loop
  update store_order_items set unit_cents=(x->>'unitCents')::bigint,snapshot=x
   where order_id=o.id and variant_id=(x->>'variantId')::uuid;
  if not found then raise exception 'STORE_POS_PRICE_MISMATCH';end if;
 end loop;
 update store_orders set subtotal_cents=(confirmed->>'subtotalCents')::bigint,total_cents=(confirmed->>'totalCents')::bigint,
  payment_method=p_method,delivery_method=p_delivery,
  delivery_snapshot=jsonb_build_object('method',p_delivery,'contact',p_contact,
   'pickup',case when p_delivery='PICKUP' then s.document->'pickup' end,
   'shipping',case when p_delivery='SHIPPING' then s.document->'shipping' end,'settingsRevision',s.revision)
 where id=o.id returning * into o;
 return o;
end $$;

revoke all on function public.store_request_hash_v1(jsonb,jsonb,text,text),public.store_cart_pos_v1(text,jsonb),public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid),public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.store_request_hash_v1(jsonb,jsonb,text,text),public.store_cart_pos_v1(text,jsonb),public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid),public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text) to service_role;
commit;
