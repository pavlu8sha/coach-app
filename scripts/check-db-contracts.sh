#!/usr/bin/env bash
# Only run on a disposable local PostgreSQL cluster, like run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/local-db-guard.sh
# Validate the exact reviewed comparison base before touching PostgreSQL.
base="${DB_CONTRACT_BASE_SHA:-}"
if [[ ! "$base" =~ ^[0-9a-f]{40}$ ]] || [[ "$(git rev-parse --verify HEAD)" == "$base" ]] \
  || ! git cat-file -e "$base^{commit}" || ! git merge-base --is-ancestor "$base" HEAD; then
  echo 'Refuse: DB_CONTRACT_BASE_SHA must be a full reviewed ancestor commit SHA, distinct from HEAD.' >&2
  exit 2
fi
if [[ -n "$(git status --porcelain --untracked-files=all)" ]]; then
  echo 'Refuse: use a clean, exact checked-out candidate.' >&2
  exit 2
fi
local_db_guard psql || exit 2
printf 'DB contract baseline=%s candidate=%s\n' "$base" "$(git rev-parse HEAD)"
export LC_ALL=C
tmp=$(mktemp -d)
db="contracts_${BASHPID}_${RANDOM}"
created=false
cleanup() {
  if "$created"; then dropdb "$db"; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
# Compare both trees on the same PG version. Never exempt a new object by migration number.
git archive "$base" db/tests/setup_local.sql db/migrations | tar -xC "$tmp"
snapshot() {
  local tree=$1 out=$2
  createdb "$db"
  created=true
  local args=(-X -qAt -v ON_ERROR_STOP=1 -d "$db")
  local files=()
  for f in "$tree"/db/tests/setup_local.sql "$tree"/db/migrations/*.sql; do
    files+=(-f "$f")
  done
  psql "${args[@]}" "${files[@]}" >/dev/null
  psql "${args[@]}" -f scripts/contracts/catalog.sql >"$out"
}
snapshot "$tmp" "$tmp/base"
dropdb "$db"
created=false
snapshot . "$tmp/current"
psql -XqAt -v ON_ERROR_STOP=1 -d "$db" -f tests/db-contracts-probe.sql >"$tmp/probe"
node tests/db-contracts-probe.mjs "$tmp/current" "$tmp/probe"
node scripts/contracts/check.mjs "$tmp/base" "$tmp/current" "$db"
