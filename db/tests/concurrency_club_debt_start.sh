#!/usr/bin/env bash
# 0486 (#1107): одновременная смена месяца начала долгов. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04860000-0000-0000-0000-00000000c001; A=04860000-0000-0000-0000-00000000c011
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"; }
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0486');
insert into club_profile (club_id, title, bot_username, invite_code) values ('$C', 'Конкурентность 0486', 'conc_486_bot', 'conc-486');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$A', 4869911, '$C', 'Админ', true);
SQL
fail=0
# Два администратора видели сентябрь 2026 и выбрали разные месяцы: второй получает отказ, а не затирает выбор первого
{ as; echo "begin; select club_debt_start_set('$C','2026-07-01','2026-09-01'); select pg_sleep(1); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null & a=$!
sleep 0.4
err=$({ as; echo "select club_debt_start_set('$C','2026-08-01','2026-09-01');"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" 2>&1 >/dev/null) && { echo "not ok - вторая смена прошла поверх первой"; fail=1; }
wait $a
[[ "$err" == *'debt start changed'* ]] && echo "ok - вторая смена отклонена: месяц уже другой" || { echo "not ok - $err"; fail=1; }
# Одинаковый выбор дважды: одна запись в журнале
{ as; echo "begin; select club_debt_start_set('$C','2026-08-01','2026-07-01'); select pg_sleep(1); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null & a=$!
sleep 0.4
{ as; echo "select club_debt_start_set('$C','2026-08-01','2026-07-01');"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null & b=$!
wait $a; wait $b
got=$(q -c "select debt_start || ':' || (select count(*) from audit_log where entity='club_profile' and entity_id='$C') from club_profile where club_id='$C'")
[ "$got" = 2026-08-01:2 ] && echo "ok - из двух одинаковых смен записана одна" || { echo "not ok - $got"; fail=1; }
# Права администратора сняли, пока его смена ждала блокировку: отказ, месяц и журнал прежние
{ echo "begin; select 1 from club_profile where club_id='$C' for update; update users set is_admin=false where id='$A'; select pg_sleep(1); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null & a=$!
sleep 0.4
err=$({ as; echo "select club_debt_start_set('$C','2026-06-01','2026-08-01');"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" 2>&1 >/dev/null) || true
wait $a
got=$(q -c "select debt_start || ':' || (select count(*) from audit_log where entity='club_profile' and entity_id='$C') from club_profile where club_id='$C'")
[[ "$err" == *forbidden* && "$got" = 2026-08-01:2 ]] && echo "ok - права сняты во время ожидания: смена отклонена" || { echo "not ok - $err $got"; fail=1; }
q -c "update club_profile set debt_start = '2026-09-01' where club_id = '$C'" # rollback 0486 отказывает, пока месяц другой
exit $fail
