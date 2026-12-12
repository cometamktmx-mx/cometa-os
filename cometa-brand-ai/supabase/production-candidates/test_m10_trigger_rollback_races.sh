#!/bin/sh
# Isolated, disposable PostgreSQL container only; /inputs contains generated fixtures.
set -eu
export PATH=/usr/lib/postgresql/17/bin:$PATH
initdb -D /tmp/m10-trigger-pg --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/m10-trigger-pg -o '-c listen_addresses= -c unix_socket_directories=/tmp' -w start >/dev/null
trap 'pg_ctl -D /tmp/m10-trigger-pg -m immediate stop >/dev/null 2>&1 || true' EXIT
P='psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres'
$P -f /inputs/pre.sql >/tmp/m10-pre.log
wait_lock() {
 relation=${2:-public.store_settings}
 i=0
 while [ "$($P -Atc "select count(*) from pg_locks where relation='$relation'::regclass and mode='$1' and granted")" = 0 ]; do
  i=$((i+1)); [ "$i" -lt 100 ] || { echo "lock synchronization failed: $relation $1"; for f in /tmp/m10-writer.log /tmp/m10-grant-first.log /tmp/m10-rollback.log /tmp/m10-reinstall.log; do [ ! -f "$f" ] || cat "$f"; done; exit 1; }; sleep .05
 done
}
wait_advisory() {
 wanted=$1; value=$2; i=0
 while [ "$($P -Atc "select count(*) from pg_locks where locktype='advisory' and objid=$value and granted")" != "$wanted" ]; do
  i=$((i+1)); [ "$i" -lt 100 ] || { echo 'advisory synchronization failed'; exit 1; }; sleep .05
 done
}

# The candidate revokes only known roles. A newly granted default EXECUTE
# remains effective on the cloned SECURITY DEFINER function in this fixture.
$P -c "do \$\$ begin if not has_function_privilege('m10_extra_role','public.brand_storefront_cards_m3__legacy_v1(text,uuid[])','execute') then raise exception 'M10_TEST_EXPECTED_DEFAULT_ACL_RISK_NOT_SEEN'; end if; end \$\$;"
echo 'CONFIRMED RISK: unexpected default role can execute a private clone'

# In a rolled-back fixture transaction, enumerate every actual non-owner ACL
# grantee, revoke it, and check direct and inherited access. Membership in the
# function owner remains privileged, so production roles need separate audit.
$P >/tmp/m10-acl-remediation.log 2>&1 <<'SQL'
begin;
create role m10_child_role;
grant m10_extra_role to m10_child_role;
do $$ begin if not has_function_privilege('m10_child_role','public.brand_storefront_cards_m3__legacy_v1(text,uuid[])','execute') then raise exception 'M10_TEST_INHERITED_ACL_NOT_SEEN'; end if; end $$;
do $$ declare p record; a record; begin
 for p in select oid,proowner,proacl from pg_proc where pronamespace='public'::regnamespace and (proname ~ '__(legacy|location)_v1$' or proname in ('store_web_location_m10','store_m10_scope_enabled_v1')) loop
  for a in select distinct x.grantee from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where x.grantee<>p.proowner loop
   execute format('revoke all privileges on function %s from %s',p.oid::regprocedure,case when a.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(a.grantee)) end);
  end loop;
  if has_function_privilege('m10_extra_role',p.oid,'execute') or has_function_privilege('m10_child_role',p.oid,'execute') then raise exception 'M10_TEST_EFFECTIVE_ACL_STILL_OPEN'; end if;
 end loop;
end $$;
grant postgres to m10_child_role;
do $$ begin if not has_function_privilege('m10_child_role','public.brand_storefront_cards_m3__legacy_v1(text,uuid[])','execute') then raise exception 'M10_TEST_OWNER_INHERITANCE_NOT_SEEN'; end if; end $$;
rollback;
SQL
echo 'PASS synthetic ACL enumeration removes extra inherited grant; owner membership still confers access'

# A cart read without a settings row lock can observe an opt-in change between
# statements in READ COMMITTED. This is a synthetic interleaving, not an order.
$P -c "update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';"
$P >/tmp/m10-cart-interleaving.log 2>&1 <<'SQL' &
begin;
select pg_advisory_lock(9201);
select pg_sleep(1);
create temp table m10_test_first_cart as select snapshot('magenta-fitwear') as result;
select pg_advisory_unlock(9201);
select pg_sleep(3);
do $$ declare old jsonb; current_result jsonb; begin
 select result into old from m10_test_first_cart;
 current_result:=snapshot('magenta-fitwear');
 if old->'product'->'product'->'variants'->0->>'available'<>'false' or current_result->'product'->'product'->'variants'->0->>'available'<>'true' or old->'cart'->'items'->0->>'available'<>'false' or current_result->'cart'->'items'->0->>'available'<>'false' then raise exception 'M10_TEST_INTERLEAVING_NOT_SEEN: old_product=% after_product=% old_cart=% after_cart=%',old->'product'->'product'->'variants',current_result->'product'->'product'->'variants',old->'cart',current_result->'cart'; end if;
