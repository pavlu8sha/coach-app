#!/usr/bin/env bash
# #1209: проверяем состояние ACL 0180, а не факт исполнения файла.
# Только локальные синтетические базы; не нужен полный повтор всех миграций.
set -euo pipefail
cd "$(dirname "$0")/../.."
PSQL=${PSQL:-psql}
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
db="acl0180_${BASHPID}_${RANDOM}"
created=false
admin() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d postgres -c "$1"; }
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
cleanup() {
  if [[ $created == true ]]; then admin "drop database \"$db\""; created=false; fi
}
on_exit() {
  local rc=$?
  trap - EXIT
  cleanup || rc=1
  exit "$rc"
}
trap on_exit EXIT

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
  # Не удаляем существующую базу при коллизии имени.
  admin "create database \"$db\""
  created=true
  q -f db/tests/setup_local.sql
  before='t|APPLIED'
  if [[ $mode == supabase ]]; then
    q -c 'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role'
    before='f|NOT_APPLIED'
  fi
  expect_status empty 'f|NOT_APPLIED'
  saw149=false
  saw179=false
  for file in db/migrations/*.sql; do
    case "$file" in */0180_*) break ;; esac
    q -f "$file" >/dev/null
    case "$file" in
      */0149_*) saw149=true; expect_status "${file##*/}" "$before" ;;
      */0179_*) saw179=true; expect_status "${file##*/}" "$before" ;;
    esac
  done
  [[ $saw149 == true && $saw179 == true ]] || { echo 'not ok - missing 0149/0179 prefix' >&2; exit 1; }
  expect_status temporary_apply 't|APPLIED' -f db/migrations/0180_function_acl.sql
  expect_status rolled_back "$before"
  # Остальные роли/разрешенные функции не затрагиваются.
  untouched_sql="select has_function_privilege('service_role','public.cancel_link(uuid)','execute'), has_function_privilege('service_role','public.apply_match_points(uuid)','execute'), has_function_privilege('authenticated','public.cancel_link(uuid)','execute')"
  untouched_before=$(q -c "$untouched_sql")
  q -f db/migrations/0180_function_acl.sql
  [[ $(q -c "$untouched_sql") == "$untouched_before" ]] || { echo "not ok - $mode changed unrelated ACL" >&2; exit 1; }
  echo "ok - $mode unrelated ACL unchanged"
  expect_status applied 't|APPLIED'
  expect_status anon 'f|NOT_APPLIED' -c 'grant execute on function public.cancel_link(uuid) to anon'
  expect_status anon_rollback 't|APPLIED'
  expect_status authenticated 'f|NOT_APPLIED' -c 'grant execute on function public.apply_match_points(uuid) to authenticated'
  expect_status authenticated_rollback 't|APPLIED'
  # 0180 is intentionally REVOKE-only and can be repeated.
  q -f db/migrations/0180_function_acl.sql
  expect_status reapplied 't|APPLIED'
  cleanup
done
