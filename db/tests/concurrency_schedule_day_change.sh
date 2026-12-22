#!/usr/bin/env bash
# Конкурентные проверки schedule_day_change_set / _clear (миграция 0280, замечание к PR #1073): до первой строки исключения
# FOR UPDATE ничего не блокирует, поэтому функции берут advisory-блокировку по ключу (группа, день, слот).
# Две сессии перекрываются намеренно (pg_sleep внутри открытой транзакции). Проверяется: два одновременных одинаковых первых
# изменения дают одно изменение, одно сообщение и одну запись журнала; два разных первых изменения идут друг за другом
# (второе помечено «Еще раз», журнал из двух записей с верным старым значением); два одновременных сброса дают один сброс.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
CL=5dc0de00-0000-0000-0000-0000000000a1; AD=5dc0de00-0000-0000-0000-0000000000a2; PA=5dc0de00-0000-0000-0000-0000000000a3
GR=5dc0de00-0000-0000-0000-0000000000a4; KID=5dc0de00-0000-0000-0000-0000000000a5; SL=5dc0de00-0000-0000-0000-0000000000a6
D=2099-11-07  # суббота (isodow 6)
as() { printf "select set_config('role','authenticated',true), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, true);\n" "$AD"; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность расписания');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 994801, 'Админ', true, '$CL'), ('$PA', 994802, 'Родитель', false, '$CL');
insert into groups (id, club_id, name, location) values ('$GR', '$CL', 'U9', 'Исани');
insert into players (id, club_id, group_id, full_name, status) values ('$KID', '$CL', '$GR', 'Ребёнок', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('$KID', '$PA', 't', now());
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, kind) values ('$SL', '$GR', 6, '17:00', '18:30', 'Исани', 'Групповая');
insert into club_settings (club_id, key, value, scope) values ('$CL', 'schedule.notify', 'on', '');
SQL
setsql() {  # $1 = время начала, $2 = пауза внутри транзакции
  echo "begin; $(as) select 'R:' || schedule_day_change_set('$GR', '$D', '$SL', '$1', '18:30', null, false, null, true)::text; select pg_sleep($2); commit;"
}
clearsql() { echo "begin; $(as) select 'R:' || schedule_day_change_clear('$GR', '$D', '$SL', true)::text; select pg_sleep($1); commit;"; }
run2() {  # две перекрывающиеся сессии: первая держит транзакцию 2 с, вторая стартует через 1 с
  $PSQL -q -t -A -d "$DB" -f "$1" > "$TMP/a.out" 2>&1 & pa=$!
  sleep 1
  $PSQL -q -t -A -d "$DB" -f "$2" > "$TMP/b.out" 2>&1 & pb=$!
  wait $pa; wait $pb
}
nmsg() { q -c "select count(*) from notifications where user_id = '$PA' and kind = 'schedule_change'"; }
nlog() { q -c "select count(*) from schedule_day_change_log where group_id = '$GR' and action = '$1'"; }
reset() { q -c "delete from schedule_day_changes where group_id = '$GR'; delete from notifications where user_id = '$PA'; delete from schedule_day_change_log where group_id = '$GR';" >/dev/null; }

# 1. Два одинаковых первых изменения одновременно: одно изменение, одно сообщение, одна запись журнала.
reset
setsql 18:00 2 > "$TMP/a.sql"; setsql 18:00 0 > "$TMP/b.sql"; run2 "$TMP/a.sql" "$TMP/b.sql"
CH=$(cat "$TMP/a.out" "$TMP/b.out" | grep -c '"changed": true')
if [ "$(nmsg)" = "1" ] && [ "$(nlog set)" = "1" ] && [ "$CH" = "1" ] && ! grep -qi 'deadlock\|ERROR' "$TMP/a.out" "$TMP/b.out"; then
  ok "одинаковые первые изменения: одно изменение, одно сообщение, одна запись журнала"
else bad "одинаковые первые изменения (сообщений $(nmsg), журнал $(nlog set), changed=true: $CH)"; cat "$TMP/a.out" "$TMP/b.out"; fi

# 2. Два разных первых изменения одновременно: идут друг за другом; второе знает о первом («Еще раз»), журнал из двух записей.
reset
setsql 18:00 2 > "$TMP/a.sql"; setsql 16:30 0 > "$TMP/b.sql"; run2 "$TMP/a.sql" "$TMP/b.sql"
AG=$(q -c "select count(*) from notifications where user_id = '$PA' and text like 'Еще раз изменено:%'")
FIRST=$(q -c "select count(*) from schedule_day_change_log where group_id = '$GR' and action = 'set' and old_value is null")
if [ "$(nmsg)" = "2" ] && [ "$(nlog set)" = "2" ] && [ "$AG" = "1" ] && [ "$FIRST" = "1" ] \
   && [ "$(q -c "select new_starts from schedule_day_changes where group_id = '$GR'")" = "16:30:00" ] && ! grep -qi 'deadlock\|ERROR' "$TMP/a.out" "$TMP/b.out"; then
  ok "разные первые изменения: последовательно, второе «Еще раз», в журнале одно «было пусто»"
else bad "разные первые изменения (сообщений $(nmsg), журнал $(nlog set), «Еще раз» $AG, первых $FIRST)"; cat "$TMP/a.out" "$TMP/b.out"; fi

# 3. Два одновременных сброса: один сброс, одно сообщение о возврате, одна запись журнала.
clearsql 2 > "$TMP/a.sql"; clearsql 0 > "$TMP/b.sql"; run2 "$TMP/a.sql" "$TMP/b.sql"
RS=$(q -c "select count(*) from notifications where user_id = '$PA' and text like '%снова в 17:00, как обычно%'")
if [ "$(nlog clear)" = "1" ] && [ "$RS" = "1" ] && [ "$(q -c "select count(*) from schedule_day_changes where group_id = '$GR'")" = "0" ] && ! grep -qi 'deadlock\|ERROR' "$TMP/a.out" "$TMP/b.out"; then
  ok "одновременные сбросы: одна запись журнала, исключение снято"
else bad "одновременные сбросы (журнал $(nlog clear), сообщений о возврате $RS)"; cat "$TMP/a.out" "$TMP/b.out"; fi

# 4. open_session и изменение времени одновременно (сессии ещё нет): сессия должна получить новое время, а не старое.
G2=5dc0de00-0000-0000-0000-0000000000b4; SL2=5dc0de00-0000-0000-0000-0000000000b6
q <<SQL
insert into groups (id, club_id, name, location) values ('$G2', '$CL', 'U11', 'Исани');
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, kind)
  values ('$SL2', '$G2', extract(isodow from (now() at time zone 'Asia/Tbilisi'))::int, '17:00', '18:30', 'Исани', 'Групповая');
