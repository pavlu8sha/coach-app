#!/usr/bin/env bash
# 0447: две одновременные выгрузки при четырех уже сделанных за час (проходит одна), двойной итог и двойная отметка об удалении. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04470000-0000-0000-0000-00000000c001; A=04470000-0000-0000-0000-00000000c011
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0447');
insert into users (id, telegram_id, club_id, display_name) values ('$A', 4409911, '$C', 'Владелец');
insert into owner_private.grants (user_id, role, club_id) values ('$A', 'owner', '$C');
insert into club_exports (club_id, actor_id, status) select '$C', '$A', 'ready' from generate_series(1, 4);
SQL
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as="select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"
{ echo "$as begin; select club_export_begin(); select pg_sleep(1); commit;"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$T/1" 2>&1 & a=$!
sleep 0.4
{ echo "$as select club_export_begin();"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$T/2" 2>&1 || true
wait $a || true
if [ "$(q -c "select count(*) from club_exports where club_id='$C'")" = 5 ] && grep -q 'too many exports' "$T/2"; then echo "ok - В8: одновременная шестая выгрузка отклонена"
else echo "not ok - В8: одновременные выгрузки ($(cat "$T/1" "$T/2"))"; exit 1; fi
E=$(q -c "select id from club_exports where club_id='$C' and status='pending'")
# $1 запрос: первая сессия держит транзакцию, вторая ждет ее
pair() {
  { echo "begin; $1 select pg_sleep(1); commit;"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$T/1" 2>&1 & a=$!
  sleep 0.4; { echo "$1"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" >"$T/2" 2>&1 || true; wait $a || true
}
pair "select club_export_finish('$E', true);"
if [ "$(q -c "select status from club_exports where id='$E'")" = ready ] && grep -q 'not pending' "$T/2"; then echo "ok - итог выгрузки записан один раз"
else echo "not ok - двойной итог ($(cat "$T/2"))"; exit 1; fi
pair "select club_export_removed(array['$E'::uuid]);"
if [ "$(q -c "select count(*) from club_exports where id='$E' and removed_at is not null")" = 1 ] && ! grep -q ERROR "$T/2"; then echo "ok - двойная отметка об удалении безвредна"
else echo "not ok - двойная отметка об удалении ($(cat "$T/2"))"; exit 1; fi