end $$;
commit;
SQL
cart_pid=$!
wait_advisory 1 9201
wait_advisory 0 9201
$P -c "update store_settings set location_m10_enabled=false where brand_id='00000000-0000-0000-0000-000000000001';"
if ! wait "$cart_pid"; then cat /tmp/m10-cart-interleaving.log; exit 1; fi
echo 'CONFIRMED LIMIT: unlocked product availability changes across statements; cart remains unavailable for configured location in this fixture'

# A FOR SHARE row lock, as used by the existing confirmed quote function,
# makes a competing flag update time out until the quote transaction ends.
$P -c "update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';"
$P >/tmp/m10-quote-lock.log 2>&1 <<'SQL' &
begin;
select brand_id from store_settings where brand_id='00000000-0000-0000-0000-000000000001' for share;
select pg_advisory_lock(9202);
select pg_sleep(1);
select pg_advisory_unlock(9202);
select pg_sleep(3);
commit;
SQL
quote_pid=$!
wait_advisory 1 9202
wait_advisory 0 9202
if $P -c "set lock_timeout='800ms'; update store_settings set location_m10_enabled=false where brand_id='00000000-0000-0000-0000-000000000001';" >/tmp/m10-quote-writer.log 2>&1; then echo 'flag changed while quote held FOR SHARE'; exit 1; fi
grep -q 'lock timeout' /tmp/m10-quote-writer.log || { cat /tmp/m10-quote-writer.log; exit 1; }
if ! wait "$quote_pid"; then cat /tmp/m10-quote-lock.log; exit 1; fi
$P -c "update store_settings set location_m10_enabled=false where brand_id='00000000-0000-0000-0000-000000000001';"

# Privileged GRANT first: rollback must fail closed while the function catalog
# row is being changed. Restore the synthetic ACL after the test.
$P -c 'begin; grant execute on function public.brand_storefront_cards_m3(text,uuid[]) to anon; select pg_advisory_lock(9203); select pg_sleep(4); select pg_advisory_unlock(9203); commit;' >/tmp/m10-grant-first.log 2>&1 &
first_grant=$!
wait_advisory 1 9203
if $P -f /inputs/rollback.sql >/tmp/m10-grant-first-rollback.log 2>&1; then echo 'rollback passed during first GRANT'; exit 1; fi
grep -Eq 'lock timeout|tuple concurrently updated|M10_ROLLBACK_DEPENDENCY_CHANGED' /tmp/m10-grant-first-rollback.log || { cat /tmp/m10-grant-first-rollback.log; exit 1; }
if ! wait "$first_grant"; then cat /tmp/m10-grant-first.log; exit 1; fi
$P -c 'revoke execute on function public.brand_storefront_cards_m3(text,uuid[]) from anon;'

# A writer commits true first: rollback must time out, not validate a stale flag.
$P -c "begin; update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001'; select pg_sleep(4); commit;" >/tmp/m10-writer.log 2>&1 &
writer=$!
wait_lock RowExclusiveLock
if $P -f /inputs/rollback.sql >/tmp/m10-timeout.log 2>&1; then echo 'rollback passed while writer held lock'; exit 1; fi
grep -q 'lock timeout' /tmp/m10-timeout.log || { cat /tmp/m10-timeout.log; exit 1; }
wait "$writer"
$P -c 'update store_settings set location_m10_enabled=false;'

# Rollback first: ordinary readers continue, writers wait, then true is rejected.
$P -f /inputs/rollback.sql >/tmp/m10-rollback.log 2>&1 &
rollback=$!
wait_lock ShareRowExclusiveLock
$P -c "select mode,granted,count(*) from pg_locks where relation='public.store_settings'::regclass group by mode,granted order by mode,granted;"
if ! $P -c "set statement_timeout='1200ms'; select count(*) from public.store_settings;" >/tmp/m10-reader.log 2>&1; then cat /tmp/m10-reader.log; cat /tmp/m10-rollback.log; exit 1; fi
if $P -c "set statement_timeout='800ms'; update store_settings set brand_id=brand_id where brand_id='00000000-0000-0000-0000-000000000002';" >/tmp/m10-other-writer.log 2>&1; then echo 'other-brand write unexpectedly proceeded'; exit 1; fi
grep -q 'statement timeout' /tmp/m10-other-writer.log || { cat /tmp/m10-other-writer.log; exit 1; }
if $P -c "update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';" >/tmp/m10-writer-rejected.log 2>&1; then echo 'flag enabled after rollback'; exit 1; fi
grep -q 'M10_TEST_FLAG_DISABLED' /tmp/m10-writer-rejected.log || { cat /tmp/m10-writer-rejected.log; exit 1; }
wait "$rollback"
$P -f /inputs/post.sql >/tmp/m10-post.log
$P -c "create table m10_test_barrier_meta as select pg_get_triggerdef(t.oid) definition,p.proowner,p.proacl from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgrelid='public.store_settings'::regclass and t.tgname='m10_test_block_enable';"
$P -c "update store_settings set brand_id=brand_id where brand_id='00000000-0000-0000-0000-000000000002';"
if $P -c "insert into store_settings (brand_id,location_m10_enabled) values ('00000000-0000-0000-0000-000000000004',true);" >/tmp/m10-insert-rejected.log 2>&1; then echo 'insert bypassed barrier'; exit 1; fi
grep -q 'M10_TEST_FLAG_DISABLED' /tmp/m10-insert-rejected.log || { cat /tmp/m10-insert-rejected.log; exit 1; }

