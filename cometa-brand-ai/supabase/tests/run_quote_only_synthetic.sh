#!/bin/sh
# Only runs inside disposable PostgreSQL with an isolated Unix socket and no network.
set -eu
export PATH=/usr/lib/postgresql/17/bin:$PATH
initdb -D /tmp/quote-only-db --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/quote-only-db -o '-c listen_addresses= -c unix_socket_directories=/tmp' -w start >/dev/null
trap 'pg_ctl -D /tmp/quote-only-db -m immediate stop >/dev/null 2>&1 || true' EXIT
psqlq='psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres'
# Measure installation with another brand's quote already in flight, then
# hold the synthetic DDL transaction open and measure new quote/claim writes.
createdb -h /tmp -U postgres quote_probe
probe='psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d quote_probe'
$probe -f /scratch/setup-only.sql
for file in original-migration.sql original-rollback.sql; do
 if $probe -f "/scratch/$file" >/tmp/quote-review-barrier 2>&1;then echo 'FAIL review-only candidate executed';exit 1;fi
 if ! grep -q STORE_QUOTE_ONLY_REVIEW_ONLY /tmp/quote-review-barrier;then cat /tmp/quote-review-barrier;exit 1;fi
done
# An unrelated role inheriting service_role would inherit RPC execution even
# after direct default grants are revoked. Reject the migration atomically.
$probe -c 'create role inherited_role inherit;grant service_role to inherited_role'
if $probe -f /scratch/migration.sql >/tmp/quote-inherited-acl 2>&1;then echo 'FAIL inherited grant accepted';exit 1;fi
if ! grep -q STORE_QUOTE_ONLY_ACL_UNSAFE /tmp/quote-inherited-acl;then cat /tmp/quote-inherited-acl;exit 1;fi
$probe -c 'revoke service_role from inherited_role;drop role inherited_role'
$probe -c "begin; insert into store_shipping_quotes(brand_id,provider) values('22222222-2222-4222-8222-222222222222','MERCHANT_POLICY'); select pg_advisory_xact_lock(91423);select pg_sleep(1);commit" >/tmp/quote-install-inflight 2>&1 & inflight=$!
ready=false
for attempt in 1 2 3 4 5 6 7 8 9 10; do
 if [ "$($probe -t -A -c 'select pg_try_advisory_lock(91423)')" = f ]; then ready=true;break;fi
 sleep 0.1
done
if [ "$ready" != true ]; then echo 'FAIL could not synchronize install';exit 1;fi
$probe -f /scratch/migration-hold.sql >/tmp/quote-install-held 2>&1 & installer=$!
wait "$inflight"
ready=false
for attempt in 1 2 3 4 5 6 7 8 9 10; do
 if [ "$($probe -t -A -c 'select pg_try_advisory_lock(91422)')" = f ]; then ready=true;break;fi
 sleep 0.1
done
if [ "$ready" != true ]; then cat /tmp/quote-install-held;echo 'FAIL installation did not reach held DDL';exit 1;fi
for provider in MERCHANT_POLICY CARRIER_CLAIM_V1; do
 if $probe -c "set lock_timeout='300ms';insert into store_shipping_quotes(brand_id,provider) values('22222222-2222-4222-8222-222222222222','$provider')" >/tmp/quote-install-blocked 2>&1; then echo "FAIL install did not block $provider";exit 1;fi
 if ! grep -q 'lock timeout' /tmp/quote-install-blocked;then cat /tmp/quote-install-blocked;exit 1;fi
