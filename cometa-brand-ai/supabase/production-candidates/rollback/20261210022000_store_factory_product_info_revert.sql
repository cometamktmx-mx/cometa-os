-- REVIEW ONLY. Requires a separate production approval, traffic drain and
-- verification that no deployed consumer still calls the projection.
begin;
set local lock_timeout='3s';
do $$begin
 if inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres' then raise exception 'PRODUCTION_TARGET_NOT_CONFIRMED';end if;
end$$;
do $$begin raise exception 'PRODUCTION_CANDIDATE_NOT_RELEASED'; end$$;
lock table public.store_settings in access exclusive mode;
do $$begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_factory_product_info_v1(text,uuid)')) is distinct from 'c6839c209cde68b1f4f87a61a73f707e' then raise exception 'PRODUCTION_FACTORY_BODY_CHANGED';end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.store_factory_product_info_v1(text,uuid)') and prosecdef and pg_get_userbyid(proowner)='postgres') then raise exception 'PRODUCTION_FACTORY_OWNER_CHANGED';end if;
 if exists(select 1 from public.store_settings where factory_product_info_enabled) then raise exception 'PRODUCTION_FACTORY_STILL_ENABLED';end if;
 if has_function_privilege('anon','public.store_factory_product_info_v1(text,uuid)','EXECUTE') or has_function_privilege('authenticated','public.store_factory_product_info_v1(text,uuid)','EXECUTE') or not has_function_privilege('service_role','public.store_factory_product_info_v1(text,uuid)','EXECUTE') then raise exception 'PRODUCTION_FACTORY_ACL_CHANGED';end if;
end$$;
drop function public.store_factory_product_info_v1(text,uuid);
alter table public.store_settings drop column factory_product_info_enabled;
commit;
