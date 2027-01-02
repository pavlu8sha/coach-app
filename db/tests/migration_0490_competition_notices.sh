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
# В полном прогоне в очереди лежат сообщения прошлых проверок: выдача берет старые первыми и не больше 50 за раз
q -c "delete from notifications where state = 'pending'"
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
[ "$(q -c "select string_agg(state || ':' || cardinality(player_ids), ' ' order by created_at) from notifications where user_id = '$(k 12)'")" = "pending:1 skipped:1 pending:1" ] && ok "отозванное до отправки приглашение снято" || bad "снятое: $(q -c "select string_agg(state, ' ' order by created_at) from notifications where user_id = '$(k 12)'")"
# Выдача, продление и отзыв в настоящих отдельных операциях, как у tg-notify
svc() { q -c "set role service_role" -c "$1"; }
claim() { svc "select id || '|' || claim_token || '|' || telegram_id from claim_notifications(50) where telegram_id = 9490212"; }
renew() { local n=0 i t c; while IFS='|' read -r i t c; do [ -n "$i" ] && [ "$(svc "select renew_notifications_v2('$i', '$t', $c)")" = t ] && n=$((n + 1)); done <<<"$1"; echo $n; }
rows=$(claim); [ "$(renew "$rows")" = 2 ] && ok "верные сообщения выдаются и продлеваются" || bad "продление верных: $(renew "$rows")"
# Отзыв идет параллельно с продлением: пока он не завершен, продление ждет строку и затем ее не получает
i=$(q -c "select id from notifications where user_id = '$(k 12)' and kind = 'competition_invite' and state = 'pending'"); row=$(grep "^$i" <<<"$rows")
$PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$T/race" 2>&1 <<SQL &
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"$(k 11)","role":"authenticated"}', false);
begin;
select competition_invites_set('$(k 31)', $(rv), '{}'::uuid[]);
set constraints all immediate;
select pg_sleep(2);
commit;
SQL
pid=$!; sleep 1; t0=$(date +%s%N); got=$(renew "$row"); ms=$(( ($(date +%s%N) - t0) / 1000000 )); wait $pid || { cat "$T/race"; fail=1; }
[ "$got" = 0 ] && [ $ms -gt 300 ] && ok "отзыв параллельно с продлением: приглашение не уходит" || bad "гонка: продлено $got за $ms мс"
adm "select competition_invites_set('$(k 31)', $(rv), array['$(k 21)']::uuid[])"
rows=$(claim); i=$(q -c "select id from notifications where user_id = '$(k 12)' and kind = 'competition_invite' and state = 'pending'"); row=$(grep "^$i" <<<"$rows")
# Сбой постановки (триггеры журнала выключены): устаревшее все равно не уходит, верное собирается при следующей выдаче
q -c "alter table competition_log disable trigger competition_notice_log"
adm "select competition_save('$(k 31)', $(rv), jsonb_build_object('tournament_id', null, 'kind', 'cup', 'name', 'Кубок', 'starts_on', current_date + 20, 'ends_on', null, 'starts_time', null, 'place', 'Стадион', 'terms', null, 'fee', 0, 'answer_until', null), true)"
q -c "alter table competition_log enable trigger competition_notice_log"
[ "$(renew "$row")" = 0 ] && ok "условия изменились, а сообщение не поставилось: устаревшее не уходит" || bad "устаревшее ушло"
q -c "update notifications set claimed_at = null where id = '$i'"; rows=$(claim); r1=$(renew "$(grep "^$i" <<<"$rows")"); rows=$(claim)
[ "$r1" = 0 ] && [ "$(q -c "select text like '%Стадион%' from notifications where id = '$(cut -d'|' -f1 <<<"$rows")'")" = t ] && [ "$(renew "$rows")" = 1 ] && ok "вместо устаревшего уходит верное" || bad "замена устаревшего: $r1 / $rows"
# Семья переключает клуб и возвращается, пока отправитель держит строку: настоящие отдельные операции, продления нет, новая выдача уходит
q -c "update notifications set claimed_at = null where user_id = '$(k 12)' and state = 'pending'"; rows=$(claim)
q -c "insert into clubs (id, name) values ('$(k 02)', 'Другой 0490')" -c "update users set club_id = '$(k 02)' where id = '$(k 12)'"; q -c "update users set club_id = '$(k 01)' where id = '$(k 12)'"
r1=$(renew "$rows"); q -c "update notifications set claimed_at = null where user_id = '$(k 12)' and state = 'pending'"; rows=$(claim)
[ "$r1" = 0 ] && [ "$(renew "$rows")" -ge 1 ] && ok "клуб переключили и вернули: прежняя выдача не уходит, новая уходит" || bad "смена клуба: $r1 / $rows"
# Объем: 300 семей по ребенку. Лимит запроса приложения 8 секунд (CLAUDE.md, 2026-12-23)
q -c "insert into users (id, telegram_id, display_name, club_id) select ('04900000-0000-0000-0003-' || lpad(n::text, 12, '0'))::uuid, 9491000 + n, 'Семья ' || n, '$(k 01)' from generate_series(1, 300) n" \
  -c "insert into players (id, club_id, full_name, status) select ('04900000-0000-0000-0004-' || lpad(n::text, 12, '0'))::uuid, '$(k 01)', 'Ребенок ' || n, 'active' from generate_series(1, 300) n" \
  -c "insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) select ('04900000-0000-0000-0004-' || lpad(n::text, 12, '0'))::uuid, ('04900000-0000-0000-0003-' || lpad(n::text, 12, '0'))::uuid, 'parent', 'v1', now() from generate_series(1, 300) n"