done
wait "$installer"
dropdb -h /tmp -U postgres quote_probe
echo 'PASS installation waits for an existing quote; its uncommitted DDL blocks other-brand quote and claim for >300ms.'
# Installer owns the verified brand row first. Pause between trigger DDL; a
# concurrent rename cannot proceed, and both trigger arguments remain equal.
createdb -h /tmp -U postgres quote_install_first
installfirst='psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d quote_install_first'
$installfirst -f /scratch/setup-only.sql
if $installfirst -f /scratch/migration-wrong-identity.sql >/tmp/quote-wrong-identity 2>&1;then echo 'FAIL wrong brand accepted';exit 1;fi
if ! grep -q PREVIEW_EXPECTED_BRAND_ID_MISMATCH /tmp/quote-wrong-identity;then cat /tmp/quote-wrong-identity;exit 1;fi
$installfirst -f /scratch/migration-identity-hold.sql >/tmp/quote-identity-installer 2>&1 & identityjob=$!
ready=false
for attempt in 1 2 3 4 5 6 7 8 9 10;do
 if [ "$($installfirst -t -A -c 'select pg_try_advisory_lock(91425)')" = f ];then ready=true;break;fi
 sleep 0.1
done
if [ "$ready" != true ];then cat /tmp/quote-identity-installer;echo 'FAIL identity lock not held';exit 1;fi
if $installfirst -c "set lock_timeout='300ms';update brands set slug='renamed-preview' where id='11111111-1111-4111-8111-111111111111'" >/tmp/quote-rename-blocked 2>&1;then echo 'FAIL rename bypassed installer row lock';exit 1;fi
if ! grep -q 'lock timeout' /tmp/quote-rename-blocked;then cat /tmp/quote-rename-blocked;exit 1;fi
wait "$identityjob"
$installfirst -c "do \$\$declare a text;b text;begin select convert_from(substring(tgargs from 1 for 36),'UTF8') into a from pg_trigger where tgname='store_quote_only_settings_guard_preview_v1';select convert_from(substring(tgargs from 1 for 36),'UTF8') into b from pg_trigger where tgname='store_quote_only_legacy_guard_preview_v1';if a is distinct from '11111111-1111-4111-8111-111111111111' or a is distinct from b then raise exception 'TRIGGER_ID_MISMATCH';end if;end\$\$"
dropdb -h /tmp -U postgres quote_install_first
# Rename/reassignment owns the row first. Installation must not adopt the
# newly reassigned slug: it waits for the old row and then aborts atomically.
createdb -h /tmp -U postgres quote_rename_first
renamefirst='psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d quote_rename_first'
$renamefirst -f /scratch/setup-only.sql
$renamefirst -c "begin;update brands set slug='renamed-preview' where id='11111111-1111-4111-8111-111111111111';update brands set slug='magenta-preview' where id='22222222-2222-4222-8222-222222222222';select pg_advisory_xact_lock(91426);select pg_sleep(1);commit" >/tmp/quote-rename-first 2>&1 & renamejob=$!
ready=false
for attempt in 1 2 3 4 5 6 7 8 9 10;do
 if [ "$($renamefirst -t -A -c 'select pg_try_advisory_lock(91426)')" = f ];then ready=true;break;fi
 sleep 0.1
done
if [ "$ready" != true ];then echo 'FAIL rename lock not held';exit 1;fi
if $renamefirst -f /scratch/migration.sql >/tmp/quote-rename-installer 2>&1;then echo 'FAIL reassigned slug was accepted';exit 1;fi
if ! grep -q PREVIEW_EXPECTED_BRAND_ID_MISMATCH /tmp/quote-rename-installer;then cat /tmp/quote-rename-installer;exit 1;fi
wait "$renamejob"
$renamefirst -c "do \$\$begin if exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='carrier_quote_only_preview') or exists(select 1 from pg_trigger where tgname in ('store_quote_only_settings_guard_preview_v1','store_quote_only_legacy_guard_preview_v1')) then raise exception 'PARTIAL_INSTALL';end if;end\$\$"
dropdb -h /tmp -U postgres quote_rename_first
echo 'PASS verified UUID pin and concurrent rename/reassignment in both lock orders.'
$psqlq -f /inputs/store_quote_only_synthetic.sql
# Lock the target settings row. An unrelated brand must still quote without
# waiting for it; compensatory disable must fail immediately rather than wait.
$psqlq -c "begin; select pg_advisory_xact_lock(91421); select 1 from store_settings where brand_id='11111111-1111-4111-8111-111111111111' for update; select pg_sleep(2); commit" >/tmp/quote-only-target-lock 2>&1 & lockholder=$!
ready=false
for attempt in 1 2 3 4 5 6 7 8 9 10; do
 if [ "$($psqlq -t -A -c 'select pg_try_advisory_lock(91421)')" = f ]; then ready=true; break; fi
 sleep 0.1
