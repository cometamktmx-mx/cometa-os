-- Preview-only: requires the confirmed-checkout migration and its order guard.
-- Installing this migration enables nothing and does not update any document.
-- Its use is restricted to the existing magenta-preview brand and service role.
begin;
do $$begin raise exception 'STORE_QUOTE_ONLY_REVIEW_ONLY';end$$;
-- The runner must independently verify the test brand UUID and supply it as
-- cometa.preview_expected_brand_id. No UUID is inferred from an old session.
set local lock_timeout = '3s';
do $$ begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
  or current_user<>'postgres' or current_database()<>'postgres'
  or md5((select system_identifier::text from pg_catalog.pg_control_system())) is distinct from '3ee03d461b5506ecec14d7875c6674d3'
  then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 if not exists(select 1 from public.brands where slug='magenta-preview')
  or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required' and data_type='boolean' and is_nullable='NO')
  or to_regprocedure('public.store_actor_m7(uuid,uuid)') is null
  or not exists(select 1 from pg_catalog.pg_proc where oid=to_regprocedure('public.store_actor_m7(uuid,uuid)') and md5(prosrc)='6b3c861efe6b421001f4da17455dd5ec' and prosecdef and proowner='postgres'::regrole and proconfig is not distinct from array['search_path=public']::text[])
  or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.oid<>(select proowner from pg_catalog.pg_proc where oid=to_regprocedure('public.store_actor_m7(uuid,uuid)')) and has_function_privilege(r.oid,'public.store_actor_m7(uuid,uuid)','EXECUTE'))
  or to_regprocedure('public.store_order_confirmed_guard_v1()') is null
  or not exists(select 1 from pg_catalog.pg_proc where oid=to_regprocedure('public.store_order_confirmed_guard_v1()') and md5(prosrc)='d9dad22860701a6d72367dee849ea922' and prosecdef and proowner='postgres'::regrole and proconfig is not distinct from array['search_path=public']::text[])
  or not exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.store_orders'::regclass and tgname='store_order_confirmed_guard_v1' and not tgisinternal and tgenabled in ('O','A') and tgfoid='public.store_order_confirmed_guard_v1()'::regprocedure and tgtype=7 and tgqual is null and tgnargs=0 and tgconstraint=0 and tgparentid=0 and tgoldtable is null and tgnewtable is null)
  or has_function_privilege('anon','public.store_order_confirmed_guard_v1()','EXECUTE')
  or has_function_privilege('authenticated','public.store_order_confirmed_guard_v1()','EXECUTE')
  or has_function_privilege('service_role','public.store_order_confirmed_guard_v1()','EXECUTE')
  or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.oid<>(select proowner from pg_catalog.pg_proc where oid=to_regprocedure('public.store_order_confirmed_guard_v1()')) and has_function_privilege(r.oid,'public.store_order_confirmed_guard_v1()','EXECUTE'))
  then raise exception 'STORE_QUOTE_ONLY_PRECONDITION_FAILED'; end if;
end $$;

-- Capture the independently supplied identity once and keep the brand row
-- locked through COMMIT, including creation of both triggers. A rename or slug
-- reuse cannot silently redirect either trigger during this transaction.
do $$begin
 if coalesce(current_setting('cometa.preview_expected_brand_id',true),'') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then raise exception 'PREVIEW_EXPECTED_BRAND_ID_REQUIRED';end if;
end$$;
create temporary table store_quote_only_target_pin (brand_id uuid primary key) on commit drop;
insert into pg_temp.store_quote_only_target_pin(brand_id)
 select id from public.brands where id=current_setting('cometa.preview_expected_brand_id')::uuid and slug='magenta-preview' and status='active' for update;
do $$begin if (select count(*) from pg_temp.store_quote_only_target_pin)<>1 then raise exception 'PREVIEW_EXPECTED_BRAND_ID_MISMATCH';end if;end$$;

alter table public.store_settings add column carrier_quote_only_preview boolean not null default false;

