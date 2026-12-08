#!/bin/sh
set -eu
project_dir="$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)"
docker run --pull never --rm --network none --user postgres \
  -v "$project_dir/supabase/tests/store_carrier_quote_context_v1:/inputs:ro" \
  -v "$project_dir/supabase/migrations/20261208031500_store_carrier_quote_context_v1.sql:/migration.sql:ro" \
  -v "$project_dir/supabase/preview-only/migrations/20261208212000_store_carrier_quote_claim_v1.sql:/claim.sql:ro" \
  --entrypoint sh public.ecr.aws/supabase/postgres:17.6.1.155 /inputs/run-container.sh