done
if [ "$ready" != true ]; then echo 'FAIL could not synchronize lock test'; exit 1; fi
$psqlq -c "set lock_timeout='300ms'; select public.store_quote_m7('other-brand',repeat('a',64),'[]','{\"country\":\"MX\",\"postalCode\":\"06000\"}','SHIPPING','STRIPE',repeat('b',64))" >/tmp/quote-only-other-brand
if $psqlq -f /scratch/rollback.sql >/tmp/quote-only-nowait 2>&1; then echo 'FAIL rollback waited or installed while row locked'; exit 1; fi
if ! grep -q 'could not obtain lock' /tmp/quote-only-nowait; then cat /tmp/quote-only-nowait; exit 1; fi
wait "$lockholder"
# Reproduce the real registration lock order: settings FOR SHARE, quote INSERT,
# then an open transaction. NOWAIT disable must abort immediately for either
# the target or another brand, rather than deadlocking with the quote writer.
for brand in 11111111-1111-4111-8111-111111111111 22222222-2222-4222-8222-222222222222; do
 $psqlq -c "begin;select 1 from store_settings where brand_id='$brand' for share;insert into store_shipping_quotes(brand_id,provider) values('$brand','SKYDROPX');select pg_advisory_xact_lock(91424);select pg_sleep(1);commit" >/tmp/quote-disable-inflight 2>&1 & quotejob=$!
 ready=false
 for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if [ "$($psqlq -t -A -c 'select pg_try_advisory_lock(91424)')" = f ];then ready=true;break;fi
  sleep 0.1
 done
 if [ "$ready" != true ];then echo 'FAIL could not synchronize quote writer';exit 1;fi
 if $psqlq -f /scratch/rollback.sql >/tmp/quote-disable-inflight-check 2>&1;then echo 'FAIL rollback during quote';exit 1;fi
 if ! grep -q 'could not obtain lock' /tmp/quote-disable-inflight-check;then cat /tmp/quote-disable-inflight-check;exit 1;fi
 wait "$quotejob"
