#!/bin/sh
set -eu
export PATH="/usr/lib/postgresql/17/bin:$PATH" PGHOST=127.0.0.1 PGPORT=55432 PGUSER=postgres PGDATABASE=postgres
initdb -D /tmp/rollback-pg --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/rollback-pg -o "-c listen_addresses=127.0.0.1 -c port=55432 -c unix_socket_directories=/tmp" -w start >/dev/null
trap 'pg_ctl -D /tmp/rollback-pg -m immediate -w stop >/dev/null 2>&1 || true' EXIT
mkdir /tmp/candidate
sed 's/2600:1f14:90b:6000:0:5963:da10:e897/127.0.0.1/g' /candidate-readonly/20261208223000_preview_test_activate_m9.sql > /tmp/candidate/20261208223000_preview_test_activate_m9.sql
sed 's/2600:1f14:90b:6000:0:5963:da10:e897/127.0.0.1/g' /rollback-readonly/20261208223000_preview_test_activate_m9_rollback.sql > /tmp/rollback.sql
p(){ psql -X -q -v ON_ERROR_STOP=1 "$@"; }
p -f /inputs/preview_test_activate_m9_synthetic.sql >/dev/null
actor=00000000-0000-0000-0000-000000000001
brand=00000000-0000-0000-0000-000000000002
activate="select store_preview_test_activate_m9('$actor','acct_synthetic',(select updated_at from store_payment_accounts where brand_id='$brand' and mode='test'));"
restore="select store_preview_test_restore_m9('$actor');"
intact(){ [ "$(p -Atc "select (to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamptz)') is not null and exists(select 1 from pg_trigger where tgname='store_preview_test_sync_snapshot_m9') and exists(select 1 from information_schema.columns where table_name='store_payment_accounts' and column_name='preview_test_activation_snapshot'))")" = t ]; }
expect_failure(){ if p -f /tmp/rollback.sql >/tmp/expected-failure 2>&1;then echo 'FAIL rollback accepted unsafe state';exit 1;fi;intact; }
p -c "delete from store_orders; $activate"
expect_failure
grep -q PREVIEW_ROLLBACK_NOT_RECONCILED /tmp/expected-failure
p -c "$restore insert into store_orders(brand_id,status,refund_required,finance_refunds_v1) values('$brand','PENDING',false,'{}');"
expect_failure
grep -q PREVIEW_ROLLBACK_NOT_RECONCILED /tmp/expected-failure
p -c "delete from store_orders; create view synthetic_dependency as select public.store_preview_test_unresolved_m9('$brand'::uuid);"
expect_failure
grep -q 'depend' /tmp/expected-failure
p -c 'drop view synthetic_dependency'
before=$(p -Atc "select md5(string_agg((to_jsonb(a)-'preview_test_activation_snapshot')::text,',' order by brand_id,mode)) from store_payment_accounts a")
# Inject a local-only synchronization point; the reviewed rollback file stays unchanged.
sed '/^lock table public.store_payment_accounts in access exclusive mode;$/a select pg_advisory_xact_lock(8421); select pg_sleep(2);' /tmp/rollback.sql > /tmp/race-rollback.sql
p -f /tmp/race-rollback.sql >/tmp/rollback-race.out 2>&1 & first=$!
for n in $(seq 1 50);do marker=$(p -Atc 'select pg_try_advisory_lock(8421)');if [ "$marker" = f ];then break;fi;sleep 0.1;done
if [ "$marker" != f ];then echo 'FAIL race synchronization';exit 1;fi
if p -c "$activate" >/tmp/activate-race.out 2>&1;then echo 'FAIL activation after rollback';exit 1;fi
wait "$first"
after=$(p -Atc "select md5(string_agg(to_jsonb(a)::text,',' order by brand_id,mode)) from store_payment_accounts a")
if [ "$before" != "$after" ];then echo 'FAIL account data changed';exit 1;fi
if [ "$(p -Atc "select to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamptz)') is null and not exists(select 1 from information_schema.columns where table_name='store_payment_accounts' and column_name='preview_test_activation_snapshot')")" != t ];then echo 'FAIL objects remain';exit 1;fi
echo 'PASS rollback: unsafe state and dependency reject atomically; concurrent activation fails; account data preserved. Synthetic database only.'
