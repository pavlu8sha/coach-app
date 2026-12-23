#!/usr/bin/env bash
# Two overlapping read-only snapshots; each VOLATILE clock call advances independently of transaction time.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
source scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
case "$DB" in *=*|*://*) exit 2 ;; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
query() {
  $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
begin read only;
set local role authenticated;
select public.server_now() as before_clock \gset
select pg_catalog.pg_sleep(0.3);
select public.server_now() > :'before_clock'::timestamptz
  and public.server_now()-:'before_clock'::timestamptz >= interval '0.2 seconds'
  and abs(extract(epoch from (public.server_now()-pg_catalog.clock_timestamp()))) < 5;
rollback;
SQL
}
query >"$tmp/a" & a=$!
query >"$tmp/b" & b=$!
wait "$a"; wait "$b"
for f in "$tmp/a" "$tmp/b"; do
  [ "$(sed '/^[[:space:]]*$/d' "$f")" = t ] || { echo "not ok - concurrent server_now() timestamp did not advance"; exit 1; }
done
echo "ok - concurrent server_now() calls in read-only transactions advance independently"
