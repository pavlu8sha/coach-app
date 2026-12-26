#!/usr/bin/env bash
# 0463 (Т5): одновременные создание теста, открытие ведомости, сохранение и публикация не дают дублей и потерянных правок. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
SRC="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
# Копия базы: откат 0463 проверяется на пустом модуле, поэтому тесты в общей базе не оставляем.
DB="${SRC}_conc463"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
id() { printf '04630000-0000-0000-0000-%012d' "$1"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q <<SQL
insert into clubs (id, name) values ('$(id 1)', 'Конкурентность 0463');
insert into users (id, telegram_id, club_id, display_name) values ('$(id 2)', 4630002, '$(id 1)', 'Тренер'), ('$(id 3)', 4630003, '$(id 1)', 'Второй тренер');
insert into groups (id, club_id, name) values ('$(id 4)', '$(id 1)', 'Т-0463');
insert into coach_groups (user_id, group_id) values ('$(id 2)', '$(id 4)'), ('$(id 3)', '$(id 4)');
insert into players (id, club_id, group_id, full_name, status, external_id) values ('$(id 5)', '$(id 1)', '$(id 4)', 'Игрок', 'active', 'C463-1');
SQL
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$1','role','authenticated')::text, false);"; }
# Первая сессия держит транзакцию 1 с, вторая приходит в это время. Ответы и ошибки: $T/$1.1 и $T/$1.2.
pair() { # $1 имя, $2 и $3 сотрудники, $4 и $5 запросы
  { as "$2"; echo "begin; select 'R:' || ($4); select pg_sleep(1); commit;"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" >"$T/$1.1" 2>&1 &
  sleep 0.4
  { as "$3"; echo "select 'R:' || ($5);"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" >"$T/$1.2" 2>&1 || true
  wait
}
r() { sed -n 's/^R://p' "$T/$1"; }
def="public.testing_create_definition('$(id 4)', 'Челнок', 'сек', null)"
pair def "$(id 2)" "$(id 3)" "$def" "$def"
D=$(r def.1)
[ -n "$D" ] && [ "$D" = "$(r def.2)" ] && [ "$(q -c "select count(*) from testing_definitions where club_id = '$(id 1)'")" = 1 ] \
  && ok "одновременное создание: один тест" || { cat "$T"/def.*; bad "одновременное создание теста"; }
open="public.testing_open('$(id 4)', '$D', (now() at time zone 'Asia/Tbilisi')::date)"
pair open "$(id 2)" "$(id 3)" "$open" "$open"
S=$(r open.1)
[ -n "$S" ] && [ "$S" = "$(r open.2)" ] && [ "$(q -c "select (select count(*) from testing_sheets) || '|' || (select count(*) from testing_rows)")" = '1|1' ] \
  && ok "одновременное открытие: одна ведомость, состав не удвоен" || { cat "$T"/open.*; bad "одновременное открытие ведомости"; }
save() { echo "public.testing_save('$S', $1, '[{\"player_id\":\"$(id 5)\",\"value\":\"$2\",\"skipped\":false,\"reason\":null}]')"; }
pair same "$(id 2)" "$(id 2)" "$(save 0 7)" "$(save 0 7)"
[ "$(r same.1)|$(r same.2)" = '1|1' ] && [ "$(q -c "select revision from testing_sheets")" = 1 ] \
  && ok "повтор того же сохранения: одна версия" || { cat "$T"/same.*; bad "повтор сохранения"; }
pair diff "$(id 2)" "$(id 3)" "$(save 1 8)" "$(save 1 9)"
[ "$(r diff.1)" = 2 ] && grep -q '40001' "$T/diff.2" && [ "$(q -c "select s.revision || '|' || r.value from testing_sheets s join testing_rows r on r.sheet_id = s.id")" = '2|8' ] \
  && ok "другая правка на старой версии отклонена" || { cat "$T"/diff.*; bad "потерянная правка"; }
pub="coalesce(public.testing_publish('$S', 2)::text, '')"
pair pub "$(id 2)" "$(id 2)" "$pub" "$pub"
grep -q '^R:' "$T/pub.1" && grep -q '^R:' "$T/pub.2" && [ "$(q -c "select revision || '|' || (published_at is not null) from testing_sheets")" = '3|true' ] \
  && ok "повтор публикации: опубликовано один раз" || { cat "$T"/pub.*; bad "повтор публикации"; }
exit $fail
