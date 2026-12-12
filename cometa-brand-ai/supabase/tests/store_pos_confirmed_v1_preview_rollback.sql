-- Execute only after embedding the three exact candidate migrations inside a
-- single BEGIN/ROLLBACK in magenta-preview-test. No Stripe/provider calls.
-- The real Preview product is used as a catalogue fixture; all changed
-- settings, synthetic stock, test rule, reservations and orders are rolled back.
do $$
declare b uuid; loc uuid; product uuid:='e6ef8d9d-b123-495c-8031-0c33c16d2700'; variant uuid;
 owner_hash text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 other_owner text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 contact jsonb:='{"name":"Synthetic","email":"fixture@example.invalid","phone":"5555555555","line1":"Synthetic","line2":"","city":"Synthetic","state":"Synthetic","postalCode":"00000","country":"MX"}'::jsonb;
 lines jsonb; hash text; q jsonb; quote_id uuid; cart jsonb; confirmed jsonb; info jsonb;
 attempt uuid:=gen_random_uuid(); o public.store_orders%rowtype; repeated public.store_orders%rowtype;
 price numeric; rejected boolean; foreign_brand text;
 fn text;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet or current_user<>'postgres' then raise exception 'PREVIEW_TEST_WRONG_DESTINATION';end if;
 foreach fn in array array[
  'public.store_request_hash_v1(jsonb,jsonb,text,text)',
  'public.store_cart_pos_v1(text,jsonb)',
  'public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)',
  'public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)',
  'public.store_carrier_quote_claim_v1(text,text,text)',
  'public.store_factory_product_info_v1(text,uuid)'
 ] loop
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
    or not has_function_privilege('service_role',fn,'execute') then raise exception 'PREVIEW_TEST_ACL %',fn;end if;
 end loop;
 select b0.id,c.location_id into strict b,loc from public.brands b0
  join public.store_checkout_configuration c on c.brand_id=b0.id
  join public.store_settings s on s.brand_id=b0.id
  where b0.slug='magenta-preview' and b0.status='active' and s.document->>'status'='OPEN'
   and (s.document->'pickup'->>'enabled')::boolean and (s.document->'payments'->>'stripe')::boolean;
 if exists(select 1 from public.pos_retail_rules where brand_slug='magenta-preview') then raise exception 'PREVIEW_TEST_RULE_ALREADY_EXISTS';end if;
 select v.id,v.price into strict variant,price from public.pos_product_variants v
  join public.pos_inventory i on i.variant_id=v.id and i.brand_slug=v.brand_slug and i.location_id=loc
  where v.brand_slug='magenta-preview' and v.product_id=product and v.active and v.unit_code='piece'
  and i.reserved_quantity=0 and v.price>10 order by v.id limit 1;
 insert into public.pos_retail_rules(brand_slug,wholesale_enabled,minimum_pieces,grouping,combine_variants,pricing_mode,per_piece_discount)
  values('magenta-preview',true,50,'product',true,'per_piece_discount',10);
 update public.pos_inventory set quantity=100 where variant_id=variant and location_id=loc and brand_slug='magenta-preview';
 if not found then raise exception 'PREVIEW_TEST_STOCK_MISSING';end if;
 update public.store_settings set confirmed_checkout_required=true,factory_product_info_enabled=true where brand_id=b;
 for n in 49..51 loop
  lines:=jsonb_build_array(jsonb_build_object('productId',product,'variantId',variant,'quantity',n));
  cart:=public.store_cart_pos_v1('magenta-preview',lines);
  if (cart->>'discountCents')::bigint is distinct from (case when n<50 then 0 else n*1000 end)::bigint
   or (cart->>'subtotalCents')::bigint is distinct from ((price*100)::bigint*n-case when n<50 then 0 else n*1000 end)::bigint
   then raise exception 'PREVIEW_TEST_POS_PRICE_%',n;end if;
 end loop;
 info:=public.store_factory_product_info_v1('magenta-preview',product);
 if info->>'available' is distinct from 'true' or info->>'minimumPieces' is distinct from '50'
   or (info->'variants'->variant::text->>'unitCents')::bigint is distinct from ((price-10)*100)::bigint
   then raise exception 'PREVIEW_TEST_FACTORY_INFO';end if;
 if public.store_factory_product_info_v1('magenta-preview',gen_random_uuid())->>'available' is distinct from 'false'
   then raise exception 'PREVIEW_TEST_UNPUBLISHED_EXPOSED';end if;
 select slug into strict foreign_brand from public.brands where slug like 'qa-carrier-%' and id<>b;
 if public.store_factory_product_info_v1(foreign_brand,product) is not null then raise exception 'PREVIEW_TEST_OTHER_BRAND_EXPOSED';end if;
 lines:=jsonb_build_array(jsonb_build_object('productId',product,'variantId',variant,'quantity',50));
 hash:=public.store_request_hash_v1(lines,contact,'PICKUP','STRIPE');
 q:=public.store_shipping_quote_register_v1('magenta-preview',owner_hash,hash,'PICKUP',null,null);
 quote_id:=(q->0->>'id')::uuid;
 confirmed:=public.store_quote_confirm_v1('magenta-preview',owner_hash,lines,contact,'PICKUP','STRIPE',hash,quote_id);
 if (confirmed->>'shippingCents')::bigint<>0 or (confirmed->>'totalCents')::bigint<>((price-10)*100*50)::bigint
  or confirmed->>'ready' is distinct from 'true' then raise exception 'PREVIEW_TEST_PICKUP_QUOTE';end if;
 rejected:=false;
 begin perform public.store_quote_confirm_v1('magenta-preview',other_owner,lines,contact,'PICKUP','STRIPE',hash,quote_id);
 exception when others then if SQLERRM like '%STORE_SHIPPING_REQUIRED%' then rejected:=true;else raise;end if;end;
 if not rejected then raise exception 'PREVIEW_TEST_OTHER_OWNER_ACCEPTED';end if;
 rejected:=false;
 begin perform public.store_quote_confirm_v1('magenta-preview',owner_hash,lines,contact||'{"city":"Changed"}'::jsonb,'PICKUP','STRIPE',hash,quote_id);
 exception when others then if SQLERRM like '%STORE_REQUEST_CHANGED%' then rejected:=true;else raise;end if;end;
 if not rejected then raise exception 'PREVIEW_TEST_CHANGED_ADDRESS_ACCEPTED';end if;
 o:=public.store_order_create_confirmed_v1('magenta-preview',owner_hash,attempt,lines,contact,'PICKUP','STRIPE',hash,quote_id,confirmed->>'fingerprint');
 repeated:=public.store_order_create_confirmed_v1('magenta-preview',owner_hash,attempt,lines,contact,'PICKUP','STRIPE',hash,quote_id,confirmed->>'fingerprint');
 if o.id is distinct from repeated.id or o.total_cents is distinct from ((price-10)*100*50)::bigint
  or (select count(*) from public.store_order_items where order_id=o.id and unit_cents=((price-10)*100)::bigint
      and (snapshot->>'retailUnitCents')::bigint=(price*100)::bigint and (snapshot->>'discountCents')::bigint=50000)<>1
  or (select count(*) from public.store_order_inventory_effects where order_id=o.id and effect='RESERVE')<>1
  then raise exception 'PREVIEW_TEST_ORDER_SNAPSHOT_OR_RETRY';end if;
 -- Internal rate-limit claims cannot be used as a shipping or pickup quote.
 perform public.store_carrier_quote_claim_v1('magenta-preview',other_owner,hash);
 select sq.id into strict quote_id from public.store_shipping_quotes sq where sq.brand_id=b and sq.owner_hash=other_owner
  and sq.request_hash=hash and sq.provider='CARRIER_CLAIM_V1';
 rejected:=false;
 begin perform public.store_quote_confirm_v1('magenta-preview',other_owner,lines,contact,'PICKUP','STRIPE',hash,quote_id);
 exception when others then if SQLERRM like '%STORE_SHIPPING_REQUIRED%' then rejected:=true;else raise;end if;end;
 if not rejected then raise exception 'PREVIEW_TEST_CLAIM_ACCEPTED';end if;
 raise notice 'PASS Preview POS quote, pickup, order snapshot, replay, isolation and ACL; rollback required';
end $$;
