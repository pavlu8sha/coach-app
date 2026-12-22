#!/usr/bin/env bash
# 0421: одновременные создание группы, удаление группы и выдача прав. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04210000-0000-0000-0000-00000000c001; A=04210000-0000-0000-0000-00000000c011; U=04210000-0000-0000-0000-00000000c012; G=04210000-0000-0000-0000-00000000c021
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"; }
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0421');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$A', 4219911, '$C', 'Владелец', true), ('$U', 4219912, '$C', 'Человек', false);
insert into owner_private.grants (user_id, role, club_id) values ('$A', 'owner', '$C');
insert into groups (id, club_id, name, location) values ('$G', '$C', 'Удаляемая', 'Поле');
SQL
# Первая сессия держит транзакцию 1 с, вторая приходит в это время.
pair() { # $1 запрос, $2 файл результата
  { as; echo "begin; select $1; select pg_sleep(1); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>"$2.1" & local a=$!
  sleep 0.4
  { as; echo "select $1;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>"$2.2" & local b=$!
  wait $a; wait $b || true
}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pair "group_save(null,'U7','Поле',true)" "$T/save"
[ "$(q -c "select count(*) from groups where club_id='$C' and lower(name)='u7'")" = 1 ] && grep -q 'group name taken' "$T/save.2" && ok "Г8: одна группа из двух одновременных" || bad "Г8: группа ($(cat "$T/save.2"))"
pair "group_delete('$G')" "$T/del"
[ "$(q -c "select (select count(*) from groups where id='$G') || ':' || (select count(*) from audit_log where entity='groups' and entity_id='$G' and action='delete')")" = 0:1 ] && ok "Г5: удаление один раз" || bad "Г5: удаление"
pair "club_access_set('$U',true,array['Поле'])" "$T/acc"
[ "$(q -c "select (select is_admin from users where id='$U') || ':' || (select count(*) from location_admins where user_id='$U') || ':' || (select count(*) from audit_log where entity='users' and entity_id='$U')")" = true:1:1 ] && ok "Д6: права выданы один раз" || bad "Д6: права"
exit $fail