-- Every write, including the existing settings RPC, is checked under the
-- settings row lock. A quote-only store cannot turn off its order guard or
-- exit this mode while shipping remains enabled.
create function public.store_quote_only_settings_guard_preview_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.carrier_quote_only_preview then
  if tg_nargs<>1 or new.brand_id::text is distinct from tg_argv[0]
   or new.confirmed_checkout_required is distinct from true
   or not exists(select 1 from pg_catalog.pg_proc where oid=to_regprocedure('public.store_order_confirmed_guard_v1()') and md5(prosrc)='d9dad22860701a6d72367dee849ea922' and prosecdef and proowner='postgres'::regrole and proconfig is not distinct from array['search_path=public']::text[])
   or not exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.store_orders'::regclass and tgname='store_order_confirmed_guard_v1' and not tgisinternal and tgenabled in ('O','A') and tgfoid='public.store_order_confirmed_guard_v1()'::regprocedure and tgtype=7 and tgqual is null and tgnargs=0 and tgconstraint=0 and tgparentid=0 and tgoldtable is null and tgnewtable is null)
   or has_function_privilege('anon','public.store_order_confirmed_guard_v1()','EXECUTE')
   or has_function_privilege('authenticated','public.store_order_confirmed_guard_v1()','EXECUTE')
   or has_function_privilege('service_role','public.store_order_confirmed_guard_v1()','EXECUTE')
   or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.oid<>(select proowner from pg_catalog.pg_proc where oid=to_regprocedure('public.store_order_confirmed_guard_v1()')) and has_function_privilege(r.oid,'public.store_order_confirmed_guard_v1()','EXECUTE'))
   or not exists(select 1 from pg_catalog.pg_proc where oid=to_regprocedure('public.store_quote_only_legacy_guard_preview_v1()') and md5(prosrc)='21509278787ad9de4cc4deebe991e521' and prosecdef and proowner='postgres'::regrole and proconfig is not distinct from array['search_path=pg_catalog, public']::text[])
   or has_function_privilege('anon','public.store_quote_only_legacy_guard_preview_v1()','EXECUTE')
   or has_function_privilege('authenticated','public.store_quote_only_legacy_guard_preview_v1()','EXECUTE')
   or has_function_privilege('service_role','public.store_quote_only_legacy_guard_preview_v1()','EXECUTE')
   or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.oid<>(select proowner from pg_catalog.pg_proc where oid=to_regprocedure('public.store_quote_only_legacy_guard_preview_v1()')) and has_function_privilege(r.oid,'public.store_quote_only_legacy_guard_preview_v1()','EXECUTE'))
   or not exists(select 1 from pg_catalog.pg_trigger t where t.tgrelid='public.store_shipping_quotes'::regclass and t.tgname='store_quote_only_legacy_guard_preview_v1' and not t.tgisinternal and t.tgenabled in ('O','A') and t.tgfoid=to_regprocedure('public.store_quote_only_legacy_guard_preview_v1()') and t.tgtype=23 and t.tgqual is null and t.tgnargs=1 and octet_length(t.tgargs)=37 and get_byte(t.tgargs,36)=0 and convert_from(substring(t.tgargs from 1 for 36),'UTF8')=new.brand_id::text and t.tgconstraint=0 and t.tgparentid=0 and t.tgoldtable is null and t.tgnewtable is null and array(select v from unnest(t.tgattr::smallint[]) v order by v)=array(select a.attnum::smallint from pg_catalog.pg_attribute a where a.attrelid=t.tgrelid and a.attname in ('provider','brand_id') and not a.attisdropped order by a.attnum))
   then raise exception 'STORE_QUOTE_ONLY_GUARD_REQUIRED';end if;
 end if;
 if tg_op='UPDATE' and old.carrier_quote_only_preview and not new.carrier_quote_only_preview
   and new.document->'shipping'->'enabled' is distinct from 'false'::jsonb
   then raise exception 'STORE_QUOTE_ONLY_CLOSE_SHIPPING_FIRST';end if;
 return new;
end $$;
revoke all on function public.store_quote_only_settings_guard_preview_v1() from public,anon,authenticated,service_role;

-- Legacy M7 creates MERCHANT_POLICY quotes even when old prefixes are still
-- stored. Lock the same settings row as quote/order creation and reject them.
create function public.store_quote_only_legacy_guard_preview_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare restricted boolean;
begin
 if tg_nargs<>1 or tg_argv[0] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'STORE_QUOTE_ONLY_GUARD_REQUIRED';end if;
 -- Ignore other brands before acquiring any settings row lock. The target ID
 -- is fixed at install, so a rename or later slug reuse cannot change scope.
 if new.provider='MERCHANT_POLICY' and new.brand_id::text=tg_argv[0] then
  select carrier_quote_only_preview into restricted from public.store_settings where brand_id=new.brand_id for share;
  if restricted then raise exception 'STORE_QUOTE_ONLY_CARRIER_REQUIRED';end if;
 end if;
 return new;
end $$;
revoke all on function public.store_quote_only_legacy_guard_preview_v1() from public,anon,authenticated,service_role;
do $$declare target uuid;begin
 select brand_id into strict target from pg_temp.store_quote_only_target_pin;
 execute format('create trigger store_quote_only_settings_guard_preview_v1 before insert or update on public.store_settings for each row execute function public.store_quote_only_settings_guard_preview_v1(%L)',target::text);
 execute format('create trigger store_quote_only_legacy_guard_preview_v1 before insert or update of provider,brand_id on public.store_shipping_quotes for each row execute function public.store_quote_only_legacy_guard_preview_v1(%L)',target::text);
