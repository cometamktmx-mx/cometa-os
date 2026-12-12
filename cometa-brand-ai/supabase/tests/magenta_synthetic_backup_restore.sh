#!/bin/sh
# Run only in a disposable, networkless PostgreSQL container. No arguments,
# production connections, mounted data, credentials, customer or order rows.
set -eu
[ "$#" -eq 0 ] || { echo 'This synthetic rehearsal accepts no arguments.' >&2; exit 2; }
export PATH="/usr/lib/postgresql/17/bin:$PATH"
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE PGSERVICEFILE
umask 077
mkdir -p /tmp/magenta-synthetic-source-sock /tmp/magenta-synthetic-restore-sock /tmp/magenta-synthetic-storage-source /tmp/magenta-synthetic-storage-restore
source_started=0
restore_started=0
stop_clusters() {
  if [ "$restore_started" -eq 1 ]; then pg_ctl -D /tmp/magenta-synthetic-restore -m immediate -w stop >/dev/null 2>&1 || true; fi
  if [ "$source_started" -eq 1 ]; then pg_ctl -D /tmp/magenta-synthetic-source -m immediate -w stop >/dev/null 2>&1 || true; fi
}
trap stop_clusters EXIT HUP INT TERM
initdb -D /tmp/magenta-synthetic-source --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/magenta-synthetic-source -o "-c listen_addresses='' -c unix_socket_directories=/tmp/magenta-synthetic-source-sock" -w start >/dev/null
source_started=1
initdb -D /tmp/magenta-synthetic-restore --no-locale --auth=trust >/dev/null
pg_ctl -D /tmp/magenta-synthetic-restore -o "-c listen_addresses='' -c unix_socket_directories=/tmp/magenta-synthetic-restore-sock" -w start >/dev/null
restore_started=1
src=/tmp/magenta-synthetic-source-sock
dst=/tmp/magenta-synthetic-restore-sock
psql -X -q -v ON_ERROR_STOP=1 -h "$src" -U postgres -d postgres <<'SQL'
CREATE ROLE synthetic_reader NOLOGIN;
CREATE SCHEMA synthetic_store;
CREATE TABLE synthetic_store.products (id integer PRIMARY KEY, brand text NOT NULL, name text NOT NULL);
ALTER TABLE synthetic_store.products ENABLE ROW LEVEL SECURITY;
CREATE POLICY synthetic_brand ON synthetic_store.products FOR SELECT TO synthetic_reader USING (brand = 'synthetic-a');
GRANT USAGE ON SCHEMA synthetic_store TO synthetic_reader;
GRANT SELECT ON synthetic_store.products TO synthetic_reader;
INSERT INTO synthetic_store.products VALUES (1,'synthetic-a','Prenda ficticia'),(2,'synthetic-b','Modelo ficticio');
SQL
# A custom-format snapshot captures this synthetic DB; roles are separate
# cluster objects and must be deliberately provisioned in the isolated target.
pg_dump -h "$src" -U postgres -d postgres --format=custom --file=/tmp/magenta-synthetic.dump
psql -X -q -v ON_ERROR_STOP=1 -h "$dst" -U postgres -d postgres -c 'CREATE ROLE synthetic_reader NOLOGIN;'
pg_restore -h "$dst" -U postgres -d postgres --exit-on-error /tmp/magenta-synthetic.dump
for socket in "$src" "$dst"; do
  psql -X -q -v ON_ERROR_STOP=1 -h "$socket" -U postgres -d postgres <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM synthetic_store.products) <> 2 THEN RAISE EXCEPTION 'synthetic row mismatch'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='synthetic_store.products'::regclass) THEN RAISE EXCEPTION 'RLS missing'; END IF;
 IF NOT has_table_privilege('synthetic_reader','synthetic_store.products','SELECT') THEN RAISE EXCEPTION 'grant missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='synthetic_store' AND tablename='products' AND policyname='synthetic_brand') THEN RAISE EXCEPTION 'policy missing'; END IF;
END $$;
SET ROLE synthetic_reader;
DO $$ BEGIN IF (SELECT count(*) FROM synthetic_store.products) <> 1 THEN RAISE EXCEPTION 'synthetic isolation mismatch'; END IF; END $$;
RESET ROLE;
SQL
done
# Synthetic bytes model the separate Storage copy; they are not real media.
printf '%s\n' 'SYNTHETIC STORAGE OBJECT — NO CUSTOMER DATA' > /tmp/magenta-synthetic-storage-source/object.txt
cp /tmp/magenta-synthetic-storage-source/object.txt /tmp/magenta-synthetic-storage-restore/object.txt
source_hash=$(sha256sum /tmp/magenta-synthetic-storage-source/object.txt | cut -d ' ' -f 1)
restore_hash=$(sha256sum /tmp/magenta-synthetic-storage-restore/object.txt | cut -d ' ' -f 1)
[ "$source_hash" = "$restore_hash" ] || { echo 'Synthetic Storage hash mismatch.' >&2; exit 1; }
printf '%s\n' 'PASS synthetic backup/restore: two isolated clusters, sample rows, roles/grants, RLS, policy and separate Storage bytes. No production data or network.'
