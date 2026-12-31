#!/usr/bin/env bash
# #1120 (0437, С7): два одновременных платежа вместе закрывают месяц. Оба сохраняются, «Спасибо» одно.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
AD=00000000-0000-0000-0000-00001120a001; PA=00000000-0000-0000-0000-00001120b001
CL=00000000-0000-0000-0000-00001120c001; G=00000000-0000-0000-0000-00001120e001; PL=00000000-0000-0000-0000-00001120d001
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$AD"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q <<SQL
insert into clubs (id, name) values ('$CL', 'Спасибо');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 9911201, 'Админ', true, '$CL'), ('$PA', 9911202, 'Родитель', false, '$CL');
insert into groups (id, club_id, name, has_subscription) values ('$G', '$CL', 'CG1120', true);
insert into prices (club_id, group_id, kind, amount, valid_from) values ('$CL', '$G', 'subscription', 165, '2026-01-01');
insert into players (id, club_id, group_id, full_name, status) values ('$PL', '$CL', '$G', 'Игрок 1120', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('$PL', '$PA', 'test', now());
insert into club_settings (club_id, key, value, scope) values ('$CL', 'payments.thanks', 'on', '');
SQL
pay() { echo "select public.payment_add(gen_random_uuid(), '$PL', $1, date '2026-12-20', 'Наличные', date '2026-12-01');"; }
# первый держит блокировку после срабатывания отложенного триггера, второй ждет ее на своем COMMIT
{ as; echo "begin;"; pay 100; echo "set constraints all immediate;"; echo "select pg_sleep(3);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & A=$!
sleep 1; t0=$(date +%s)
{ as; echo "begin;"; pay 65; echo "commit;"; } | timeout 40 $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>&1 || bad "второй платеж не записан"
t1=$(date +%s); wait $A
[ $((t1 - t0)) -ge 1 ] && ok "второй платеж дождался первого" || bad "второй платеж не ждал"
[ "$(q -c "select sum(amount) from payments where player_id = '$PL'")" = "165.00" ] && ok "оба платежа сохранены" || bad "сумма платежей неверна"
n=$(q -c "select count(*) from notifications where user_id = '$PA' and kind = 'subscription_thanks'")
[ "$n" = 1 ] && ok "«Спасибо» одно" || bad "сообщений: $n"
q <<SQL
delete from notifications where user_id = '$PA';
delete from club_settings where club_id = '$CL';
SQL
exit $fail
