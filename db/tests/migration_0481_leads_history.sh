#!/usr/bin/env bash
# 0481 (#793): повтор 0429 не меняет функции, откат возвращает прежние тела и отказывает при записанной истории. Работает на своей копии базы.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
cd "$(dirname "$0")/../.."
W="${DB}_m481"
$PSQL -q -d postgres -c "drop database if exists $W" -c "create database $W template $DB"
trap '$PSQL -q -d postgres -c "drop database if exists $W"' EXIT
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$W" "$@"; }
st() { q -f db/ops/preflight.sql | awk -F'|' '$1 == "0481_leads_history" {print $3}'; }
fp() { q -c "select md5(string_agg(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,''),'' order by p.proname)) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('trial_move','lead_set_status','trial_history')"; }
fail=0; is() { [ "$1" = "$2" ] && echo "ok - $3" || { echo "not ok - $3: $1 вместо $2"; fail=1; }; }
is "$(st)" APPLIED "0481 применена"
now="$(fp)"
q -f db/migrations/0429_club_time_zone.sql >/dev/null 2>&1 || { echo "not ok - повтор 0429"; fail=1; }
is "$(fp)" "$now" "повтор 0429 не меняет функции 0481"
q -c "insert into clubs(id,name) values ('79320000-0000-0000-0000-000000000c01','Откат 793')" \
  -c "insert into trials(id,club_id,full_name) values ('79320000-0000-0000-0000-000000000e01','79320000-0000-0000-0000-000000000c01','Rollback Kid')" \
  -c "insert into trial_events(trial_id,action,by_family,from_status,to_status) values ('79320000-0000-0000-0000-000000000e01','contact',false,'new','contacted')"
if q -f db/ops/rollback-0481-leads-history.sql >/dev/null 2>&1; then echo "not ok - откат стер бы историю"; fail=1; else echo "ok - откат отказывает, если история записана"; fi
is "$(st)" APPLIED "после отказа ничего не изменилось"
q -c "delete from trial_events"
q -f db/ops/rollback-0481-leads-history.sql >/dev/null 2>&1 || { echo "not ok - откат 0481"; fail=1; }
is "$(st)" NOT_APPLIED "откат 0481"
is "$(q -c "select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('trial_move','lead_set_status') and p.prosrc not like '%trial_events%' and has_function_privilege('authenticated',p.oid,'execute') and not has_function_privilege('anon',p.oid,'execute')")" 2 "прежние функции и права на месте"
q -f db/migrations/0481_leads_history.sql >/dev/null 2>&1; q -f db/migrations/0481_leads_history.sql >/dev/null 2>&1
is "$(st)" APPLIED "повторное применение дважды"
is "$(fp)" "$now" "функции те же"
exit $fail