big() { q -c "select count(*) from notifications where state = 'pending' and kind = '$1' and user_id::text like '04900000-0000-0000-0003-%'"; }
timed() { local t0; t0=$(date +%s%N); adm "$1"; MS=$(( ($(date +%s%N) - t0) / 1000000 )); }
timed "select competition_invites_set('$(k 31)', $(rv), array(select ('04900000-0000-0000-0004-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 300) n) || '$(k 21)'::uuid)"
[ "$(big competition_invite)" = 300 ] && [ $MS -lt 4000 ] && ok "300 семей: приглашение быстрее 4 с" || bad "300 семей: приглашений $(big competition_invite) за $MS мс"; echo "# приглашение 300 семей: $MS мс"
timed "select competition_cancel('$(k 31)', $(rv), 'Дождь')"
[ "$(big competition_invite)$(big competition_cancel)" = 0300 ] && [ $MS -lt 4000 ] && ok "300 семей: отмена быстрее 4 с, приглашения сняты" || bad "300 семей: отмена $(big competition_cancel) за $MS мс"; echo "# отмена для 300 семей: $MS мс"
q -c "delete from notifications where competition_id = '$(k 31)'" -c "delete from players where id::text like '04900000-0000-0000-0004-%'" -c "delete from users where id::text like '04900000-0000-0000-0003-%'"
adm "select competition_save('$(k 32)', null, jsonb_build_object('tournament_id', null, 'kind', 'cup', 'name', 'Кубок', 'starts_on', current_date + 20, 'ends_on', null, 'starts_time', null, 'place', 'Парк', 'terms', null, 'fee', 0, 'answer_until', null))"
adm "select competition_invites_set('$(k 32)', 1, array['$(k 21)', '$(k 22)']::uuid[])"
adm "select competition_publish('$(k 32)', 2, competition_get('$(k 32)') ->> 'terms_token')"
q -f $MIG && [ "$(state)" = "$full" ] && [ "$(q -c "select value from club_settings where key = 'competitions.notify' and club_id = '$(k 01)'")" = on ] && ok "повторное применение сохраняет функции и переключатель" || bad "повторное применение"
q -f $RB && [ "$(st $M)" = NOT_APPLIED ] && [ "$(rest)" = "$others" ] && ok "откат: 0490 NOT_APPLIED, остальные строки прежние" || bad "откат: $(st $M)"
back=$(state)
[ "$(q -c "select count(*) from competition_invites where competition_id = '$(k 32)'")$(q -c "select count(*) from club_settings where key = 'competitions.notify'")$(q -c "select club_setting_history_key('competitions.notify')")" = 20f ] && ok "после отката приглашения на месте, переключателя нет" || bad "данные после отката"
adm "select competition_cancel('$(k 32)', $(q -c "select revision from competitions where id = '$(k 32)'"), 'Дождь')" && [ "$(sent | wc -w)" = 1 ] && ok "после отката отмена работает без сообщений" || bad "отмена после отката"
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
broken "открытая служебная функция" "grant execute on function competition_notice(uuid,text,text[]) to authenticated" "revoke execute on function competition_notice(uuid,text,text[]) from authenticated"
broken "выключенный триггер журнала" "alter table competition_log disable trigger competition_notice_log" "alter table competition_log enable trigger competition_notice_log"
broken "выключенный триггер турнира" "alter table tournaments disable trigger competition_notice_tournament" "alter table tournaments enable trigger competition_notice_tournament"
broken "выключенная проверка перед отправкой" "alter table notifications disable trigger competition_notice_gate" "alter table notifications enable trigger competition_notice_gate"
broken "выключенная отметка о смене клуба" "alter table users disable trigger competition_notice_moved" "alter table users enable trigger competition_notice_moved"
exit $fail
