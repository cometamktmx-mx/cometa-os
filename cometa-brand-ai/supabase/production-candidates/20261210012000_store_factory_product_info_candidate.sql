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
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required' and data_type='boolean') then raise exception 'PRODUCTION_CONFIRMED_GUARD_MISSING';end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='factory_product_info_enabled') then raise exception 'PRODUCTION_FACTORY_FLAG_EXISTS';end if;
 if to_regprocedure('public.store_factory_product_info_v1(text,uuid)') is not null then raise exception 'PRODUCTION_OBJECT_EXISTS: public.store_factory_product_info_v1(text,uuid)';end if;
end$$;
-- Opt-in public product information derived from the guest POS engine.
-- No access to customer benefits; never changes an order or a price.
alter table public.store_settings add column factory_product_info_enabled boolean not null default false;

create function public.store_factory_product_info_v1(p_brand text,p_product uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare b record; s record; c record; r record; doc jsonb; v jsonb; quote jsonb; line jsonb;
 prices jsonb:='{}'::jsonb; regular numeric; discounted numeric;
begin
 select id into b from brands where slug=p_brand and status='active' for share;
 if not found then return null; end if;
 select * into s from store_settings where brand_id=b.id for share;
 if not found or not s.factory_product_info_enabled then return null; end if;
 -- The informational claim is allowed only when authoritative checkout is opted in.
 if not s.confirmed_checkout_required then return jsonb_build_object('available',false); end if;
 select * into c from store_checkout_configuration where brand_id=b.id for share;
 if not found or c.pricing_policy is distinct from 'RETAIL_GROSS' then return jsonb_build_object('available',false); end if;
 select * into r from pos_retail_rules where brand_slug=p_brand for share;
 if not found or r.wholesale_enabled is distinct from true or r.grouping is distinct from 'product' or r.combine_variants is distinct from true or r.pricing_mode is distinct from 'per_piece_discount' or r.minimum_pieces is null or r.minimum_pieces not between 1 and 99 then
  return jsonb_build_object('available',false);
 end if;
 perform 1 from pos_locations where id=c.location_id and brand_slug=p_brand and active and prices_include_tax and currency=c.currency for share;
 if not found then return jsonb_build_object('available',false); end if;
 perform pv.id from pos_product_variants pv join pos_products p on p.id=pv.product_id where pv.product_id=p_product and pv.brand_slug=p_brand order by pv.id for share of pv,p;
 doc:=brand_storefront_product_m5(p_brand,p_product);
 if doc is null or jsonb_typeof(doc->'product'->'variants') is distinct from 'array' then return jsonb_build_object('available',false); end if;
 for v in select value from jsonb_array_elements(doc->'product'->'variants') loop
  if coalesce(v->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return jsonb_build_object('available',false); end if;
  if not exists(select 1 from pos_product_variants pv where pv.id=(v->>'id')::uuid and pv.product_id=p_product and pv.brand_slug=p_brand and pv.active and pv.unit_code='piece') then return jsonb_build_object('available',false); end if;
  quote:=pos_retail_quote_v1(p_brand,c.location_id,jsonb_build_array(jsonb_build_object('variant_id',v->>'id','quantity',r.minimum_pieces)));
  if quote->>'currency' is distinct from c.currency or jsonb_array_length(quote->'items')<>1 then return jsonb_build_object('available',false); end if;
  line:=quote->'items'->0;
  if (line->>'variant_id')::uuid is distinct from (v->>'id')::uuid or (line->>'product_id')::uuid is distinct from p_product then return jsonb_build_object('available',false); end if;
  regular:=(line->>'regular_price')::numeric; discounted:=(line->>'unit_price')::numeric;
  if regular is null or discounted is null or discounted<=0 or discounted>regular or regular is distinct from (v->>'price')::numeric or regular*100<>trunc(regular*100) or discounted*100<>trunc(discounted*100) then return jsonb_build_object('available',false); end if;
  prices:=prices||jsonb_build_object(v->>'id',jsonb_build_object('regularCents',(regular*100)::bigint,'unitCents',(discounted*100)::bigint));
 end loop;
 if prices='{}'::jsonb then return jsonb_build_object('available',false); end if;
 return jsonb_build_object('available',true,'minimumPieces',r.minimum_pieces,'currency',c.currency,'variants',prices);
exception when others then
 -- A missing POS dependency or inconsistent data must not make a promise.
 return jsonb_build_object('available',false);
end $$;
revoke all on function public.store_factory_product_info_v1(text,uuid) from public,anon,authenticated;
grant execute on function public.store_factory_product_info_v1(text,uuid) to service_role;
commit;
