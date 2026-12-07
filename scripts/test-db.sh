#!/usr/bin/env bash
# Applies every migration to a throwaway Postgres database and runs the SQL
# test files in tests/db. Needs psql/createdb pointing at a local Postgres
# (PGHOST, PGUSER, etc.). Usage: npm run test:db
set -euo pipefail
cd "$(dirname "$0")/.."

DB="ledger_test_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB" >/dev/null 2>&1 || true' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -X -d "$DB" -f "$1" >/dev/null; }

run tests/db/00_supabase_shim.sql
for f in supabase/migrations/*.sql; do run "$f"; done
run tests/db/99_grants.sql

status=0
for t in tests/db/*.test.sql; do
  if psql -q -v ON_ERROR_STOP=1 -X -d "$DB" -f "$t" -o /dev/null 2>&1; then
    echo "PASS  $t"
  else
    echo "FAIL  $t"; status=1
  fi
done
exit $status
