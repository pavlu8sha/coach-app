#!/usr/bin/env bash
# Конкурентный повтор ручных операций Owner с одним ключом (миграция 0278, #1023): шесть параллельных вызовов (в транзакции с паузой, чтобы они реально пересеклись)
# дают ровно одну строку, один audit_log, один duplicate=false и пять duplicate=true; разные ключи дают разные строки. Для пяти функций.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
CL=00000000-0000-0000-0000-0000b0f00c01
OW=00000000-0000-0000-0000-0000b0f00a01
CAT=00000000-0000-0000-0000-0000b0f03001
TPL=00000000-0000-0000-0000-0000b0f03201
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }

q <<SQL >/dev/null
insert into clubs (id, name) values ('$CL', 'Конкурентность ключей');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$OW', 995393, 'Владелец', false, '$CL');
insert into owner_private.grants (id, user_id, role, club_id, note) values ('00000000-0000-0000-0000-0000b0f00b01', '$OW', 'owner', '$CL', 'тест');
insert into owner_private.expense_categories (id, club_id, name) values ('$CAT', '$CL', 'Конкурентность');
insert into owner_private.expense_templates (id, club_id, name, category_id, amount) values ('$TPL', '$CL', 'Шаблон', '$CAT', 10);
SQL

# $1 имя, $2 SQL вызова с подстановкой KEY, $3 таблица, $4 действие в audit_log
run_case() {
  local name="$1" call="$2" tbl="$3" act="$4" key1 key2 i out dup_false dup_true
  key1=$(q -c "select gen_random_uuid()"); key2=$(q -c "select gen_random_uuid()")
  local before_a; before_a=$(q -c "select count(*) from public.audit_log where action = '$act'")
  mkdir -p /tmp/conc1023; rm -f /tmp/conc1023/*
  for i in 1 2 3 4 5 6; do
    { as "$OW"; echo "begin;"; echo "select 'R:' || ((${call//KEY/\'$key1\'}) ->> 'duplicate');"; echo "select pg_sleep(1);"; echo "commit;"; } | timeout 60 $PSQL -q -At -d "$DB" > /tmp/conc1023/$i.out 2>&1 &
  done
  wait
  out=$(cat /tmp/conc1023/*.out)
  dup_false=$(echo "$out" | grep -c "^R:false" || true); dup_true=$(echo "$out" | grep -c "^R:true" || true)
  [ "$dup_false" = 1 ] && [ "$dup_true" = 5 ] && ok "$name: шесть параллельных вызовов: один duplicate=false, пять duplicate=true" || { bad "$name: false=$dup_false true=$dup_true: $out"; }
  local n; n=$(q -c "select count(*) from owner_private.$tbl where request_id = '$key1'")
  [ "$n" = 1 ] && ok "$name: по ключу одна строка" || bad "$name: строк по ключу: $n"
  local a; a=$(q -c "select count(*) from public.audit_log where action = '$act'")
  [ "$((a - before_a))" = 1 ] && ok "$name: один audit_log на операцию" || bad "$name: audit_log +$((a - before_a))"
  # разные ключи: два параллельных вызова — две отдельные строки
  local ka kb; ka=$(q -c "select gen_random_uuid()"); kb=$(q -c "select gen_random_uuid()")
  local before_n; before_n=$(q -c "select count(*) from owner_private.$tbl where request_id in ('$ka', '$kb')")
  for k in "$ka" "$kb"; do
    { as "$OW"; echo "begin;"; echo "select ${call//KEY/\'$k\'};"; echo "select pg_sleep(1);"; echo "commit;"; } | timeout 60 $PSQL -q -At -d "$DB" >/dev/null 2>&1 &
  done
  wait
  n=$(q -c "select count(*) from owner_private.$tbl where request_id in ('$ka', '$kb')")
  [ "$n" = 2 ] && ok "$name: два параллельных вызова с разными ключами: две строки" || bad "$name: разные ключи дали $n строк"
}

D="current_date"
run_case "расход" "public.owner_expense_add('$CAT', $D, 10, null, null, 'conc', KEY)" expenses owner_expense.add
run_case "расход из шаблона" "public.owner_expense_add_from_template('$TPL', '$CAT', $D, 11, null, null, 'conc2', KEY)" expenses owner_expense.add
run_case "начисление" "public.owner_salary_accrual_add('Конкурент Иванов', date_trunc('month', current_date)::date, 'fixed', 100, 'основание', KEY)" salary_accruals owner_salary_accrual.add
run_case "выплата" "public.owner_salary_payment_add('Конкурент Иванов', $D, 50, 'Перевод', null, 'conc', KEY)" salary_payments owner_salary_payment.add
run_case "прочее поступление" "public.owner_other_income_add($D, 5, 'Конкурент', null, null, null, null, null, KEY)" other_income owner_other_income.add

# Итоги по таблицам: расходы 2 случая × (1 + 2) = 6, остальные 1 + 2 = 3
n=$(q -c "select count(*) from owner_private.expenses where created_by = '$OW'"); [ "$n" = 6 ] && ok "расходы всего: 6 строк" || bad "расходы всего: $n (ожидалось 6)"
for t in salary_accruals salary_payments other_income; do
  n=$(q -c "select count(*) from owner_private.$t where created_by = '$OW'"); [ "$n" = 3 ] && ok "$t всего: 3 строки" || bad "$t всего: $n (ожидалось 3)"
done
exit $fail
