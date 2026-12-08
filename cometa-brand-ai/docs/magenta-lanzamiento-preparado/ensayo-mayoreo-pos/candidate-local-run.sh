#!/bin/sh
set -eu
export PATH="/usr/lib/postgresql/17/bin:$PATH" PGHOST=/tmp PGUSER=postgres PGDATABASE=postgres
initdb -D /tmp/pos-candidate-pg --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/pos-candidate-pg -o "-c listen_addresses='' -c unix_socket_directories=/tmp" -w start >/dev/null
trap 'pg_ctl -D /tmp/pos-candidate-pg -m immediate -w stop >/dev/null 2>&1 || true' EXIT
psql -X -q -v ON_ERROR_STOP=1 -f /inputs/candidate-local-setup.sql
# The strict remote IP guard cannot pass in a socket-only, network-disabled container.
# Replace only that expression in the disposable copy, preserving all DDL and functions.
sed "s/inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet/false/" /candidate.sql > /tmp/local-candidate.sql
psql -X -q -v ON_ERROR_STOP=1 -f /tmp/local-candidate.sql
psql -X -q -v ON_ERROR_STOP=1 -f /inputs/candidate-local-data.sql
psql -X -q -v ON_ERROR_STOP=1 -f /inputs/assertions.sql
echo 'PASS candidate local DDL and canonical quote; IP guard substituted only in disposable copy'
