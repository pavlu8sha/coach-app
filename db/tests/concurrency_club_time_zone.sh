#!/usr/bin/env bash
# 0428: одновременная смена часового пояса клуба. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04280000-0000-0000-0000-00000000c001; A=04280000-0000-0000-0000-00000000c011
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"; }
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0428');
insert into club_profile (club_id, title, bot_username, invite_code) values ('$C', 'Конкурентность 0428', 'conc_424_bot', 'conc-424');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$A', 4249911, '$C', 'Админ', true);
SQL
{ as; echo "begin; select club_time_zone_set('$C','Europe/Moscow'); select pg_sleep(1); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null & a=$!
sleep 0.4
{ as; echo "select club_time_zone_set('$C','Europe/Moscow');"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null & b=$!
wait $a; wait $b
got=$(q -c "select time_zone || ':' || (select count(*) from audit_log where entity='club_profile' and entity_id='$C') from club_profile where club_id='$C'")
if [ "$got" = Europe/Moscow:1 ]; then echo "ok - П5: из двух одновременных смен записана одна"; else echo "not ok - П5: $got"; exit 1; fi
