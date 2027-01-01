#!/usr/bin/env bash
# 0478 (С12, С13): preflight на частичной установке, откат с черновиком и с публикацией, повторное применение. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig478"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "$T"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
M=0478_competition_invitations
q -f db/ops/rollback-0490-competition-notices.sql # 0490 (#987) опирается на 0478: на копии проверяется 0478 до нее
RB=db/ops/rollback-0478-competition-invitations.sql
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$M" '$1 == m {print $3}'; }
others() { q -f db/ops/preflight.sql | grep -v "^$M|" | md5sum; }
bodies() { q -c "select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname not like '%competition%'" \
  -c "select md5(jsonb_agg(to_jsonb(t) order by t.id)::text) from tournaments t"; }
q -c "insert into clubs (id, name) values ('04780000-0000-0000-0002-000000000001', 'Миграция 0478')" \
  -c "insert into tournaments (id, club_id, team, kind, name, fee) values ('04780000-0000-0000-0002-000000000002', '04780000-0000-0000-0002-000000000001', 'U9', 'cup', 'Старый', 10)"
[ "$(st)" = APPLIED ] && ok "0478 на полной базе APPLIED" || bad "0478 на полной базе: $(st)"
before=$(bodies); pf=$(others)
q -c "insert into competitions (id, club_id, tournament_id, kind, name) values (gen_random_uuid(), '04780000-0000-0000-0002-000000000001', '04780000-0000-0000-0002-000000000002', 'cup', 'Черновик')"
q -f $RB && [ "$(st)" = NOT_APPLIED ] && [ "$(bodies)" = "$before" ] && [ "$(others)" = "$pf" ] && ok "откат с черновиком: NOT_APPLIED, остальное на месте" || bad "откат с черновиком"
q -f $RB && ok "повторный откат проходит" || bad "повторный откат"
q -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role" -c "alter default privileges in schema public grant all on sequences to anon, authenticated, service_role" \
  -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f db/migrations/$M.sql && q -f db/migrations/$M.sql && [ "$(st)" = APPLIED ] && [ "$(bodies)" = "$before" ] && [ "$(others)" = "$pf" ] \
  && ok "двойное применение с правами Supabase: APPLIED, остальное не изменилось" || bad "применение с правами Supabase: $(st)"
[ "$(q -c "select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r where has_sequence_privilege(r, 'public.competition_log_id_seq', 'usage,select,update')")" = 0 ] && ok "последовательность журнала закрыта" || bad "последовательность журнала открыта"
broken() { # $1 что сломано, $2 сломать, $3 вернуть
  q -c "$2"; local a; a=$(st); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"
}
broken "выключенный триггер турнира" "alter table tournaments disable trigger competition_tournament_guard" "alter table tournaments enable trigger competition_tournament_guard"
broken "выключенный триггер смены условий" "alter table tournaments disable trigger competition_tournament_changed" "alter table tournaments enable trigger competition_tournament_changed"
broken "выключенный RLS" "alter table competition_invites disable row level security" "alter table competition_invites enable row level security"
broken "право на таблицу" "grant select on competition_log to service_role" "revoke select on competition_log from service_role"
broken "ответ, открытый anon" "grant execute on function competition_answer(uuid, uuid, text, text, int) to anon" "revoke execute on function competition_answer(uuid, uuid, text, text, int) from anon"
broken "открытая служебная функция" "grant execute on function competition_facts(uuid) to authenticated" "revoke execute on function competition_facts(uuid) from authenticated"
broken "нет отмены" "alter function competition_cancel(uuid, int, text) rename to competition_cancel_off" "alter function competition_cancel_off(uuid, int, text) rename to competition_cancel"
q -c "insert into competitions (id, club_id, kind, name, status) values (gen_random_uuid(), '04780000-0000-0000-0002-000000000001', 'cup', 'Опубликовано', 'published')"
if q -f $RB; then bad "откат удалил опубликованное"
else grep -q '0478 rollback blocked' "$T/err" && [ "$(q -c 'select count(*) from competitions')" = 1 ] && [ "$(st)" = APPLIED ] && ok "откат с публикацией отказывает, данные на месте" || bad "откат с публикацией: другая причина"; fi
q -f db/migrations/$M.sql && [ "$(q -c 'select name from competitions')" = Опубликовано ] && ok "повторное применение сохраняет данные" || bad "повторное применение с данными"
exit $fail
