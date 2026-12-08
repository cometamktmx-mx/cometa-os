set -eu
export PATH="/usr/lib/postgresql/17/bin:$PATH"
initdb -D /tmp/audit-db --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/audit-db -o "-c listen_addresses='' -c unix_socket_directories=/tmp" -w start >/dev/null
trap 'pg_ctl -D /tmp/audit-db -m immediate stop >/dev/null' EXIT
psql -X -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /inputs/schema.sql >/dev/null
psql -X -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /migration.sql >/dev/null
psql -X -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /inputs/assertions.sql
psql -X -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /claim.sql >/dev/null
psql -X -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /inputs/claim-assertions.sql >/dev/null
pids=''
for i in 1 2 3 4 5 6 7 8 9 10; do
  psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -c "select public.store_carrier_quote_claim_v1('fixture-a',repeat('f',64),repeat('b',64))" >"/tmp/claim-$i.out" 2>&1 &
  pids="$pids $!"
done
index=0
accepted=0
denied=0
for pid in $pids; do
  index=$((index+1))
  if wait "$pid"; then accepted=$((accepted+1)); else
    grep -q 'STORE_CARRIER_RATE_LIMITED' "/tmp/claim-$index.out"
    denied=$((denied+1))
  fi
done
test "$accepted" = 5
test "$denied" = 5
count="$(psql -X -qAt -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -c "select count(*) from public.store_shipping_quotes where brand_id='11111111-1111-4111-8111-111111111111' and owner_hash=repeat('f',64) and provider='CARRIER_CLAIM_V1'")"
test "$count" = 5
printf '%s\n' 'PASS concurrent claims: exactly five accepted'