SQL
TODAY=$(q -c "select (now() at time zone 'Asia/Tbilisi')::date")
openq() { echo "begin; $(as) select 'O:' || open_session('$G2', '$TODAY')::text; select pg_sleep($1); commit;"; }
chgq() { echo "begin; $(as) select 'R:' || schedule_day_change_set('$G2', '$TODAY', '$SL2', '16:30', null, null, false, null, false)::text; select pg_sleep($1); commit;"; }
sess_time() { q -c "select (starts_at at time zone 'Asia/Tbilisi')::time from sessions where group_id = '$G2' and source_key = 'ATT|$TODAY'"; }
for order in open_first change_first; do
  q -c "delete from sessions where group_id = '$G2'; delete from schedule_day_changes where group_id = '$G2';" >/dev/null
  if [ "$order" = open_first ]; then openq 2 > "$TMP/a.sql"; chgq 0 > "$TMP/b.sql"; else chgq 2 > "$TMP/a.sql"; openq 0 > "$TMP/b.sql"; fi
  run2 "$TMP/a.sql" "$TMP/b.sql"
  if [ "$(sess_time)" = "16:30:00" ] && [ "$(q -c "select count(*) from sessions where group_id = '$G2'")" = "1" ] && ! grep -qi 'deadlock\|ERROR' "$TMP/a.out" "$TMP/b.out"; then
    ok "open_session и изменение времени одновременно ($order): сессия на новом времени 16:30, одна"
  else bad "open_session и изменение времени ($order): время сессии $(sess_time)"; cat "$TMP/a.out" "$TMP/b.out"; fi
done
q -c "delete from sessions where group_id = '$G2'; delete from schedule_day_changes where group_id = '$G2';" >/dev/null

reset
exit $fail