done
# Renaming the original brand and reusing its slug cannot move the guard to a
# different UUID or allow a fixed-price quote for the original brand.
$psqlq -c "update brands set slug='renamed-preview' where id='11111111-1111-4111-8111-111111111111'; update brands set slug='magenta-preview' where id='22222222-2222-4222-8222-222222222222'"
if $psqlq -c "insert into store_shipping_quotes(brand_id,provider) values('11111111-1111-4111-8111-111111111111','MERCHANT_POLICY')" >/tmp/quote-only-rename-target 2>&1; then echo 'FAIL renamed target lost guard'; exit 1; fi
if ! grep -q STORE_QUOTE_ONLY_CARRIER_REQUIRED /tmp/quote-only-rename-target; then cat /tmp/quote-only-rename-target; exit 1; fi
$psqlq -c "insert into store_shipping_quotes(brand_id,provider) values('22222222-2222-4222-8222-222222222222','MERCHANT_POLICY'); update brands set slug='other-brand' where id='22222222-2222-4222-8222-222222222222'; update brands set slug='magenta-preview' where id='11111111-1111-4111-8111-111111111111'"
# Restore a valid legacy prefix in synthetic data: this proves the guard rather
# than an empty-prefix coverage error blocks old fixed-price quotes.
$psqlq -c "update store_settings set document=jsonb_set(document,'{shipping,postalPrefixes}','[\"06\"]') where brand_id='11111111-1111-4111-8111-111111111111'"
call="select public.store_quote_m7('magenta-preview',repeat('a',64),'[]','{\"country\":\"MX\",\"postalCode\":\"06000\"}','SHIPPING','STRIPE',repeat('b',64))"
# Writer closes shipping and deactivates the mode first; the queued old quote
# must observe closed shipping once the row lock is released.
$psqlq -c "begin; update store_settings set document=jsonb_set(document,'{shipping,enabled}','false'),carrier_quote_only_preview=false where brand_id='11111111-1111-4111-8111-111111111111'; select pg_sleep(1); commit" >/tmp/quote-only-race1-writer 2>&1 & writer=$!
sleep 0.2
if $psqlq -c "$call" >/tmp/quote-only-race1-reader 2>&1; then echo 'FAIL race1 accepted legacy quote'; exit 1; fi
wait "$writer"
if ! grep -q STORE_SHIPPING_REQUIRED /tmp/quote-only-race1-reader; then cat /tmp/quote-only-race1-reader; exit 1; fi
# A quote already holding the settings share lock runs first; it must fail the
# guard while the concurrent close waits, then the close may complete.
$psqlq -c "update store_settings set carrier_quote_only_preview=true,document=jsonb_set(document,'{shipping,enabled}','true') where brand_id='11111111-1111-4111-8111-111111111111'"
$psqlq -c "begin; select 1 from store_settings where brand_id='11111111-1111-4111-8111-111111111111' for share; select pg_sleep(1); $call; commit" >/tmp/quote-only-race2-reader 2>&1 & reader=$!
sleep 0.2
$psqlq -c "update store_settings set document=jsonb_set(document,'{shipping,enabled}','false'),carrier_quote_only_preview=false where brand_id='11111111-1111-4111-8111-111111111111'" >/tmp/quote-only-race2-writer 2>&1
if wait "$reader"; then echo 'FAIL race2 accepted legacy quote'; exit 1; fi
if ! grep -q STORE_QUOTE_ONLY_CARRIER_REQUIRED /tmp/quote-only-race2-reader; then cat /tmp/quote-only-race2-reader; exit 1; fi
# A rollback attempt cannot remove the guard while the mode is on. Once the
# synthetic store is closed and opt-out completed, rollback preserves all
# objects and prevents the mode from being re-enabled without another migration.
$psqlq -c "update store_settings set carrier_quote_only_preview=true where brand_id='11111111-1111-4111-8111-111111111111'"
if $psqlq -f /scratch/rollback.sql >/tmp/quote-only-rollback-blocked 2>&1; then echo 'FAIL rollback with mode enabled'; exit 1; fi
if ! grep -q STORE_QUOTE_ONLY_ROLLBACK_BLOCKED /tmp/quote-only-rollback-blocked; then cat /tmp/quote-only-rollback-blocked; exit 1; fi
$psqlq -c "update store_settings set carrier_quote_only_preview=false where brand_id='11111111-1111-4111-8111-111111111111'"
$psqlq -f /scratch/rollback.sql
$psqlq -c "do \$\$begin if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='carrier_quote_only_preview') or not exists(select 1 from pg_trigger where tgname='store_order_confirmed_guard_v1' and not tgisinternal) or not exists(select 1 from pg_constraint where conrelid='store_settings'::regclass and conname='store_quote_only_disabled_preview' and convalidated) then raise exception 'ROLLBACK_WRONG_OBJECTS';end if;end\$\$"
if $psqlq -c "update store_settings set carrier_quote_only_preview=true where brand_id='11111111-1111-4111-8111-111111111111'" >/tmp/quote-only-reenable 2>&1; then echo 'FAIL re-enable after rollback'; exit 1; fi
if ! grep -q store_quote_only_disabled_preview /tmp/quote-only-reenable; then cat /tmp/quote-only-reenable; exit 1; fi
echo 'PASS races in both lock orders and compensatory rollback; no network.'
