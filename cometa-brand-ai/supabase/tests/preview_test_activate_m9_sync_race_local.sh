#!/bin/sh
set -eu
project_dir="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
# Requires Docker and the already-installed Supabase PostgreSQL image below.
# The container has no network, uses only synthetic data and a disposable DB,
# and substitutes the destination IP only in a temporary migration copy.
docker run --pull never --rm --network none --user postgres --entrypoint sh \
 -v "$project_dir/supabase/tests:/inputs:ro" \
 -v "$project_dir/supabase/preview-only/migrations:/candidate-readonly:ro" \
 public.ecr.aws/supabase/postgres:17.6.1.155 /inputs/preview_test_activate_m9_sync_race_container.sh
