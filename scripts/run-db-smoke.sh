#!/usr/bin/env bash
# Required CI check "db": use native PostgreSQL, no remote database or fixture skips.
set -euo pipefail
cd "$(dirname "$0")/.."
export LC_ALL=C
: "${PGHOST:?Set PGHOST explicitly to the local PostgreSQL socket or loopback}"
. scripts/lib/local-db-guard.sh
local_db_guard psql || exit 2
# Accept one unambiguous loopback address or an absolute Unix socket
# directory (not a comma-separated libpq host list or a DNS name).
if [[ "$PGHOST" != 127.0.0.1 && "$PGHOST" != ::1 && ! "$PGHOST" =~ ^/[a-zA-Z0-9_./-]+$ ]]; then
  echo 'Refusing an unsupported local PostgreSQL host for DB smoke.' >&2
  exit 2
fi
if [[ -n "${PGPORT:-}" && ! "$PGPORT" =~ ^[0-9]+$ ]]; then
  echo 'Refusing a port list for DB smoke.' >&2
  exit 2
fi

# PGHOSTADDR can bypass an explicit socket/host; the smoke accepts no libpq
# service alias or address override and passes the database name itself.
if [[ -n "${PGHOSTADDR:-}" || -n "${PGSERVICEFILE:-}" ]]; then
  echo 'Refusing PGHOSTADDR/PGSERVICEFILE for local DB smoke.' >&2
  exit 2
fi
shopt -s nullglob
migrations=(db/migrations/*.sql)
if (( ${#migrations[@]} == 0 )); then
  echo 'No migrations found; refusing an empty DB smoke.' >&2
  exit 1
fi
scratch=$(mktemp -d)
db="kickstart_smoke_${BASHPID}_${RANDOM}"
created=false
q() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
maint() { psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ $created == true ]]; then
    maint -c "drop database \"$db\"" || rc=1
  fi
  rm -rf -- "$scratch"
  exit "$rc"
}
trap cleanup EXIT
# Do not delete an existing database if a name ever collides.
maint -c "create database \"$db\""
created=true
printf 'DB smoke PostgreSQL: '
q -At -c 'show server_version'
q -f db/tests/setup_local.sql >"$scratch/sql.log" 2>&1 || { cat "$scratch/sql.log" >&2; exit 1; }
q -At -f db/ops/preflight.sql >"$scratch/preflight-early.log"
declare -A seen_numbers=()
for f in "${migrations[@]}"; do
  name=${f##*/}; name=${name%.sql}
  if [[ ! $name =~ ^[0-9]{4}_[a-zA-Z0-9_]+$ ]]; then
    echo "Unexpected migration filename: $f" >&2
    exit 1
  fi
  number=${name%%_*}
  if [[ ${seen_numbers[$number]+present} ]]; then
    echo "Duplicate migration number $number: ${seen_numbers[$number]} and $f" >&2
    exit 1
  fi
  seen_numbers[$number]=$f
  printf '%s\n' "$name" >>"$scratch/expected"
  # The full suite also starts each migration in a fresh psql session.
  q -f "$f" >"$scratch/sql.log" 2>&1 || { echo "Failed migration: $f" >&2; cat "$scratch/sql.log" >&2; exit 1; }
done
q -At -f db/ops/preflight.sql >"$scratch/preflight"
awk -F'|' '
  NR==FNR { if (wanted[$1]++) { print "Duplicate migration:", $1; bad=1 } else total++; next }
  $1 ~ /^[0-9][0-9][0-9][0-9]_/ {
    if (!wanted[$1] || seen[$1]++) { print "Unexpected or duplicate preflight row:", $1; bad=1 }
    else seen[$1] = 1
    # 0224 changes rules for clubs; an empty synthetic installation has no club.
    # Keep the existing full-run exception, but only for its known empty state.
    if ($3!="APPLIED" && $3!="SUPERSEDED" && !($1=="0224_points_rules_match_rating" && $3=="NOT_APPLIED")) {
      print "Unexpected preflight status:", $1, $3; bad=1
    }
    if ($1=="0176_consent_claim_check" && $0!="0176_consent_claim_check|t|APPLIED|applied") {
      print "Unexpected consent preflight:", $0; bad=1
    }
  }
  END {
    for (name in wanted) if (!seen[name]) { print "Missing preflight row:",name; bad=1 }
    if (bad || !total) exit 1
    printf "Applied %d migrations; preflight ran on partial and full schema.\n",total
  }
' "$scratch/expected" "$scratch/preflight"
tap() {
  local f=$1
  if ! q -At -f "$f" >"$scratch/tap.log" 2>&1; then
    echo "Failed SQL test: $f" >&2
    cat "$scratch/tap.log" >&2
    return 1
  fi
  # psql exits 0 even when pgTAP reports failing assertions. Require every
  # sequential TAP result and a non-empty completed plan; no TODO/skip green.
  if ! awk '
    /^1\.\.[0-9]+/ {
      split($0,p,/\.\./)
      count=0+p[2]; plans++
      if ($0 !~ /^1\.\.[0-9]+$/) bad=1
    }
    /^ok [0-9]+([[:space:]]|$)/ {
      done++
      if (0+$2 != done || tolower($0) ~ /#[[:space:]]*(skip|todo)([[:space:]]|$)/) bad=1
    }
    /^(not ok|Bail out!|# Looks like)/ { bad=1 }
    END {
      if (bad || plans!=1 || count<=0 || done!=count) exit 1
      printf "%d assertions passed\n",done
    }
  ' "$scratch/tap.log"; then
    echo "Failed/incomplete pgTAP: $f" >&2
    cat "$scratch/tap.log" >&2
    return 1
  fi
}
# Running preflight directly is not enough: the existing regression suite
# stores the exact production query as a temporary VIEW on PostgreSQL.
for suite in preflight_0176_test rls_definer_hardening_test rls_consent_claim_test rls_parent_calendar_match_invited_test rls_payment_history_guard_test rls_parent_debt_status_test; do
  printf '%s: ' "$suite"
  tap "db/tests/$suite.sql"
done