end$$;

-- Existing RPC and application permission checks remain required. This helper
-- repeats database actor authorization and uses revision CAS; it never enables
-- shipping, payments, checkout-confirmed, credentials or a carrier.
create function public.store_quote_only_mode_preview_v1(p_brand text,p_actor uuid,p_revision integer,p_enabled boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid;s public.store_settings%rowtype;
begin
 if p_brand is distinct from 'magenta-preview' or p_enabled is null then raise exception 'POS_WEB_DENIED';end if;
 if not exists(select 1 from pg_catalog.pg_proc where oid=to_regprocedure('public.store_actor_m7(uuid,uuid)') and md5(prosrc)='6b3c861efe6b421001f4da17455dd5ec' and prosecdef and proowner='postgres'::regrole and proconfig is not distinct from array['search_path=public']::text[])
  or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.oid<>(select proowner from pg_catalog.pg_proc where oid=to_regprocedure('public.store_actor_m7(uuid,uuid)')) and has_function_privilege(r.oid,'public.store_actor_m7(uuid,uuid)','EXECUTE'))
  then raise exception 'STORE_QUOTE_ONLY_ACTOR_GUARD_REQUIRED';end if;
 select id into b from public.brands where slug=p_brand and status='active' for update;
 if b is null then raise exception 'POS_WEB_DENIED';end if;
 perform public.store_actor_m7(b,p_actor);
 select * into s from public.store_settings where brand_id=b for update;
 if not found or p_revision is null or p_revision<>s.revision then raise exception 'POS_WEB_CONFLICT';end if;
 if s.carrier_quote_only_preview is distinct from p_enabled then
  update public.store_settings set carrier_quote_only_preview=p_enabled,revision=revision+1,updated_by=p_actor,updated_at=clock_timestamp()
  where brand_id=b returning * into s;
 end if;
 return jsonb_build_object('revision',s.revision,'quoteOnly',s.carrier_quote_only_preview);
end $$;
revoke all on function public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean) to service_role;
-- Default privileges may grant other named roles, not just PUBLIC. Remove only
-- grants on these three newly-created functions and fail on inherited access.
do $$declare f regprocedure;grant_role record;begin
 foreach f in array array['public.store_quote_only_settings_guard_preview_v1()'::regprocedure,'public.store_quote_only_legacy_guard_preview_v1()'::regprocedure,'public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)'::regprocedure] loop
  for grant_role in select distinct roles.rolname from pg_catalog.pg_proc p cross join lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a join pg_catalog.pg_roles roles on roles.oid=a.grantee
   where p.oid=f and a.grantee<>p.proowner and not (f='public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)'::regprocedure and roles.rolname='service_role') loop
   execute format('revoke all on function %s from %I',f,grant_role.rolname);
  end loop;
 end loop;
 if has_function_privilege('anon','public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE')
  or has_function_privilege('authenticated','public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE')
  or not has_function_privilege('service_role','public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE')
  or has_function_privilege('anon','public.store_quote_only_settings_guard_preview_v1()','EXECUTE')
  or has_function_privilege('authenticated','public.store_quote_only_settings_guard_preview_v1()','EXECUTE')
  or has_function_privilege('service_role','public.store_quote_only_settings_guard_preview_v1()','EXECUTE')
  or has_function_privilege('anon','public.store_quote_only_legacy_guard_preview_v1()','EXECUTE')
  or has_function_privilege('authenticated','public.store_quote_only_legacy_guard_preview_v1()','EXECUTE')
  or has_function_privilege('service_role','public.store_quote_only_legacy_guard_preview_v1()','EXECUTE')
  or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.rolname<>'service_role' and r.oid<>(select proowner from pg_catalog.pg_proc where oid='public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)'::regprocedure) and has_function_privilege(r.oid,'public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE'))
  or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.oid<>(select proowner from pg_catalog.pg_proc where oid='public.store_quote_only_settings_guard_preview_v1()'::regprocedure) and has_function_privilege(r.oid,'public.store_quote_only_settings_guard_preview_v1()','EXECUTE'))
  or exists(select 1 from pg_catalog.pg_roles r where not r.rolsuper and r.oid<>(select proowner from pg_catalog.pg_proc where oid='public.store_quote_only_legacy_guard_preview_v1()'::regprocedure) and has_function_privilege(r.oid,'public.store_quote_only_legacy_guard_preview_v1()','EXECUTE'))
  then raise exception 'STORE_QUOTE_ONLY_ACL_UNSAFE';end if;
end$$;
commit;
