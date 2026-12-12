#!/bin/sh
set -eu
export PATH="/usr/lib/postgresql/17/bin:$PATH" PGHOST=127.0.0.1 PGPORT=55432 PGUSER=postgres PGDATABASE=postgres
initdb -D /tmp/sync-restore-pg --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/sync-restore-pg -o "-c listen_addresses=127.0.0.1 -c port=55432 -c unix_socket_directories=/tmp" -w start >/dev/null
trap 'pg_ctl -D /tmp/sync-restore-pg -m immediate -w stop >/dev/null 2>&1 || true' EXIT
mkdir /tmp/candidate
sed 's/2600:1f14:90b:6000:0:5963:da10:e897/127.0.0.1/g' /candidate-readonly/20261208223000_preview_test_activate_m9.sql > /tmp/candidate/20261208223000_preview_test_activate_m9.sql
p(){ psql -X -q -v ON_ERROR_STOP=1 "$@"; }
wait_marker(){ for n in $(seq 1 50);do value=$(p -Atc 'select pg_try_advisory_lock(8421)');if [ "$value" = f ];then return 0;fi;sleep 0.1;done;echo 'FAIL sync marker';exit 1; }
p -f /inputs/preview_test_activate_m9_synthetic.sql >/dev/null
actor=00000000-0000-0000-0000-000000000001;brand=00000000-0000-0000-0000-000000000002
activate="select store_preview_test_activate_m9('$actor','acct_synthetic',(select updated_at from store_payment_accounts where brand_id='$brand' and mode='test'));"
restore="select store_preview_test_restore_m9('$actor');"
p -c "delete from store_orders;create function store_payment_sync_m9(p_brand uuid,p_mode text,p_account text,p_charges boolean,p_payouts boolean,p_details boolean) returns void language plpgsql as \$\$begin update store_payment_accounts set charges_enabled=p_charges,payouts_enabled=p_payouts,details_submitted=p_details,updated_at=now() where brand_id=p_brand and mode=p_mode and stripe_account_id=p_account;if not found then raise exception 'STORE_CONNECT_ACCOUNT_MISMATCH';end if;end\$\$;$activate" >/dev/null
# Sync locks first; restore must wait, then preserve the new observation time.
p -c "begin;select store_payment_sync_m9('$brand','test','acct_synthetic',true,true,true);select pg_advisory_xact_lock(8421);select pg_sleep(2);commit;" >/tmp/sync-first 2>&1 & first=$!
wait_marker
p -c "$restore" >/dev/null
wait "$first"
check=$(p -Atc "select not active and preview_test_activation_snapshot is null and updated_at>'2026-01-01'::timestamptz from store_payment_accounts where brand_id='$brand' and mode='test'")
[ "$check" = t ] || { echo 'FAIL sync-first restore';exit 1; }
# Restore locks first; later webhook must still update capabilities after commit.
p -c "$activate" >/dev/null
p -c "begin;$restore select pg_advisory_xact_lock(8421);select pg_sleep(2);commit;" >/tmp/restore-first 2>&1 & first=$!
wait_marker
p -c "select store_payment_sync_m9('$brand','test','acct_synthetic',true,true,true);" >/dev/null
wait "$first"
check=$(p -Atc "select not active and preview_test_activation_snapshot is null and charges_enabled from store_payment_accounts where brand_id='$brand' and mode='test'")
[ "$check" = t ] || { echo 'FAIL restore-first webhook';exit 1; }
# Capability change commits while restore waits: restore must reject CAS.
p -c "$activate" >/dev/null
p -c "begin;select store_payment_sync_m9('$brand','test','acct_synthetic',false,true,true);select pg_advisory_xact_lock(8421);select pg_sleep(2);commit;" >/tmp/changed-first 2>&1 & first=$!
wait_marker
if p -c "$restore" >/tmp/changed-restore 2>&1;then echo 'FAIL capability change accepted';exit 1;fi
wait "$first"
grep -q STORE_PREVIEW_RESTORE_CONFLICT /tmp/changed-restore
check=$(p -Atc "select active and not charges_enabled and preview_test_activation_snapshot is not null from store_payment_accounts where brand_id='$brand' and mode='test'")
[ "$check" = t ] || { echo 'FAIL capability change lost';exit 1; }
echo 'PASS two-session sync before/after restore; capability change preserved and CAS rejected. Synthetic stub only.'
