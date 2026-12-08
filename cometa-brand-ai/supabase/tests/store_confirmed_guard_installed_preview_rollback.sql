-- Run only within BEGIN/ROLLBACK in ephmrsjnpkcgddulvckj after candidates
-- are installed. No provider calls, no permanent data or configuration.
do $$
declare b uuid; loc uuid; actor uuid; v uuid; p uuid:='e6ef8d9d-b123-495c-8031-0c33c16d2700';
 contact jsonb:='{"name":"Synthetic","email":"fixture@example.invalid","phone":"5555555555","line1":"Synthetic","line2":"","city":"Synthetic","state":"Synthetic","postalCode":"00000","country":"MX"}'::jsonb;
 lines jsonb; hash text; q jsonb; quote_id uuid; old_o public.store_orders%rowtype; replay_o public.store_orders%rowtype; confirmed jsonb;
 old_owner text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 new_owner text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 new_owner2 text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 ok_owner text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 old_attempt uuid:=gen_random_uuid(); rejected boolean; vprice numeric;
 other_id uuid; other_loc uuid; other_quote uuid; other_order uuid; other_attempt uuid:=gen_random_uuid();
 other_owner text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 other_slug text:='qa-guard-'||replace(gen_random_uuid()::text,'-','');
 other_lines jsonb:=jsonb_build_array(jsonb_build_object('productId',gen_random_uuid(),'variantId',gen_random_uuid(),'quantity',1));
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet or current_user<>'postgres' then raise exception 'PREVIEW_TEST_WRONG_DESTINATION';end if;
 select b0.id,c.location_id,s.updated_by into strict b,loc,actor from public.brands b0
  join public.store_checkout_configuration c on c.brand_id=b0.id
  join public.store_settings s on s.brand_id=b0.id
  where b0.slug='magenta-preview' and b0.status='active' and s.document->>'status'='OPEN'
   and not s.confirmed_checkout_required and (s.document->'pickup'->>'enabled')::boolean and (s.document->'payments'->>'stripe')::boolean;
 if exists(select 1 from public.pos_retail_rules where brand_slug='magenta-preview') then raise exception 'PREVIEW_TEST_RULE_ALREADY_EXISTS';end if;
 select v0.id,v0.price into strict v,vprice from public.pos_product_variants v0
  join public.pos_inventory i on i.variant_id=v0.id and i.brand_slug=v0.brand_slug and i.location_id=loc
  where v0.brand_slug='magenta-preview' and v0.product_id=p and v0.active and v0.unit_code='piece'
   and i.quantity-i.reserved_quantity>=2 and v0.price>10 order by v0.id limit 1;
 lines:=jsonb_build_array(jsonb_build_object('productId',p,'variantId',v,'quantity',1));
 hash:=public.store_request_hash_v1(lines,contact,'PICKUP','STRIPE');
 -- A legacy M7 attempt created before opt-in remains recoverable through M7 and M6.
 old_o:=public.store_order_create_m7('magenta-preview',old_owner,old_attempt,lines,contact,'PICKUP','STRIPE',hash);
 if old_o.status<>'PENDING' then raise exception 'PREVIEW_TEST_LEGACY_SETUP';end if;
 update public.store_settings set confirmed_checkout_required=true where brand_id=b;
 replay_o:=public.store_order_create_m7('magenta-preview',old_owner,old_attempt,lines,contact,'PICKUP','STRIPE',hash);
 if replay_o.id is distinct from old_o.id then raise exception 'PREVIEW_TEST_M7_REPLAY';end if;
 replay_o:=public.store_order_create_m6('magenta-preview',old_owner,old_attempt,lines,contact,old_o.shipping_quote_id,hash);
 if replay_o.id is distinct from old_o.id then raise exception 'PREVIEW_TEST_M6_REPLAY';end if;
 -- A fresh legacy M6 request reaches the INSERT guard and leaves no order.
 q:=public.store_shipping_quote_register_v1('magenta-preview',new_owner,hash,'PICKUP',null,null);
 quote_id:=(q->0->>'id')::uuid;rejected:=false;
 begin perform public.store_order_create_m6('magenta-preview',new_owner,gen_random_uuid(),lines,contact,quote_id,hash);
 exception when others then if SQLERRM like '%STORE_CONFIRMED_CHECKOUT_REQUIRED%' then rejected:=true;else raise;end if;end;
 if not rejected or exists(select 1 from public.store_orders x where x.brand_id=b and x.owner_hash=new_owner) then raise exception 'PREVIEW_TEST_M6_LEGACY_ALLOWED';end if;
 -- The M7 wrapper must also fail at the same insertion guard.
 rejected:=false;
 begin perform public.store_order_create_m7('magenta-preview',new_owner2,gen_random_uuid(),lines,contact,'PICKUP','STRIPE',hash);
 exception when others then if SQLERRM like '%STORE_CONFIRMED_CHECKOUT_REQUIRED%' then rejected:=true;else raise;end if;end;
 if not rejected or exists(select 1 from public.store_orders x where x.brand_id=b and x.owner_hash=new_owner2) then raise exception 'PREVIEW_TEST_M7_LEGACY_ALLOWED';end if;
 -- The confirmed path still creates a single new order.
 insert into public.pos_retail_rules(brand_slug,wholesale_enabled,minimum_pieces,grouping,combine_variants,pricing_mode,per_piece_discount)
  values('magenta-preview',true,50,'product',true,'per_piece_discount',10);
 q:=public.store_shipping_quote_register_v1('magenta-preview',ok_owner,hash,'PICKUP',null,null);quote_id:=(q->0->>'id')::uuid;
 confirmed:=public.store_quote_confirm_v1('magenta-preview',ok_owner,lines,contact,'PICKUP','STRIPE',hash,quote_id);
 replay_o:=public.store_order_create_confirmed_v1('magenta-preview',ok_owner,gen_random_uuid(),lines,contact,'PICKUP','STRIPE',hash,quote_id,confirmed->>'fingerprint');
 if replay_o.id is null or replay_o.total_cents is distinct from (vprice*100)::bigint then raise exception 'PREVIEW_TEST_CONFIRMED_BLOCKED';end if;
 -- An independent synthetic brand is not opted in. Its direct test order is
 -- accepted by the trigger and both existing M6/M7 replay branches return it.
 insert into public.brands(slug,name,status) values(other_slug,'Synthetic guard brand','active') returning id into other_id;
 insert into public.pos_locations(brand_id,brand_slug,name,code,active,currency) values(other_id::text,other_slug,'Synthetic location','GUARD',true,'MXN') returning id into other_loc;
 insert into public.store_settings(brand_id,revision,document,updated_by) values(other_id,1,jsonb_build_object('status','OPEN','currency','MXN','locationId',other_loc,'recipients','[]'::jsonb),actor);
 if (select confirmed_checkout_required from public.store_settings where brand_id=other_id) is distinct from false then raise exception 'PREVIEW_TEST_OTHER_OPTED_IN';end if;
 insert into public.store_shipping_quotes(brand_id,owner_hash,request_hash,location_id,currency,amount_cents,provider,provider_reference,verified_at,expires_at)
  values(other_id,other_owner,hash,other_loc,'MXN',0,'PICKUP','PICKUP',clock_timestamp(),clock_timestamp()+interval '10 minutes') returning id into other_quote;
 insert into public.store_orders(brand_id,location_id,owner_hash,attempt_id,request,contact,currency,subtotal_cents,shipping_cents,total_cents,shipping_quote_id,stripe_account_ref,expires_at,delivery_method,payment_method)
  values(other_id,other_loc,other_owner,other_attempt,jsonb_build_object('lines',other_lines,'contact',contact,'quote',other_quote),contact,'MXN',100,0,100,other_quote,'acct_synthetic',clock_timestamp()+interval '30 minutes','PICKUP','STRIPE') returning id into other_order;
 replay_o:=public.store_order_create_m6(other_slug,other_owner,other_attempt,other_lines,contact,other_quote,hash);
 if replay_o.id is distinct from other_order then raise exception 'PREVIEW_TEST_OTHER_M6_REPLAY';end if;
 replay_o:=public.store_order_create_m7(other_slug,other_owner,other_attempt,other_lines,contact,'PICKUP','STRIPE',hash);
 if replay_o.id is distinct from other_order then raise exception 'PREVIEW_TEST_OTHER_M7_REPLAY';end if;
 raise notice 'PASS installed guard: M6/M7 blocked for new opted-in attempts, prior replays and other-brand trigger/replays preserved';
end $$;
