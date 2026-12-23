#!/usr/bin/env bash
# 0425: владелец одновременно с двух устройств включает «Заказ экипировки родителями». Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04250000-0000-0000-0000-00000000c001; A=04250000-0000-0000-0000-00000000c011
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0425');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$A', 4259911, '$C', 'Владелец', true);
insert into owner_private.grants (user_id, role, club_id) values ('$A', 'owner', '$C');
SQL
write() { # $1 сколько секунд держать транзакцию
  { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"
    echo "begin; select club_setting_write('$C','equipment.parent_order','','on'); select pg_sleep($1); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null
}
write 1 & a=$!; sleep 0.4; write 0 & b=$!
wait $a && wait $b || { echo "not ok - Н1: одновременное сохранение упало"; exit 1; }
[ "$(q -c "select count(*) || ':' || max(value) from club_settings where club_id='$C' and key='equipment.parent_order'")" = 1:on ] \
  && echo "ok - Н1: одна запись настройки, повтор ничего не меняет" || { echo "not ok - Н1: запись настройки"; exit 1; }
