#!/usr/bin/env bash
# 0426: повтор загрузки во время первой, две разные загрузки одного списка, отмена против новой отметки и двойная отмена.
# Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04260000-0000-0000-0000-00000000c001; A=04260000-0000-0000-0000-00000000c011; S=04260000-0000-0000-0000-00000000c061; G=04260000-0000-0000-0000-00000000c031
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"; }
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0426');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$A', 4269911, '$C', 'Админ', true);
insert into groups (id, club_id, name) values ('$G', '$C', 'U7');
insert into sessions (id, group_id, starts_at) values ('$S', '$G', now());
SQL
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
# Первая сессия держит транзакцию 1 с, вторая приходит в это время.
pair() { # $1 первый запрос, $2 второй, $3 файл результата
  { as; echo "begin; select $1; select pg_sleep(1); commit;"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$3.1" 2>&1 & local a=$!
  sleep 0.4
  { as; echo "select $2;"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$3.2" 2>&1 & local b=$!
  wait $a || true; wait $b || true
}
R1="players_import('04260000-0000-0000-0000-00000000c101','[{\"n\":1,\"name\":\"Первый Игрок\",\"birth\":\"2018-01-01\"},{\"n\":2,\"name\":\"Второй Игрок\",\"birth\":\"2018-01-02\"}]',true)"
R2="${R1/c101/c102}"
pair "$R1" "$R1" "$T/same"
[ "$(q -c "select (select count(*) from players where club_id='$C') || ':' || (select count(*) from player_imports where club_id='$C')")" = 2:1 ] && grep -q '"repeated": true' "$T/same.2" && ok "З9: одновременный повтор запроса вернул прежний итог" || bad "З9: повтор ($(cat "$T/same.2"))"
q -c "delete from player_imports where club_id='$C'; delete from players where club_id='$C';"
pair "$R1" "$R2" "$T/two"
[ "$(q -c "select count(*) from players where club_id='$C'")" = 2 ] && grep -q '"skip": 2' "$T/two.2" && ok "З7: две одновременные загрузки одного списка не создали повторов" || bad "З7: две загрузки ($(cat "$T/two.2"))"
I=$(q -c "select id from player_imports where club_id='$C' and cardinality(player_ids)=2"); P=$(q -c "select id from players where club_id='$C' and full_name='Первый Игрок'")
# Отметка ставится в открытой транзакции, отмена ждет её и видит.
{ echo "begin; insert into attendance (session_id, player_id, status) values ('$S','$P','present'); select pg_sleep(1); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null & a=$!
sleep 0.4; { as; echo "select players_import_undo('$I');"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$T/att" 2>&1 || true; wait $a
[ "$(q -c "select (select count(*) from players where club_id='$C') || ':' || (select count(*) from attendance where session_id='$S')")" = 2:1 ] && grep -q '"used": 1' "$T/att" && ok "З12: отмена дождалась новой отметки и отказала" || bad "З12: отмена и отметка ($(cat "$T/att"))"
q -c "delete from attendance where session_id='$S'"
pair "players_import_undo('$I')" "players_import_undo('$I')" "$T/undo"
[ "$(q -c "select (select count(*) from players where club_id='$C') || ':' || (select count(*) from audit_log where entity='player_imports' and entity_id='$I' and action='players_import_undo')")" = 0:1 ] && grep -q '"deleted": 2' "$T/undo.2" && ok "З12: двойная отмена выполнена один раз" || bad "З12: двойная отмена ($(cat "$T/undo.2"))"
exit $fail
