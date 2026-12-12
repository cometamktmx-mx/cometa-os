-- Preview-only corrective migration. Do not place in the production sequence.
-- Preserve the immutable, already-applied 20261208223000 migration.
-- Apply via an authorized test-project connection only, after verifying its
-- public server address and this cluster's identity. The runtime check uses
-- cluster identity because PostgREST reaches the server over loopback.
begin;
do $$
declare b uuid; a public.store_payment_accounts%rowtype;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
    or current_user<>'postgres'
    or current_database()<>'postgres'
    or md5((select system_identifier::text from pg_catalog.pg_control_system())) is distinct from '3ee03d461b5506ecec14d7875c6674d3'
    or pg_catalog.pg_postmaster_start_time() is distinct from '2026-12-01T14:32:16.777227Z'::timestamptz
 then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED'; end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)')) is distinct from 'a3e1a5b1b238d0b8615aa84daee9450b'
    or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.store_preview_test_restore_m9(uuid)')) is distinct from 'ec08a783ddf2a3dbfdcf2e8b56e66497'
 then raise exception 'PREVIEW_GUARD_BASE_CHANGED'; end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)') and prosecdef and pg_get_userbyid(proowner)='postgres')
    or not exists(select 1 from pg_proc where oid=to_regprocedure('public.store_preview_test_restore_m9(uuid)') and prosecdef and pg_get_userbyid(proowner)='postgres')
 then raise exception 'PREVIEW_GUARD_OWNER_CHANGED'; end if;
 if has_function_privilege('anon','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','EXECUTE')
    or has_function_privilege('authenticated','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','EXECUTE')
    or not has_function_privilege('service_role','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','EXECUTE')
    or has_function_privilege('anon','public.store_preview_test_restore_m9(uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.store_preview_test_restore_m9(uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.store_preview_test_restore_m9(uuid)','EXECUTE')
 then raise exception 'PREVIEW_GUARD_ACL_CHANGED'; end if;
 select id into b from public.brands where slug='magenta-preview' for no key update;
 if b is null then raise exception 'PREVIEW_GUARD_SCOPE_CHANGED';end if;
 select * into a from public.store_payment_accounts where brand_id=b and mode='test' for update;
 if not found or a.active or a.preview_test_activation_snapshot is not null then raise exception 'PREVIEW_GUARD_SCOPE_CHANGED';end if;
