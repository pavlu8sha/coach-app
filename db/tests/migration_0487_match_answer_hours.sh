#!/usr/bin/env bash
# 0487 (#1108): preflight, откат, повтор, права Supabase. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig487"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
rest() { q -f db/ops/preflight.sql | grep -v '^0487_' | md5sum; }
M=0487_match_answer_hours; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0487-match-answer-hours.sql
state() { q -c "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), ''), '|' order by p.oid::regprocedure::text))
  from pg_proc p where p.prokind = 'f' and p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')"; }
C=04870000-0000-0000-0002-000000000001; MT=04870000-0000-0000-0002-000000000002
q -c "insert into clubs (id, name) values ('$C', 'Откат 0487')" -c "insert into club_settings (club_id, key, value) values ('$C', 'matches.rsvpHours', '12')" \
  -c "insert into matches (id, club_id, played_on, team, kind, lifecycle_status, starts_at, rsvp_hours) values ('$MT', '$C', current_date + 5, 'U9', 'friendly', 'draft', now() + interval '5 days', null)" \
  -c "update matches set lifecycle_status = 'published', published_at = now() where id = '$MT'"
[ "$(st $M)" = APPLIED ] && ok "0487 на полной базе APPLIED" || bad "0487 на полной базе: $(st $M)"
full=$(state); others=$(rest)
q -f $MIG && [ "$(state)" = "$full" ] && [ "$(q -c "select rsvp_hours from matches where id = '$MT'")" = 12 ] && ok "повторное применение сохраняет функции и срок матча" || bad "повторное применение"
if q -f $RB; then bad "откат при матче с другим сроком должен отказать"; else [ "$(state)" = "$full" ] && ok "откат отказывает, пока впереди матч с другим сроком" || bad "после отказа отката функции изменились"; fi
q -c "alter table matches disable trigger match_rsvp_hours_snap" -c "update matches set rsvp_hours = 24 where id = '$MT'" -c "alter table matches enable trigger match_rsvp_hours_snap"
q -f $RB && [ "$(st $M)" = NOT_APPLIED ] && [ "$(rest)" = "$others" ] && ok "откат: 0487 NOT_APPLIED, остальные строки прежние" || bad "откат"
back=$(state)
[ "$(q -c "select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'rsvp_hours|match_hours_setting|matches.rsvpHours'")" = 0 ] && ok "после отката нет ссылок на срок матча" || bad "после отката остались ссылки"
q -f $RB && [ "$(state)" = "$back" ] && ok "повторный откат ничего не меняет" || bad "повторный откат"
# На рабочей базе часть функций сохранена с CRLF: миграция должна их узнать и получить те же тела
q -c "do \$\$ declare f text; begin foreach f in array array['match_rsvp_publish(uuid)','match_rsvp_invite(uuid,uuid[])','match_rsvp_update(uuid,jsonb)','match_rsvp_reschedule(uuid,timestamptz,text,text)','rsvp_notify_parent(uuid,uuid,text,uuid[],text)','rsvp_notify_series(uuid[])','rsvp_auto_reminders()'] loop
  execute replace(pg_get_functiondef(('public.' || f)::regprocedure), chr(10), chr(13) || chr(10)); end loop; end \$\$"
[ "$(q -c "select count(*) from pg_proc where pronamespace = 'public'::regnamespace and position(chr(13) in prosrc) > 0")" = 7 ] && q -f $MIG && [ "$(state)" = "$full" ] && ok "тела с CRLF: применяется, итог тот же" || bad "тела с CRLF"
q -f $RB && [ "$(state)" = "$back" ] && ok "откат после CRLF: прежнее состояние" || bad "откат после CRLF"
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f $MIG && [ "$(st $M)" = APPLIED ] && [ "$(state)" = "$full" ] && ok "применение с правами Supabase: то же состояние" || bad "применение с правами Supabase"
broken() { q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"; }
broken "открытая служебная функция" "grant execute on function match_hours_setting(uuid,text) to authenticated" "revoke execute on function match_hours_setting(uuid,text) from authenticated"
broken "срок матча без защиты" "alter table matches disable trigger match_rsvp_hours_snap" "alter table matches enable trigger match_rsvp_hours_snap"
broken "нет проверки часов" "alter table club_settings rename constraint club_settings_match_hours to x487" "alter table club_settings rename constraint x487 to club_settings_match_hours"
exit $fail