# Reinstallation holds the same write lock until wrappers and metadata are back.
$P -f /inputs/reinstall.sql >/tmp/m10-reinstall.log 2>&1 &
reinstall=$!
wait_lock ShareRowExclusiveLock
$P -c "select mode,granted,count(*) from pg_locks where relation='public.store_settings'::regclass group by mode,granted order by mode,granted;"
if ! $P -c "set statement_timeout='1200ms'; select count(*) from public.store_settings;" >/tmp/m10-reinstall-reader.log 2>&1; then cat /tmp/m10-reinstall-reader.log; cat /tmp/m10-reinstall.log; exit 1; fi
# Simulate privileged DDL after the reinstall postcheck. It is not coordinated
# by the settings lock and can change the public ACL once the transaction ends.
$P -c 'grant execute on function public.brand_storefront_cards_m3(text,uuid[]) to anon;' >/tmp/m10-grant.log 2>&1 &
grant_pid=$!
$P -c "update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';" >/tmp/m10-enable.log 2>&1
wait "$reinstall"
if wait "$grant_pid"; then
 echo 'Concurrent privileged GRANT completed.'
else
 grep -q 'tuple concurrently updated' /tmp/m10-grant.log || { cat /tmp/m10-grant.log; exit 1; }
 echo 'Concurrent GRANT was rejected due to tuple update; retrying after commit.'
 $P -c 'grant execute on function public.brand_storefront_cards_m3(text,uuid[]) to anon;'
fi
$P -c "do \$\$ declare v jsonb; begin v:=snapshot('magenta-fitwear'); if v->'cards'->0->>'soldOut'<>'true' then raise exception 'M10_TEST_WRAPPER_NOT_ACTIVE'; end if; if snapshot('other-without') is distinct from (select result from before_m10 where slug='other-without') or snapshot('other-with') is distinct from (select result from before_m10 where slug='other-with') then raise exception 'M10_TEST_OTHER_CHANGED'; end if; if not has_function_privilege('anon','public.brand_storefront_cards_m3(text,uuid[])','execute') then raise exception 'M10_TEST_EXPECTED_DDL_RISK_NOT_SEEN'; end if; end \$\$;"
$P -c 'revoke execute on function public.brand_storefront_cards_m3(text,uuid[]) from anon;'

# A second rollback must reject a changed barrier body before replacing it.
$P -c "update store_settings set location_m10_enabled=false where brand_id='00000000-0000-0000-0000-000000000001';"
$P -c 'create or replace function public.m10_test_block_enable() returns trigger language plpgsql as $$ begin return null; end $$;'
if $P -f /inputs/rollback-again.sql >/tmp/m10-tamper.log 2>&1; then echo 'second rollback accepted a modified trigger'; exit 1; fi
grep -q 'M10_TEST_BARRIER_CHANGED' /tmp/m10-tamper.log || { cat /tmp/m10-tamper.log; exit 1; }
$P -c 'create or replace function public.m10_test_block_enable() returns trigger language plpgsql as $$ begin return new; end $$;'
$P -f /inputs/rollback-again.sql >/tmp/m10-rollback-again.log 2>&1 &
rollback_again=$!
wait_lock ShareRowExclusiveLock
if $P -c "update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';" >/tmp/m10-second-update.log 2>&1; then echo 'flag enabled after second rollback'; exit 1; fi
grep -q 'M10_TEST_FLAG_DISABLED' /tmp/m10-second-update.log || { cat /tmp/m10-second-update.log; exit 1; }
if ! wait "$rollback_again"; then cat /tmp/m10-rollback-again.log; exit 1; fi
$P -f /inputs/post.sql >/tmp/m10-post-again.log
$P -f /inputs/reinstall.sql >/tmp/m10-reinstall-again.log 2>&1 &
reinstall_again=$!
wait_lock ShareRowExclusiveLock
$P -c "update store_settings set location_m10_enabled=true where brand_id='00000000-0000-0000-0000-000000000001';" >/tmp/m10-enable-again.log 2>&1
if ! wait "$reinstall_again"; then cat /tmp/m10-reinstall-again.log; exit 1; fi
$P -c "do \$\$ begin if snapshot('magenta-fitwear')->'cards'->0->>'soldOut'<>'true' then raise exception 'M10_TEST_SECOND_REINSTALL_FAILED'; end if; end \$\$;"
echo 'PASS synthetic M10: two rollback/reinstall cycles, reader and writer locks, flag barrier, quote row lock and tenant outputs'
echo 'CONFIRMED LIMIT: privileged GRANT after commit changes ACL beyond the postcheck; production release remains blocked'
