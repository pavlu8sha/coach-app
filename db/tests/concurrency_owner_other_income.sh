#!/usr/bin/env bash
# Конкурентное внесение прочего поступления и архивирование строки бюджета (миграция 0269, #269 шаг 4а, ревью #1043):
# поступление не привязывается к строке, архивированной до её успешного завершения; порядок блокировок в обе стороны без зависания.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
CL=00000000-0000-0000-0000-0000b0e00c01
OW=00000000-0000-0000-0000-0000b0e00a01
EV=00000000-0000-0000-0000-0000b0e01001
CAT=00000000-0000-0000-0000-0000b0e03001
E1=00000000-0000-0000-0000-0000b0e03101; E2=00000000-0000-0000-0000-0000b0e03102
L1=00000000-0000-0000-0000-0000b0e04001; L2=00000000-0000-0000-0000-0000b0e04002
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность прочих');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$OW', 995392, 'Владелец', false, '$CL');
insert into owner_private.grants (id, user_id, role, club_id, note) values ('00000000-0000-0000-0000-0000b0e00b01', '$OW', 'owner', '$CL', 'тест');
insert into club_events (id, club_id, name, starts_on, base_price, status) values ('$EV', '$CL', 'Конкурентность 4б', date '2099-01-01', 10, 'active');
insert into owner_private.event_budget_lines (id, club_id, target_kind, target_id, name, line_type, planned) values
  ('$L1', '$CL', 'event', '$EV', 'Строка 1', 'income', 100), ('$L2', '$CL', 'event', '$EV', 'Строка 2', 'income', 100);
SQL

# 1. Архивирование держит строку, параллельная поступление ждёт и получает bad line; привязки к архивной строке нет.
{ as "$OW"; echo "begin;"; echo "select public.owner_budget_line_archive('$L1', true);"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & A=$!
sleep 1
t0=$(date +%s)
out=$( { as "$OW"; echo "select public.owner_other_income_add(date '2026-12-01', 10, 'Спонсор', null, null, 'event', '$EV', '$L1');"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $A
echo "$out" | grep -q "bad line" && ok "внесение после архивирования строки отклонено (bad line)" || bad "поступление к строке в архиве не отклонена: $out"
[ $((t1 - t0)) -ge 2 ] && ok "внесение дождалось завершения архивирования (ждала $((t1 - t0)) с)" || bad "поступление не ждала архивирования ($((t1 - t0)) с)"
n=$(q -c "select count(*) from owner_private.other_income where line_id = '$L1'")
[ "$n" = 0 ] && ok "к архивной строке поступлений нет" || bad "к архивной строке поступлений: $n"

# 2. Обратный порядок: поступление держит строку (FOR SHARE), архивирование ждёт; поступление, созданная до архивирования, остаётся.
{ as "$OW"; echo "begin;"; echo "select public.owner_other_income_add(date '2026-12-01', 20, 'Спонсор', null, null, 'event', '$EV', '$L2');"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & B=$!
sleep 1
t0=$(date +%s)
out=$( { as "$OW"; echo "select public.owner_budget_line_archive('$L2', true);"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $B
[ $((t1 - t0)) -ge 2 ] && ok "архивирование дождалось завершения внесения (ждало $((t1 - t0)) с)" || bad "архивирование не ждало привязки ($((t1 - t0)) с)"
echo "$out" | grep -q "archived" && ok "архивирование завершилось без зависания и дедлока" || bad "архивирование не завершилось: $out"
n=$(q -c "select count(*) from owner_private.other_income where line_id = '$L2'")
[ "$n" = 1 ] && ok "поступление, внесённое до архивирования, сохранено" || bad "поступление потеряна: $n"
a=$(q -c "select (archived_at is not null)::text from owner_private.event_budget_lines where id = '$L2'")
[ "$a" = true ] && ok "строка после порядка «поступление, затем архив» архивирована" || bad "строка не архивирована: $a"
exit $fail
