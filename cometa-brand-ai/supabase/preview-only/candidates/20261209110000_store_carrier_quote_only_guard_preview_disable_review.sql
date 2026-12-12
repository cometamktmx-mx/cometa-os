-- Preview-only compensatory DISABLE: retains the column, triggers and grants.
-- No data or dependent objects are dropped. Close shipping, switch quote-only
-- off and drain in-flight requests before starting. Reactivation needs another
-- reviewed migration; this file is not a full uninstall.
begin;
do $$begin raise exception 'STORE_QUOTE_ONLY_REVIEW_ONLY';end$$;
set local lock_timeout = '3s';
set local statement_timeout = '5s';
do $$ begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
  or current_user<>'postgres' or current_database()<>'postgres'
  or md5((select system_identifier::text from pg_catalog.pg_control_system())) is distinct from '3ee03d461b5506ecec14d7875c6674d3'
  then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
end $$;
-- Do not wait holding one shared table while another session holds quotes and
-- waits for settings. NOWAIT aborts if any settings transaction is active.
lock table public.store_settings in access exclusive mode nowait;
do $$ begin
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='carrier_quote_only_preview' and data_type='boolean' and is_nullable='NO')
  or exists(select 1 from public.store_settings where carrier_quote_only_preview is distinct from false)
  or exists(select 1 from pg_constraint where conrelid='public.store_settings'::regclass and conname='store_quote_only_disabled_preview')
  then raise exception 'STORE_QUOTE_ONLY_ROLLBACK_BLOCKED';end if;
end $$;
alter table public.store_settings add constraint store_quote_only_disabled_preview check (carrier_quote_only_preview=false) not valid;
alter table public.store_settings validate constraint store_quote_only_disabled_preview;
commit;
