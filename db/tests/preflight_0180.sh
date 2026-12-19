#!/usr/bin/env bash
# #1209: preflight_partial для 0180. Строим оба префикса без изменения старых миграций.
set -euo pipefail
cd "$(dirname "$0")/../.."
PSQL=${PSQL:-psql}
source scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
db="acl0180_${BASHPID}_${RANDOM}"
created=false
admin() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d postgres -c "$1"; }
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
cleanup() {
  if "$created"; then admin "drop database $db"; created=false; fi
}
trap cleanup EXIT

expect_status() {
  local stage=$1 expected=$2 actual
  shift 2
  actual=$(q -c 'begin' "$@" -f db/ops/preflight.sql -c 'rollback' |
    awk -F'|' '$1=="0180_function_acl" {print $2 "|" $3}')
  if [[ $actual != "$expected" ]]; then
    echo "not ok - $mode $stage: 0180 expected $expected, got '$actual'" >&2
    exit 1
  fi
  echo "ok - $mode $stage: 0180 $actual"
}

for mode in plain supabase; do
  admin "create database $db"
  created=true
  q -f db/tests/setup_local.sql
  before='t|APPLIED'
  if [[ $mode == supabase ]]; then
    q -c 'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role' \
      -c 'alter default privileges in schema public grant all on tables to anon, authenticated, service_role'
    before='f|NOT_APPLIED'
  fi
  files=()
  for file in db/migrations/*.sql; do
    [[ $file == */0180_* ]] && continue
    files+=(-f "$file")
    case "$file" in
      */0149_*|*/0179_*)
        q "${files[@]}" >/dev/null
        files=()
        expect_status "${file##*/}" "$before" ;;
    esac
  done
  # На частичной базе до 0180 и на полной без 0180 проверяем эффект REVOKE.
  expect_status before0180 't|APPLIED' -f db/migrations/0180_function_acl.sql
  expect_status rollback0179 "$before"
  q "${files[@]}" >/dev/null
  expect_status without0180 "$before"
  expect_status revoke 't|APPLIED' -f db/migrations/0180_function_acl.sql
  expect_status rollback "$before"
  q -f db/migrations/0180_function_acl.sql
  expect_status applied 't|APPLIED'
  expect_status anon 'f|NOT_APPLIED' -c 'grant execute on function public.cancel_link(uuid) to anon'
  expect_status authenticated 'f|NOT_APPLIED' -c 'grant execute on function public.apply_match_points(uuid) to authenticated'
  expect_status restored 't|APPLIED'
  cleanup
done
