#!/usr/bin/env bash
# 0413: два администратора одновременно включают раздел для разных семей или выключают его: показ всегда совпадает с одним подтверждением.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"; fail=0
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
P=00000000-0000-0000-0414-0000000000
clean() {
  q >/dev/null <<SQL
delete from club_settings where club_id = '${P}c1';
delete from club_settings_private.audit_actor where event_id in (select id from audit_log where entity_id = '${P}c1');
delete from audit_log where entity_id = '${P}c1';
delete from groups where club_id = '${P}c1'; delete from users where id = '${P}a1'; delete from clubs where id = '${P}c1';
SQL
}
clean
q -c "insert into clubs (id, name) values ('${P}c1', 'Клуб')" -c "insert into users (id, telegram_id, display_name, is_admin, club_id) values ('${P}a1', 414001, 'Админ', true, '${P}c1')" \
  -c "insert into groups (id, club_id, name) values ('${P}91', '${P}c1', 'U9'), ('${P}92', '${P}c1', 'U11')" >/dev/null || { echo "not ok - homework pilot: подготовка"; exit 1; }
out=$(mktemp -d)
both() { local n=0 g; for g in "$1" "$2"; do n=$((n+1))
  (echo "begin; select set_config('role','authenticated',true), set_config('request.jwt.claims','{\"sub\":\"${P}a1\",\"role\":\"authenticated\"}',true);
         select $g; select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/$n" 2>&1 & sleep 0.2; done; wait; }
state() { q -c "select homework_audience('${P}c1') || ' ' || (select count(*) from club_settings where club_id='${P}c1')"; }
# check <описание> <ожидаемое состояние и число строк> <сколько отказов>
check() { local e; e=$(cat "$out"/1 "$out"/2 | grep -c 'ERROR.*audience changed'); if [ "$(state)" = "$2" ] && [ "$e" = "$3" ] && [ "$(cat "$out"/1 "$out"/2 | grep 'ERROR:' | grep -vc 'transaction is aborted')" = "$3" ]; then echo "ok - homework pilot: $1"
  else echo "not ok - homework pilot: $1 ($(state), отказов $e)"; cat "$out"/*; fail=1; fi; }
U9="array['${P}91']::uuid[]"; U11="array['${P}92']::uuid[]"
both "homework_show($U9, 'off|all')" "homework_show(null, 'off|all')"; check "два администратора включают разное: действует первый, второй получает отказ" "on|${P}91 2" 1
both "homework_show(null, 'on|${P}91')" "homework_show($U11, 'on|${P}91')"; check "раздел открыли всему клубу, выбор группы со старого экрана отклонён" "on|all 1" 1
q -c "update club_settings set value = 'off' where club_id = '${P}c1' and key = 'homework.enabled'" >/dev/null
both "homework_show($U9, 'off|all')" "homework_show($U9, 'off|all')"; check "двойное нажатие: одна запись, повтор отклонён" "on|${P}91 2" 1
both "homework_set_enabled(false)" "homework_show($U11, 'on|${P}91')"; check "выключение первым: старое подтверждение раздел не включает" "off|${P}91 2" 1
q -c "update club_settings set value = 'on' where club_id = '${P}c1' and key = 'homework.enabled'" >/dev/null
both "homework_show($U11, 'on|${P}91')" "homework_set_enabled(false)"; check "выключение вторым: раздел выключен" "off|${P}92 2" 0
rm -rf "$out"; clean; exit $fail
