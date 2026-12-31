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
delete from groups where club_id = '${P}c1'; delete from users where id = '${P}a1'; delete from clubs where id in ('${P}c1', '${P}c2');
SQL
}
clean
q -c "insert into clubs (id, name) values ('${P}c1', 'Клуб'), ('${P}c2', 'Другой клуб')" -c "insert into users (id, telegram_id, display_name, is_admin, club_id) values ('${P}a1', 414001, 'Админ', true, '${P}c1')" \
  -c "insert into groups (id, club_id, name) values ('${P}91', '${P}c1', 'U9'), ('${P}92', '${P}c1', 'U11')" >/dev/null || { echo "not ok - homework pilot: подготовка"; exit 1; }
out=$(mktemp -d)
as() { echo "begin; select set_config('role','authenticated',true), set_config('request.jwt.claims','{\"sub\":\"${P}a1\",\"role\":\"authenticated\"}',true); select $1; select pg_sleep(0.6); commit;"; }
pair() { (echo "$1" | $PSQL -At -d "$DB" >"$out/1" 2>&1) & sleep 0.2; (echo "$2" | $PSQL -At -d "$DB" >"$out/2" 2>&1) & wait; }
both() { pair "$(as "$1")" "$(as "$2")"; }
raw() { q -c "select homework_audience('${P}c1')"; }
state() { q -c "select regexp_replace(homework_audience('${P}c1'), '\|\d+$', '')"; }
# check <описание> <ожидаемое состояние> <сколько отказов> [текст отказа]
check() { local e; e=$(cat "$out"/1 "$out"/2 | grep -c "ERROR.*${4:-audience changed}"); if [ "$(state)" = "$2" ] && [ "$e" = "$3" ] && [ "$(cat "$out"/1 "$out"/2 | grep 'ERROR:' | grep -vc 'transaction is aborted')" = "$3" ]; then echo "ok - homework pilot: $1"
  else echo "not ok - homework pilot: $1 ($(raw), отказов $e)"; cat "$out"/*; fail=1; fi; }
U9="array['${P}91']::uuid[]"; U11="array['${P}92']::uuid[]"
s=$(raw); both "homework_show($U9, '$s')" "homework_show(null, '$s')"; check "два администратора включают разное: действует первый, второй получает отказ" "on|${P}91" 1
s=$(raw); both "homework_show(null, '$s')" "homework_show($U11, '$s')"; check "раздел открыли всему клубу, выбор группы со старого экрана отклонён" "on|all" 1
s=$(raw); both "homework_show($U9, '$s')" "homework_show($U9, '$s')"; check "двойное нажатие: повтор отклонён" "on|${P}91" 1
s=$(raw); both "homework_set_enabled(false)" "homework_show($U11, '$s')"; check "выключение первым: старое подтверждение раздел не включает" "off|${P}91" 1
s=$(raw); q -c "$(as "homework_show($U9, '$s')")" -c "$(as "homework_set_enabled(false)")" >/dev/null
both "1" "homework_show($U9, '$s')"; check "включили и снова выключили: старое подтверждение отклонено" "off|${P}91" 1
s=$(raw); both "homework_show($U11, '$s')" "homework_set_enabled(false)"; check "выключение вторым: раздел выключен" "off|${P}92" 0
# администратора лишают прав или переводят в другой клуб, пока его операция ждёт
lose() { # $1 описание, $2 изменение, $3 вызов, $4 ожидаемое состояние
  pair "begin; update users set $2 where id='${P}a1'; select pg_sleep(0.6); commit;" "$(as "$3")"; check "$1" "$4" 1 forbidden
  q -c "select 1 where exists (select 1 from club_settings where club_id='${P}c2')" | grep -q 1 && { echo "not ok - homework pilot: $1: запись в другом клубе"; fail=1; }
  q -c "update users set is_admin=true, club_id='${P}c1' where id='${P}a1'" >/dev/null; }
s=$(raw)
lose "права отозваны: включение отклонено" "is_admin=false" "homework_show($U9, '$s')" "off|${P}92"
lose "администратор в другом клубе: включение отклонено" "club_id='${P}c2'" "homework_show($U9, '$s')" "off|${P}92"
q -c "$(as "homework_show($U9, '$s')")" >/dev/null
lose "права отозваны: выключение отклонено" "is_admin=false" "homework_set_enabled(false)" "on|${P}91"
lose "администратор в другом клубе: выключение отклонено" "club_id='${P}c2'" "homework_set_enabled(false)" "on|${P}91"
rm -rf "$out"; clean; exit $fail
