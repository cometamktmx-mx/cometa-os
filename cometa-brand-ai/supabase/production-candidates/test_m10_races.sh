#!/bin/sh
# Disposable local PostgreSQL only; /inputs contains synthetic scripts.
set -eu
export PATH=/usr/lib/postgresql/17/bin:$PATH
initdb -D /tmp/m10-race-pg --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/m10-race-pg -o '-c listen_addresses= -c unix_socket_directories=/tmp' -w start >/dev/null
trap 'pg_ctl -D /tmp/m10-race-pg -m immediate stop >/dev/null 2>&1 || true' EXIT
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /inputs/pre.sql >/tmp/pre.log
P="psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres"
wait_lock() {
  i=0
  while [ "$($P -Atc "select count(*) from pg_locks where relation='public.store_settings'::regclass and mode='$1' and granted")" = 0 ]; do
    i=$((i+1)); [ "$i" -lt 100 ] || { echo 'lock wait synchronization failed'; exit 1; }; sleep .05
  done
}
# A synthetic target does not match the production IP guard. Hold a conflicting
# lock longer than lock_timeout: wrong-target detection must fire first.
$P -c 'begin; lock table public.store_settings in access exclusive mode; select pg_sleep(4); commit;' >/tmp/target-lock.log 2>&1 &
target_lock=$!
wait_lock AccessExclusiveLock
if $P -f /inputs/wrong-target.sql >/tmp/target-fail.log 2>&1; then echo 'wrong target passed'; exit 1; fi
grep -q 'M10_TARGET_NOT_CONFIRMED' /tmp/target-fail.log || { cat /tmp/target-fail.log; exit 1; }
wait "$target_lock"
# The updater acquires a lock first. Rollback must time out; it must not proceed
# from a stale false flag while that update is uncommitted.
$P -c "begin; update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001'; select pg_sleep(4); commit;" >/tmp/update-first.log 2>&1 &
first=$!
wait_lock RowExclusiveLock
if $P -f /inputs/rollback.sql >/tmp/rollback-fail.log 2>&1; then echo 'rollback passed while an update held the lock'; exit 1; fi
grep -q 'lock timeout' /tmp/rollback-fail.log || { cat /tmp/rollback-fail.log; exit 1; }
wait "$first"
$P -c 'update store_settings set location_m10_enabled=false;'
$P -c 'alter table store_settings alter column location_m10_enabled drop not null;'
if $P -f /inputs/rollback.sql >/tmp/drift-fail.log 2>&1; then echo 'rollback passed with flag metadata drift'; exit 1; fi
grep -q 'M10_FLAG_DEFINITION_CHANGED' /tmp/drift-fail.log || { cat /tmp/drift-fail.log; exit 1; }
$P -c 'alter table store_settings alter column location_m10_enabled set not null;'
# The rollback takes the table lock first, installs a false-only constraint,
# and deliberately pauses before commit. A concurrent update must wait and
# then fail against the constraint, not silently activate a legacy deployment.
$P -f /inputs/rollback.sql >/tmp/rollback-ok.log 2>&1 &
second=$!
wait_lock AccessExclusiveLock
if $P -c "update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';" >/tmp/update-fail.log 2>&1; then echo 'update passed after rollback'; exit 1; fi
grep -q 'store_settings_location_m10_disabled_after_rollback' /tmp/update-fail.log || { cat /tmp/update-fail.log; exit 1; }
wait "$second"
$P -c 'alter table store_settings alter column location_m10_enabled drop not null;'
if $P -c "update store_settings set location_m10_enabled=null where brand_id='00000000-0000-0000-0000-000000000001';" >/tmp/null-fail.log 2>&1; then echo 'null flag passed rollback constraint'; exit 1; fi
grep -q 'store_settings_location_m10_disabled_after_rollback' /tmp/null-fail.log || { cat /tmp/null-fail.log; exit 1; }
$P -c 'alter table store_settings alter column location_m10_enabled set not null;'
$P -f /inputs/post.sql
echo 'PASS: wrong target, update race, definition drift and NULL flag rejected; legacy state restored'
