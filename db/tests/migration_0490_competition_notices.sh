#!/usr/bin/env bash
# 0490 (#987): preflight, откат, повтор, права Supabase и сообщения в настоящих отдельных операциях. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig490"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
rest() { q -f db/ops/preflight.sql | grep -v '^0490_' | md5sum; }
M=0490_competition_notices; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0490-competition-notices.sql
state() { q -c "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), ''), '|' order by p.oid::regprocedure::text))
  from pg_proc p where p.prokind = 'f' and p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')"; }
k() { echo "04900000-0000-0000-0002-0000000000$1"; }
q -c "insert into clubs (id, name) values ('$(k 01)', 'Миграция 0490')" -c "insert into club_settings (club_id, key, value) values ('$(k 01)', 'competitions.notify', 'on')" \
  -c "insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$(k 11)', 9490211, 'Админ', true, '$(k 01)'), ('$(k 12)', 9490212, 'Мама', false, '$(k 01)')" \
  -c "insert into players (id, club_id, full_name, status) values ('$(k 21)', '$(k 01)', 'Аня', 'active'), ('$(k 22)', '$(k 01)', 'Боря', 'active')" \
  -c "insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) values ('$(k 21)', '$(k 12)', 'parent', 'v1', now()), ('$(k 22)', '$(k 12)', 'parent', 'v1', now())"
adm() { q -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$(k 11)\",\"role\":\"authenticated\"}', false)" -c "$1" >/dev/null; }
sent() { q -c "select coalesce(string_agg(kind || ':' || cardinality(player_ids), ' ' order by created_at), '') from notifications where user_id = '$(k 12)'"; }
rv() { q -c "select revision from competitions where id = '$(k 31)'"; }
[ "$(st $M)" = APPLIED ] && ok "0490 на полной базе APPLIED" || bad "0490 на полной базе: $(st $M)"
full=$(state); others=$(rest)
adm "select competition_save('$(k 31)', null, jsonb_build_object('tournament_id', null, 'kind', 'cup', 'name', 'Кубок', 'starts_on', current_date + 20, 'ends_on', null, 'starts_time', null, 'place', 'Парк', 'terms', null, 'fee', 0, 'answer_until', null))"
adm "select competition_invites_set('$(k 31)', 1, array['$(k 21)']::uuid[])"
adm "select competition_publish('$(k 31)', 2, competition_get('$(k 31)') ->> 'terms_token')"
adm "select competition_invites_set('$(k 31)', $(rv), array['$(k 21)', '$(k 22)']::uuid[])"
adm "select competition_invites_set('$(k 31)', $(rv), array['$(k 21)']::uuid[])"
[ "$(sent)" = "competition_invite:1 competition_invite:1 competition_removed:1" ] && ok "отдельные операции: каждая пишет только о своих детях" || bad "сообщения: $(sent)"
q -f $MIG && [ "$(state)" = "$full" ] && [ "$(q -c "select value from club_settings where key = 'competitions.notify' and club_id = '$(k 01)'")" = on ] && ok "повторное применение сохраняет функции и переключатель" || bad "повторное применение"
q -f $RB && [ "$(st $M)" = NOT_APPLIED ] && [ "$(rest)" = "$others" ] && ok "откат: 0490 NOT_APPLIED, остальные строки прежние" || bad "откат: $(st $M)"
back=$(state)
[ "$(q -c "select count(*) from competition_invites where competition_id = '$(k 31)'")$(q -c "select count(*) from club_settings where key = 'competitions.notify'")$(q -c "select club_setting_history_key('competitions.notify')")" = 20f ] && ok "после отката приглашения на месте, переключателя нет" || bad "данные после отката"
adm "select competition_cancel('$(k 31)', $(rv), 'Дождь')" && [ "$(sent | wc -w)" = 3 ] && ok "после отката отмена работает без сообщений" || bad "отмена после отката"
q -f $RB && [ "$(state)" = "$back" ] && ok "повторный откат ничего не меняет" || bad "повторный откат"
# На рабочей базе список ключей хранится с CRLF
q -c "do \$\$ begin execute replace(pg_get_functiondef('public.club_setting_history_key(text)'::regprocedure), chr(10), chr(13) || chr(10)); end \$\$" && q -f $MIG && [ "$(st $M)" = APPLIED ] && ok "список ключей с CRLF: применяется" || bad "CRLF"
q -c "do \$\$ begin execute replace(pg_get_functiondef('public.club_setting_history_key(text)'::regprocedure), chr(13), ''); end \$\$"
full=$(state) # порядок ключей в списке зависит от того, что повторяли раньше (0437, 0464): сравниваем с чистым применением
q -f $RB
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f $MIG && [ "$(st $M)" = APPLIED ] && [ "$(state)" = "$full" ] && ok "применение с правами Supabase: то же состояние" || bad "применение с правами Supabase"
broken() { q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"; }
broken "открытая служебная функция" "grant execute on function competition_notice(uuid,text,uuid,text[]) to authenticated" "revoke execute on function competition_notice(uuid,text,uuid,text[]) from authenticated"
broken "выключенный триггер журнала" "alter table competition_log disable trigger competition_notice_log" "alter table competition_log enable trigger competition_notice_log"
broken "выключенный триггер турнира" "alter table tournaments disable trigger competition_notice_tournament" "alter table tournaments enable trigger competition_notice_tournament"
exit $fail
