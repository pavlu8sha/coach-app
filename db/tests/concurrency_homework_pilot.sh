#!/usr/bin/env bash
# 0413: два администратора одновременно выбирают группы: остаётся одна строка с целым списком одного из них; повтор ничего не меняет.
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
         select homework_set_groups($g); select pg_sleep(0.4); commit;") | $PSQL -At -v ON_ERROR_STOP=1 -d "$DB" >"$out/$n" 2>&1 & done; wait; }
state() { q -c "select count(*) || ' ' || coalesce(string_agg(value, ';'), '') from club_settings where club_id='${P}c1' and key='homework.groups'"; }
ok() { if [ "$1" = 1 ] && ! grep -q ERROR "$out"/*; then echo "ok - homework pilot: $2"; else echo "not ok - homework pilot: $2 ($(state))"; cat "$out"/*; fail=1; fi; }
both "array['${P}91']::uuid[]" "array['${P}92']::uuid[]"
s=$(state); [ "$s" = "1 ${P}91" ] || [ "$s" = "1 ${P}92" ]; ok $((1-$?)) "два выбора одновременно оставляют одну строку"
both "array['${P}91']::uuid[]" "array['${P}91']::uuid[]"
[ "$(state)" = "1 ${P}91" ]; ok $((1-$?)) "двойной выбор одной группы"
both null null
[ "$(state)" = "0 " ]; ok $((1-$?)) "двойное снятие списка"
rm -rf "$out"; clean; exit $fail
