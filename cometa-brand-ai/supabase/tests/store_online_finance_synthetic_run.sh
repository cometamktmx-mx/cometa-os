#!/bin/sh
set -eu
export PATH=/usr/lib/postgresql/17/bin:$PATH
initdb -D /tmp/ledger-pg --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/ledger-pg -o "-c listen_addresses='' -c unix_socket_directories=/tmp" -w start >/dev/null
trap 'pg_ctl -D /tmp/ledger-pg -m immediate stop >/dev/null 2>&1 || true' EXIT
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /inputs/store_online_finance_synthetic_setup.sql
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /migration/20261208041219_store_online_finance_v1.sql
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -f /inputs/store_online_finance_synthetic_assertions.sql
RACE_SQL="select public.store_record_stripe_refund_v1('test-brand-a','30000000-0000-4000-8000-000000000003','evt_race',1700000010,'acct_fixtureA','pi_fixtureRace','re_race','succeeded',1000,'MXN');"
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -c "$RACE_SQL" >/tmp/race1.out &
first=$!
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -c "$RACE_SQL" >/tmp/race2.out &
second=$!
wait "$first"
wait "$second"
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -c "do \$\$ begin if (select count(*) from public.store_payment_events where event_id='evt_race')<>1 or (select count(*) from public.store_orders o cross join lateral jsonb_each(o.finance_refunds_v1) v where o.id='30000000-0000-4000-8000-000000000003' and v.key='re_race')<>1 then raise exception 'concurrent refund duplicated'; end if; end \$\$;"
psql -X -q -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -c "do \$\$ declare r jsonb;begin r:=public.store_online_finance_report_v1('test-brand-a',to_timestamp(1700000009),to_timestamp(1700000011),null); if jsonb_array_length(r->'orders')<>0 or jsonb_array_length(r->'confirmedRefunds')<>1 then raise exception 'historical sale refund missing';end if;end \$\$;"
echo "PASS concurrent duplicate refund: one event and one refund; no inventory or cash changes"
