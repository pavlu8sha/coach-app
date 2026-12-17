#!/usr/bin/env bash
# #1208. Two fresh databases: ordinary PostgreSQL and Supabase-style defaults.
set -euo pipefail
cd "$(dirname "$0")/../.."
PSQL=${PSQL:-psql}
source scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
db="postcheck_${BASHPID}_${RANDOM}"
created=false
admin() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d postgres -c "$1"; }
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
cleanup() {
  if "$created"; then admin "drop database $db"; created=false; fi
}
trap cleanup EXIT

check_all() {
  # Check every row, including NULL, and fail if a regression removes a whole check.
  q -f db/ops/postcheck.sql | awk -F'|' -v mode="$1" '
    { seen[substr($1,1,4)]++ }
    NF != 5 || $NF != "t" { print mode ": " $0; failed=1 }
    END {
      n=split("0247 0250 0256 0257 0265 0275 0278", ids, " ")
      for (i=1; i<=n; i++) if (!seen[ids[i]]) { print mode ": missing " ids[i]; failed=1 }
      if (failed) exit 1
      print "ok - postcheck " mode ": " NR " rows"
    }'
}

# No grep || true: SQL errors must not count as successful detection.
reject() {
  local sql=$1 expected=$2
  q -c 'begin' -c "$sql" -f db/ops/postcheck.sql -c 'rollback' |
    awk -F'|' -v id="$expected" 'index($1,id " ")==1 && $NF=="f" { found=1 }
      END { if (!found) { print "not ok - postcheck missed " id; exit 1 } }'
}

for mode in plain supabase; do
  admin "create database $db"
  created=true
  q -f db/tests/setup_local.sql
  if [[ $mode == supabase ]]; then
    q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role" \
      -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role"
  fi
  files=()
  for f in db/migrations/*.sql; do files+=(-f "$f"); done
  q "${files[@]}" >/dev/null
  check_all "$mode"
  reject 'grant execute on function public.can_see_team(uuid,text) to anon' 0247
  reject 'alter function public.owner_expense_add(uuid,date,numeric,text,text,text,uuid) security invoker' 0250
  reject 'alter function public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid) set search_path=public' 0256
  reject 'grant execute on function public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid) to service_role' 0257
  reject 'alter function public.owner_salary_accrual_add(text,date,text,numeric,text,uuid) rename to missing_accrual' 0265
  reject 'revoke execute on function public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid) from authenticated' 0275
  reject 'create function public.owner_expense_add(uuid,date,numeric,text,text,text) returns integer language sql as $$select 1$$' 0278
  echo "ok - postcheck $mode: 7 negative controls"
  cleanup
done
