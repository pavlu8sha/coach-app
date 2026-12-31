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
: "${PGHOST:?Set PGHOST explicitly to the local PostgreSQL socket or loopback}"
local_db_guard psql || exit 2
# Same explicit host/address/service restrictions as the required DB smoke.
if [[ "$PGHOST" != 127.0.0.1 && "$PGHOST" != ::1 && ! "$PGHOST" =~ ^/[a-zA-Z0-9_./-]+$ ]]; then
  echo 'Refusing an unsupported local PostgreSQL host for DB contracts.' >&2
  exit 2
fi
if [[ -n "${PGPORT:-}" && ! "$PGPORT" =~ ^[0-9]+$ ]]; then
  echo 'Refusing a port list for DB contracts.' >&2
  exit 2
fi
if [[ -n "${PGHOSTADDR:-}" || -n "${PGSERVICEFILE:-}" ]]; then
  echo 'Refusing PGHOSTADDR/PGSERVICEFILE for local DB contracts.' >&2
  exit 2
fi
printf 'DB contract baseline=%s candidate=%s\n' "$base" "$(git rev-parse HEAD)"
export LC_ALL=C
tmp=$(mktemp -d)
db="contracts_${BASHPID}_${RANDOM}"
created=false
maint() { psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ $created == true ]]; then
    maint -c "drop database \"$db\"" || rc=1
  fi
  rm -rf -- "$tmp"
  exit "$rc"
}
trap cleanup EXIT
# Compare both trees on the same PG version. Never exempt a new object by migration number.
git archive "$base" db/tests/setup_local.sql db/migrations | tar -xC "$tmp"
snapshot() {
  local tree=$1 out=$2
  maint -c "create database \"$db\""
  created=true
  local args=(-X -qAt -v ON_ERROR_STOP=1 -d "$db")
  local files=("$tree"/db/migrations/*.sql)
  if [[ ! -f "${files[0]}" ]]; then
    echo "No migrations found in $tree; refusing an empty contract comparison." >&2
    exit 1
  fi
  psql "${args[@]}" -f "$tree/db/tests/setup_local.sql" >"$tmp/sql.log" 2>&1 || { cat "$tmp/sql.log" >&2; exit 1; }
  for f in "${files[@]}"; do
    # Match the required DB smoke and full suite: each migration gets a fresh session.
    psql "${args[@]}" -f "$f" >"$tmp/sql.log" 2>&1 || { echo "Failed migration: $f" >&2; cat "$tmp/sql.log" >&2; exit 1; }
  done
  psql "${args[@]}" -f scripts/contracts/catalog.sql >"$out"
}
snapshot "$tmp" "$tmp/base"
maint -c "drop database \"$db\""
created=false
snapshot . "$tmp/current"
psql -XqAt -v ON_ERROR_STOP=1 -d "$db" -f tests/db-contracts-probe.sql >"$tmp/probe"
node tests/db-contracts-probe.mjs "$tmp/current" "$tmp/probe"
node scripts/contracts/check.mjs "$tmp/base" "$tmp/current" "$db"
