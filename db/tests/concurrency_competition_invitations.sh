#!/usr/bin/env bash
# 0478 (С9): одновременные правка, публикация, отмена, ответы и изменения турнира. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
SRC="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
DB="${SRC}_conc478"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
id() { printf '04780000-0000-0000-0001-%012d' "$1"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T"/*.out 2>/dev/null || true; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
# 1 клуб; 2, 3 админы; 4, 5 родители ребенка 11; 12 без родителя; 21.. турниры; 31.. соревнования
q <<SQL
insert into clubs (id, name) values ('$(id 1)', 'Конкурентность 0478');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$(id 2)', 47800012, '$(id 1)', 'Админ', true), ('$(id 3)', 47800013, '$(id 1)', 'Второй админ', true),
  ('$(id 4)', 47800014, '$(id 1)', 'Мама', false), ('$(id 5)', 47800015, '$(id 1)', 'Папа', false);
insert into players (id, club_id, full_name, status) values ('$(id 11)', '$(id 1)', 'Аня', 'active'), ('$(id 12)', '$(id 1)', 'Боря', 'active');
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) values ('$(id 11)', '$(id 4)', 'parent', 'v1', now()), ('$(id 11)', '$(id 5)', 'parent', 'v1', now());
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) select ('04780000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, '$(id 1)', 'U9', 'cup', 'Кубок ' || n, 50, current_date + 30 from generate_series(21, 25) n;
SQL
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$(id "$1")','role','authenticated')::text, false);"; }
# Первая сессия держит транзакцию 1 с, вторая приходит в это время.
pair() {
  echo "$1" | $PSQL -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" >"$T/1.out" 2>&1 &
  sleep 0.4
  echo "$2" | $PSQL -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" >"$T/2.out" 2>&1 || true
  wait
}
hold() { echo "$1 begin; $2 select pg_sleep(1); commit;"; }
r() { sed -n 's/^R://p' "$T/$1.out"; }
err() { grep -q "$2" "$T/$1.out"; }
save() { # id, версия, турнир или null, место, подтверждение
  local t=null; [ "$3" = null ] || t="'$3'"
  echo "select 'R:' || (public.competition_save('$(id "$1")', $2, jsonb_build_object('tournament_id', $t, 'kind', 'cup', 'name', 'Кубок', 'starts_on', current_date + 30, 'ends_on', null, 'starts_time', null, 'place', '$4', 'terms', null, 'fee', 50, 'answer_until', null), $5) ->> 'changed');"; }
kids() { echo "select 'R:' || (public.competition_invites_set('$(id "$1")', $2, array[$3]::uuid[]) ->> 'changed');"; }
A="'$(id 11)'"; B="'$(id 12)'"
publish() { echo "select 'R:' || (public.competition_publish('$(id "$1")', $2, '$3') ->> 'changed');"; }
cancel() { echo "select 'R:' || (public.competition_cancel('$(id "$1")', $2, 'Дождь') ->> 'changed');"; }
drop_() { echo "select 'R:' || public.competition_delete_draft('$(id "$1")');"; }
answer() { echo "select 'R:' || (public.competition_answer('$(id "$1")', $A, '$2', '$3', $4) ->> 'answer');"; }
token() { q -c "select token from competition_facts('$(id "$1")')"; }
logs() { q -c "select count(*) from competition_log where competition_id = '$(id "$1")' and action = '$2'"; }
ready() { q -c "$(as 2)" -c "$(save "$1" null "$2" Парк false)" -c "$(kids "$1" 1 "$A, $B")" -c "$(publish "$1" 2 "$(q -c "select md5('1 ' || jsonb_build_object('starts_on', current_date + 30, 'ends_on', current_date + 30, 'starts_time', null, 'place', 'Парк', 'terms', null, 'fee', 50.00)::text)")")" >"$T/ready.out"; grep -c 'R:true' "$T/ready.out" >/dev/null; }

pair "$(hold "$(as 2)" "$(save 31 null null Парк false)")" "$(as 3) $(save 31 null null Парк false)"
[ "$(r 1)|$(r 2)" = 'true|false' ] && [ "$(logs 31 created)" = 1 ] && ok "повтор competition_save( с тем же ID: одно соревнование" || bad "повтор создания"
pair "$(hold "$(as 2)" "$(save 32 null "$(id 21)" Парк false)")" "$(as 3) $(save 33 null "$(id 21)" Парк false)"
[ "$(r 1)" = true ] && err 2 '23505: already exists' && [ "$(q -c "select count(*) from competitions where tournament_id = '$(id 21)'")" = 1 ] \
  && ok "два приглашения на один турнир: создано одно" || bad "два приглашения на один турнир"
q -c "$(as 2)" -c "$(kids 31 1 "$A")" >/dev/null
pair "$(hold "$(as 2)" "$(kids 31 2 "$A, $B")")" "$(as 3) $(publish 31 2 "$(token 31)")"
[ "$(r 1)" = true ] && err 2 '40001: conflict' && [ "$(q -c "select status from competitions where id = '$(id 31)'")" = draft ] \
  && ok "competition_invites_set( и публикация прежнего списка: публикация отклонена" || bad "правка списка и публикация"
pair "$(hold "$(as 2)" "$(publish 31 3 "$(token 31)")")" "$(as 3) $(publish 31 3 "$(token 31)")"
[ "$(r 1)|$(r 2)" = 'true|false' ] && [ "$(logs 31 published)|$(logs 31 invited)" = '1|2' ] && ok "две competition_publish( сразу: опубликовано один раз" || bad "двойная публикация"
tok=$(token 31)
pair "$(hold "$(as 4)" "$(answer 31 yes "$tok" 1)")" "$(as 5) $(answer 31 no "$tok" 1)"
[ "$(r 1)" = yes ] && err 2 '40001: conflict' && [ "$(logs 31 answered)" = 1 ] && ok "два родителя, разный competition_answer(: второй получает конфликт" || bad "разные ответы двух родителей"
pair "$(hold "$(as 4)" "$(answer 31 no "$tok" 2)")" "$(as 5) $(answer 31 no "$tok" 2)"
[ "$(r 1)|$(r 2)" = 'no|no' ] && [ "$(logs 31 answered)" = 2 ] && ok "два родителя, одинаковый ответ: одна запись в истории" || bad "одинаковые ответы"

ready 34 "$(id 22)" || bad "подготовка 34"
tok=$(token 34)
pair "$(hold "$(as 4)" "$(answer 34 yes "$tok" 1)")" "$(as 2) $(save 34 3 "$(id 22)" Стадион false)"
[ "$(r 1)" = yes ] && err 2 '55000: reconfirm required' && [ "$(token 34)" = "$tok" ] && ok "ответ пришел во время правки: правка просит подтверждение" || bad "ответ и правка"
pair "$(hold "$(as 2)" "$(save 34 3 "$(id 22)" Стадион true)")" "$(as 4) $(answer 34 no "$tok" 2)"
[ "$(r 1)" = true ] && err 2 '40001: conditions changed' && [ "$(logs 34 answered)" = 1 ] && ok "правка, затем ответ на старые условия: отклонен" || bad "правка и ответ"
pair "$(hold "$(as 2)" "$(kids 34 4 "$B")")" "$(as 4) $(answer 34 yes "$(token 34)" 2)"
[ "$(r 1)" = true ] && err 2 'P0002: invitation not found' && [ "$(logs 34 answered)" = 1 ] && ok "отзыв, затем ответ: отклонен" || bad "отзыв и ответ"
pair "$(hold "$(as 2)" "$(cancel 31 4)")" "$(as 3) $(cancel 31 4)"
[ "$(r 1)|$(r 2)" = 'true|false' ] && [ "$(logs 31 cancelled)" = 1 ] && ok "две competition_cancel( сразу: отменено один раз" || bad "двойная отмена"
ready 35 "$(id 23)" || bad "подготовка 35"
pair "$(hold "$(as 2)" "$(cancel 35 3)")" "$(as 4) $(answer 35 yes "$(token 35)" 1)"
[ "$(r 1)" = true ] && err 2 '55000: closed' && [ "$(logs 35 answered)" = 0 ] && ok "отмена, затем ответ: закрыто" || bad "отмена и ответ"

# Турнир меняется одновременно с публикацией
q -c "$(as 2)" -c "$(save 36 null "$(id 24)" Парк false)" -c "$(kids 36 1 "$A")" >/dev/null
pair "$(hold "$(as 3)" "select public.event_set_fee('$(id 24)', 90);")" "$(as 2) $(publish 36 2 "$(token 36)")"
err 2 '40001: conflict' && [ "$(q -c "select status from competitions where id = '$(id 36)'")" = draft ] && ok "смена взноса турнира и публикация: прежние условия не публикуются" || bad "взнос и публикация"
pair "$(hold "$(as 2)" "$(publish 36 2 "$(token 36)")")" "$(as 3) select public.event_delete('$(id 24)');"
[ "$(r 1)" = true ] && err 2 'event not empty' && [ "$(q -c "select count(*) from tournaments where id = '$(id 24)'")" = 1 ] && ok "публикация, затем удаление турнира: турнир остается" || bad "публикация и удаление турнира"
q -c "$(as 2)" -c "$(save 37 null "$(id 25)" Парк false)" -c "$(kids 37 1 "$A")" >/dev/null
pair "$(hold "$(as 3)" "select public.event_delete('$(id 25)');")" "$(as 2) $(publish 37 2 "$(token 37)")"
err 2 'P0002: competition not found' && [ "$(q -c "select count(*) from competitions where id = '$(id 37)'")" = 0 ] && ok "удаление турнира, затем публикация черновика: не найдено" || bad "удаление турнира и публикация"
# Взнос турнира меняется одновременно с ответом семьи (38, турнир 26)
q -c "insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values ('$(id 26)', '$(id 1)', 'U9', 'cup', 'Кубок 26', 50, current_date + 30)"
ready 38 "$(id 26)" || bad "подготовка 38"
state() { q -c "select competition_answer_state(i, f.terms_version) from competition_invites i, competition_facts(i.competition_id) f where i.competition_id = '$(id 38)' and i.player_id = $A"; }
tok=$(token 38)
pair "$(hold "$(as 4)" "$(answer 38 yes "$tok" 1)")" "$(as 2) select public.event_set_fee('$(id 26)', 90);"
[ "$(r 1)" = yes ] && [ "$(state)" = reconfirm ] && ok "ответ, затем смена взноса: нужно подтвердить заново" || bad "ответ и смена взноса"
q -c "$(as 2)" -c "select public.event_set_fee('$(id 26)', 50)" >/dev/null
pair "$(hold "$(as 2)" "select public.event_set_fee('$(id 26)', 90);")" "$(as 4) $(answer 38 yes "$(token 38)" 2)"
err 2 '40001: conditions changed' && [ "$(state)" = reconfirm ] && [ "$(logs 38 answered)" = 1 ] && ok "смена взноса, затем ответ на прежнюю цену: отклонен" || bad "смена взноса и ответ"
pair "$(hold "$(as 2)" "$(drop_ 32)")" "$(as 3) $(drop_ 32)"
[ "$(r 1)|$(r 2)" = 'true|false' ] && ok "две competition_delete_draft( сразу: удалено один раз" || bad "двойное удаление черновика"
exit $fail
