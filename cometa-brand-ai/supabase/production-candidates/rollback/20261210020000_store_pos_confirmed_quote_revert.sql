-- REVIEW ONLY. First close all new purchases, cut every accessible deployment
-- calling these functions, drain traffic and reconcile all existing attempts.
-- Do not delete orders, snapshots, reserves, events, refunds or claims.
begin;
set local lock_timeout='3s';
do $$begin
 if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if;
end$$;
do $$begin raise exception 'PRODUCTION_CANDIDATE_NOT_RELEASED'; end$$;
lock table public.store_settings,public.store_orders,public.store_shipping_quotes in access exclusive mode;
do $$declare sig text;begin
 if to_regprocedure('public.store_factory_product_info_v1(text,uuid)') is not null or to_regprocedure('public.store_carrier_quote_claim_v1(text,text,text)') is not null then raise exception 'PRODUCTION_DEPENDENT_FEATURE_PRESENT';end if;
 if exists(select 1 from public.store_settings where confirmed_checkout_required) then raise exception 'PRODUCTION_CHECKOUT_STILL_ENABLED';end if;
 if exists(select 1 from public.store_orders where status in ('PENDING','PAYMENT_REVIEW')) then raise exception 'PRODUCTION_ORDERS_NOT_DRAINED';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_order_confirmed_guard_v1()')) is distinct from 'd9dad22860701a6d72367dee849ea922'
   or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_request_hash_v1(jsonb,jsonb,text,text)')) is distinct from 'cde88ef01a04ec6e1ae49ad24db7f842'
   or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_cart_pos_v1(text,jsonb)')) is distinct from '44049ba6ba1e1b1b7a090c8042850720'
   or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)')) is distinct from '2432b365750785fa24e1ee705e47952d'
   or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)')) is distinct from '2f91cf22cec8ac46746b90971c0f63e3'
 then raise exception 'PRODUCTION_CONFIRMED_BODY_CHANGED';end if;
 if not exists(select 1 from pg_trigger where tgrelid='public.store_orders'::regclass and tgname='store_order_confirmed_guard_v1' and tgfoid=to_regprocedure('public.store_order_confirmed_guard_v1()') and tgenabled='O' and not tgisinternal) then raise exception 'PRODUCTION_CONFIRMED_TRIGGER_CHANGED';end if;
 foreach sig in array array['public.store_request_hash_v1(jsonb,jsonb,text,text)','public.store_cart_pos_v1(text,jsonb)','public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)','public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)'] loop
  if not exists(select 1 from pg_proc where oid=to_regprocedure(sig) and prosecdef and pg_get_userbyid(proowner)='postgres') or has_function_privilege('anon',sig,'EXECUTE') or has_function_privilege('authenticated',sig,'EXECUTE') or not has_function_privilege('service_role',sig,'EXECUTE') then raise exception 'PRODUCTION_CONFIRMED_ACL_CHANGED';end if;
 end loop;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.store_order_confirmed_guard_v1()') and prosecdef and pg_get_userbyid(proowner)='postgres') or has_function_privilege('anon','public.store_order_confirmed_guard_v1()','EXECUTE') or has_function_privilege('authenticated','public.store_order_confirmed_guard_v1()','EXECUTE') or has_function_privilege('service_role','public.store_order_confirmed_guard_v1()','EXECUTE') then raise exception 'PRODUCTION_CONFIRMED_GUARD_ACL_CHANGED';end if;
end$$;
drop trigger store_order_confirmed_guard_v1 on public.store_orders;
drop function public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text);
drop function public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid);
drop function public.store_cart_pos_v1(text,jsonb);
drop function public.store_request_hash_v1(jsonb,jsonb,text,text);
drop function public.store_order_confirmed_guard_v1();
alter table public.store_settings drop column confirmed_checkout_required;
commit;
