#!/bin/sh
set -eu
export PATH="/usr/lib/postgresql/17/bin:$PATH" PGHOST=127.0.0.2 PGPORT=55432 PGUSER=postgres PGDATABASE=postgres
initdb -D /tmp/cluster-guard-pg --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/cluster-guard-pg -o "-c listen_addresses=127.0.0.1,127.0.0.2 -c port=55432 -c unix_socket_directories=/tmp" -w start >/dev/null
trap 'pg_ctl -D /tmp/cluster-guard-pg -m immediate -w stop >/dev/null 2>&1 || true' EXIT
mkdir /tmp/candidate
sed 's/2600:1f14:90b:6000:0:5963:da10:e897/127.0.0.2/g' /candidate-readonly/20261208223000_preview_test_activate_m9.sql > /tmp/candidate/20261208223000_preview_test_activate_m9.sql
# Only fixtures prior to first DO block; the full original regression follows.
awk '/^do \$\$/{exit}{print}' /inputs/preview_test_activate_m9_synthetic.sql > /tmp/setup.sql
awk 'f{print} /^do \$\$/{f=1;print}' /inputs/preview_test_activate_m9_synthetic.sql > /tmp/regression.sql
p(){ psql -X -q -v ON_ERROR_STOP=1 "$@"; }
p -f /tmp/setup.sql >/dev/null
cluster=$(p -Atc "select md5(system_identifier::text) from pg_control_system()")
started=$(p -Atc "select to_char(pg_postmaster_start_time() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
activate_hash=$(p -Atc "select md5(prosrc) from pg_proc where oid='public.store_preview_test_activate_m9(uuid,text,timestamptz)'::regprocedure")
restore_hash=$(p -Atc "select md5(prosrc) from pg_proc where oid='public.store_preview_test_restore_m9(uuid)'::regprocedure")
# Substitute only environment identity and original body hashes in an ephemeral
# copy, because the synthetic baseline itself has a loopback-only IP guard.
sed -e "s/2600:1f14:90b:6000:0:5963:da10:e897/127.0.0.2/g" \
 -e "s/3ee03d461b5506ecec14d7875c6674d3/$cluster/g" \
 -e "s/2026-12-01T14:32:16.777227Z/$started/g" \
 -e "s/a3e1a5b1b238d0b8615aa84daee9450b/$activate_hash/g" \
 -e "s/ec08a783ddf2a3dbfdcf2e8b56e66497/$restore_hash/g" \
 /candidate-readonly/20261208224500_preview_test_cluster_guard_m9.sql > /tmp/corrected.sql
sed "s/$cluster/00000000000000000000000000000000/g" /tmp/corrected.sql > /tmp/wrong-cluster.sql
if p -f /tmp/wrong-cluster.sql >/tmp/expected-failure 2>&1;then echo 'FAIL wrong cluster accepted';exit 1;fi
grep -q PREVIEW_TARGET_NOT_CONFIRMED /tmp/expected-failure
sed "s/$started/2000-01-01T00:00:00.000000Z/g" /tmp/corrected.sql > /tmp/wrong-start.sql
if p -f /tmp/wrong-start.sql >/tmp/expected-failure 2>&1;then echo 'FAIL wrong instance start accepted';exit 1;fi
grep -q PREVIEW_TARGET_NOT_CONFIRMED /tmp/expected-failure
sed "s/$activate_hash/00000000000000000000000000000000/g" /tmp/corrected.sql > /tmp/wrong-body.sql
if p -f /tmp/wrong-body.sql >/tmp/expected-failure 2>&1;then echo 'FAIL changed baseline accepted';exit 1;fi
grep -q PREVIEW_GUARD_BASE_CHANGED /tmp/expected-failure
p -c 'grant execute on function public.store_preview_test_activate_m9(uuid,text,timestamptz) to anon'
if p -f /tmp/corrected.sql >/tmp/expected-failure 2>&1;then echo 'FAIL unsafe ACL accepted';exit 1;fi
grep -q PREVIEW_GUARD_ACL_CHANGED /tmp/expected-failure
p -c 'revoke execute on function public.store_preview_test_activate_m9(uuid,text,timestamptz) from anon'
p -f /tmp/corrected.sql >/dev/null
# Emulate PostgREST's authenticator session and service role on its loopback
# TCP path; neither a wrong session nor a wrong role may enter the function.
actor=00000000-0000-0000-0000-000000000001
call="select public.store_preview_test_activate_m9('$actor','acct_synthetic','2026-01-01 00:00:00+00');"
p -c 'create role authenticator; create role other_transport; grant service_role to authenticator, other_transport; grant anon to authenticator'
if PGHOST=127.0.0.1 p -c "set role service_role; $call" >/tmp/expected-failure 2>&1;then echo 'FAIL unexpected session accepted';exit 1;fi
grep -q PREVIEW_TARGET_NOT_CONFIRMED /tmp/expected-failure
if PGHOST=127.0.0.1 p -c "set session authorization other_transport; set role service_role; $call" >/tmp/expected-failure 2>&1;then echo 'FAIL foreign session accepted';exit 1;fi
grep -q PREVIEW_TARGET_NOT_CONFIRMED /tmp/expected-failure
if PGHOST=127.0.0.1 p -c "set session authorization authenticator; set role anon; $call" >/tmp/expected-failure 2>&1;then echo 'FAIL anon accepted';exit 1;fi
grep -q 'permission denied' /tmp/expected-failure
PGHOST=127.0.0.1 p -c "set session authorization authenticator; set role service_role; $call select public.store_preview_test_restore_m9('$actor');" >/dev/null
# Original regressions cover CAS, actor, orders, refunds and other brands.
p -f /tmp/regression.sql >/dev/null
# A real restart must fail closed even with a valid pre-restart snapshot.
timestamp=$(p -Atc "select updated_at from public.store_payment_accounts where brand_id='00000000-0000-0000-0000-000000000002' and mode='test'")
call="select public.store_preview_test_activate_m9('$actor','acct_synthetic','$timestamp');"
PGHOST=127.0.0.1 p -c "set session authorization authenticator; set role service_role; $call" >/dev/null
fixed_activate_hash=$(p -Atc "select md5(prosrc) from pg_proc where oid='public.store_preview_test_activate_m9(uuid,text,timestamptz)'::regprocedure")
fixed_restore_hash=$(p -Atc "select md5(prosrc) from pg_proc where oid='public.store_preview_test_restore_m9(uuid)'::regprocedure")
pg_ctl -D /tmp/cluster-guard-pg -m fast -w restart >/dev/null
new_started=$(p -Atc "select to_char(pg_postmaster_start_time() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
if [ "$new_started" = "$started" ];then echo 'FAIL restart did not change instance time';exit 1;fi
restore="select public.store_preview_test_restore_m9('$actor');"
if PGHOST=127.0.0.1 p -c "set session authorization authenticator; set role service_role; $restore" >/tmp/expected-failure 2>&1;then echo 'FAIL restart accepted without re-pin';exit 1;fi
grep -q PREVIEW_TARGET_NOT_CONFIRMED /tmp/expected-failure
# Test the actual generated re-pin, substituting only cluster identity and
# synthetic input placeholders after the real restart in this disposable DB.
sed -e "s/2600:1f14:90b:6000:0:5963:da10:e897/127.0.0.2/g" \
 -e "s/3ee03d461b5506ecec14d7875c6674d3/$cluster/g" \
 -e "s/2026-12-01T14:32:16.777227Z/$started/g" \
 -e "s/2099-01-01T00:00:00.000000Z/$new_started/g" \
 -e "s/0123456789abcdef0123456789abcdef/$fixed_activate_hash/g" \
 -e "s/fedcba9876543210fedcba9876543210/$fixed_restore_hash/g" \
 /candidate-readonly/20991231235959_preview_test_cluster_guard_repin_m9.sql > /tmp/repin.sql
p -c "update public.store_payment_accounts set charges_enabled=false where brand_id='00000000-0000-0000-0000-000000000002' and mode='test'"
if p -f /tmp/repin.sql >/tmp/expected-failure 2>&1;then echo 'FAIL re-pin accepted modified account';exit 1;fi
grep -q PREVIEW_GUARD_SCOPE_CHANGED /tmp/expected-failure || { cat /tmp/expected-failure; exit 1; }
p -c "update public.store_payment_accounts set charges_enabled=true where brand_id='00000000-0000-0000-0000-000000000002' and mode='test'"
p -f /tmp/repin.sql >/dev/null
PGHOST=127.0.0.1 p -c "set session authorization authenticator; set role service_role; $restore" >/dev/null
if [ "$(p -Atc "select not active and preview_test_activation_snapshot is null from public.store_payment_accounts where brand_id='00000000-0000-0000-0000-000000000002' and mode='test'")" != t ];then echo 'FAIL restore after re-pin';exit 1;fi
echo 'PASS corrective guard: synthetic cluster/start/ACL/baseline, session/role, original regressions, restart fail-closed and active-snapshot re-pin/restore; no remote I/O.'