end $$;
create or replace function public.store_preview_test_activate_m9(p_actor uuid,p_expected_account text,p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare b uuid;r public.store_payment_accounts%rowtype;c public.store_checkout_configuration%rowtype;before_account jsonb;before_config jsonb;
begin
 if current_user<>'postgres' or current_database()<>'postgres'
    or md5((select system_identifier::text from pg_catalog.pg_control_system())) is distinct from '3ee03d461b5506ecec14d7875c6674d3'
    or pg_catalog.pg_postmaster_start_time() is distinct from '2026-12-01T14:32:16.777227Z'::timestamptz
 then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 if inet_server_addr() is not distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet then
  null; -- Authorized direct management path retains its original check.
 elsif (coalesce(inet_server_addr() <<= '127.0.0.0/8'::cidr,false) or inet_server_addr()='::1'::inet)
    and session_user='authenticator' and current_setting('role',true)='service_role' then
  null; -- Real PostgREST transport with verified service role only.
 else raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 select id into b from public.brands where slug='magenta-preview' for no key update;
 if b is null then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 perform public.store_actor_m7(b,p_actor);
 select * into r from public.store_payment_accounts where brand_id=b and mode='test' for update;
 if not found or p_expected_account is null or p_expected_updated_at is null
    or r.stripe_account_id is distinct from p_expected_account
    or r.updated_at is distinct from p_expected_updated_at
    or not r.charges_enabled or not r.payouts_enabled or not r.details_submitted
 then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 select * into c from public.store_checkout_configuration where brand_id=b for update;
 if not found or c.stripe_account_ref is distinct from r.stripe_account_id
 then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 if r.active then
  if r.preview_test_activation_snapshot is not null and c.reviewed_by=p_actor
     and to_jsonb(r)-'preview_test_activation_snapshot'=r.preview_test_activation_snapshot->'after_account'
     and to_jsonb(c)=r.preview_test_activation_snapshot->'after_config' then return;end if;
  raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';
 end if;
 if r.preview_test_activation_snapshot is not null then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 perform id from public.store_orders where brand_id=b order by id for update;
 if public.store_preview_test_unresolved_m9(b) then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 before_account:=to_jsonb(r)-'preview_test_activation_snapshot';before_config:=to_jsonb(c);
 perform public.store_payment_activate_m9('magenta-preview',p_actor,'test');
 select * into r from public.store_payment_accounts where brand_id=b and mode='test';
 select * into c from public.store_checkout_configuration where brand_id=b;
 update public.store_payment_accounts set preview_test_activation_snapshot=jsonb_build_object(
  'before_account',before_account,'before_config',before_config,'activation_updated_at',to_jsonb(r)->'updated_at',
  'after_account',to_jsonb(r)-'preview_test_activation_snapshot','after_config',to_jsonb(c))
 where brand_id=b and mode='test';
end $$;
-- Restore only the exact post-activation state. A pending/review/refund-required
-- order blocks cleanup; operations and webhook records are never modified.
create or replace function public.store_preview_test_restore_m9(p_actor uuid)
returns void language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare b uuid;r public.store_payment_accounts%rowtype;c public.store_checkout_configuration%rowtype;s jsonb;preserve_sync_time boolean;
begin
 if current_user<>'postgres' or current_database()<>'postgres'
    or md5((select system_identifier::text from pg_catalog.pg_control_system())) is distinct from '3ee03d461b5506ecec14d7875c6674d3'
    or pg_catalog.pg_postmaster_start_time() is distinct from '2026-12-01T14:32:16.777227Z'::timestamptz
 then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 if inet_server_addr() is not distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet then
  null; -- Authorized direct management path retains its original check.
 elsif (coalesce(inet_server_addr() <<= '127.0.0.0/8'::cidr,false) or inet_server_addr()='::1'::inet)
    and session_user='authenticator' and current_setting('role',true)='service_role' then
  null; -- Real PostgREST transport with verified service role only.
 else raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 select id into b from public.brands where slug='magenta-preview' for no key update;
 if b is null then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 perform public.store_actor_m7(b,p_actor);
 select * into r from public.store_payment_accounts where brand_id=b and mode='test' for update;
 if not found or r.preview_test_activation_snapshot is null then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 s:=r.preview_test_activation_snapshot;
 select * into c from public.store_checkout_configuration where brand_id=b for update;
 if not found then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 perform id from public.store_orders where brand_id=b order by id for update;
 if to_jsonb(r)-'preview_test_activation_snapshot' is distinct from s->'after_account'
    or to_jsonb(c) is distinct from s->'after_config'
    or public.store_preview_test_unresolved_m9(b)
 then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 preserve_sync_time:=r.updated_at is distinct from (s->>'activation_updated_at')::timestamptz;
 update public.store_checkout_configuration set stripe_account_ref=s->'before_config'->>'stripe_account_ref',
  reviewed_at=(s->'before_config'->>'reviewed_at')::timestamptz,reviewed_by=(s->'before_config'->>'reviewed_by')::uuid where brand_id=b;
 update public.store_payment_accounts set active=(s->'before_account'->>'active')::boolean,
  updated_at=case when preserve_sync_time then r.updated_at else (s->'before_account'->>'updated_at')::timestamptz end,
  preview_test_activation_snapshot=null where brand_id=b and mode='test';
 select * into r from public.store_payment_accounts where brand_id=b and mode='test';
 select * into c from public.store_checkout_configuration where brand_id=b;
 if to_jsonb(r)-array['preview_test_activation_snapshot','updated_at'] is distinct from (s->'before_account')-'updated_at'
    or (not preserve_sync_time and r.updated_at is distinct from (s->'before_account'->>'updated_at')::timestamptz)
    or to_jsonb(c) is distinct from s->'before_config'
 then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
end $$;

-- CREATE OR REPLACE preserves ACL and owner. Fail closed if either differs.
do $$begin
 if has_function_privilege('anon','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','EXECUTE')
    or has_function_privilege('authenticated','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','EXECUTE')
    or not has_function_privilege('service_role','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','EXECUTE')
    or has_function_privilege('anon','public.store_preview_test_restore_m9(uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.store_preview_test_restore_m9(uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.store_preview_test_restore_m9(uuid)','EXECUTE')
    or not exists(select 1 from pg_proc where oid='public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)'::regprocedure and prosecdef and pg_get_userbyid(proowner)='postgres')
    or not exists(select 1 from pg_proc where oid='public.store_preview_test_restore_m9(uuid)'::regprocedure and prosecdef and pg_get_userbyid(proowner)='postgres')
 then raise exception 'PREVIEW_GUARD_ACL_CHANGED';end if;
end$$;
commit;
