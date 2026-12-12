#!/bin/sh
set -eu
project_dir="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
# No network, host DB, real customer, order or provider data. The container
# substitutes only the strict destination IP in disposable SQL copies.
docker run --pull never --rm --network none --user postgres --entrypoint sh \
 -v "$project_dir/supabase/tests:/inputs:ro" \
 -v "$project_dir/supabase/preview-only/migrations:/candidate-readonly:ro" \
 -v "$project_dir/supabase/preview-only/rollback:/rollback-readonly:ro" \
 public.ecr.aws/supabase/postgres:17.6.1.155 /inputs/preview_test_activate_m9_rollback_container.sh
