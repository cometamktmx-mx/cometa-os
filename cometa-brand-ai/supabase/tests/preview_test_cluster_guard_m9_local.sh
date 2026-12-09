#!/bin/sh
set -eu
project_dir="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
test_dir="$(mktemp -d /private/tmp/magenta-guard-local-XXXXXX)"
trap 'rm -f "$test_dir/supabase/preview-only/migrations/20261208223000_preview_test_activate_m9.sql" "$test_dir/supabase/preview-only/migrations/20261208224500_preview_test_cluster_guard_m9.sql" "$test_dir/supabase/preview-only/migrations/20991231235959_preview_test_cluster_guard_repin_m9.sql" "$test_dir/supabase/preview-only/audit/prepare_cluster_guard_repin_m9.mjs"; rmdir "$test_dir/supabase/preview-only/audit" "$test_dir/supabase/preview-only/migrations" "$test_dir/supabase/preview-only" "$test_dir/supabase" "$test_dir" 2>/dev/null || true' EXIT
mkdir -p "$test_dir/supabase/preview-only/audit" "$test_dir/supabase/preview-only/migrations"
cp "$project_dir/supabase/preview-only/audit/prepare_cluster_guard_repin_m9.mjs" "$test_dir/supabase/preview-only/audit/"
cp "$project_dir/supabase/preview-only/migrations/20261208223000_preview_test_activate_m9.sql" "$project_dir/supabase/preview-only/migrations/20261208224500_preview_test_cluster_guard_m9.sql" "$test_dir/supabase/preview-only/migrations/"
# Generate an actual re-pin migration in a private throwaway clone. Placeholder
# test values are replaced inside the container with its ephemeral identity.
"${NODE_BIN:-node}" "$test_dir/supabase/preview-only/audit/prepare_cluster_guard_repin_m9.mjs" \
 2026-12-01T14:32:16.777227Z 2099-01-01T00:00:00.000000Z \
 0123456789abcdef0123456789abcdef fedcba9876543210fedcba9876543210 \
 "$test_dir/supabase/preview-only/migrations/20991231235959_preview_test_cluster_guard_repin_m9.sql" >/dev/null
chmod 755 "$test_dir" "$test_dir/supabase" "$test_dir/supabase/preview-only" "$test_dir/supabase/preview-only/migrations"
chmod 644 "$test_dir/supabase/preview-only/migrations/"*.sql
# Isolated synthetic Postgres; no remote databases, credentials or network.
docker run --pull never --rm --network none --user postgres --entrypoint sh \
 -v "$project_dir/supabase/tests:/inputs:ro" \
 -v "$test_dir/supabase/preview-only/migrations:/candidate-readonly:ro" \
 public.ecr.aws/supabase/postgres:17.6.1.155 /inputs/preview_test_cluster_guard_m9_container.sh
