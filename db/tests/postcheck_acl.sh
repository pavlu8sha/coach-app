#!/usr/bin/env bash
# Проверка db/ops/postcheck.sql на закрытых таблицах 0237/0238 (#652, TECH-05): на защищённой базе провалов нет;
# отключённый RLS и привилегия (таблицы или колонки) у любой из ролей PUBLIC, anon, authenticated, service_role дают строку ok = false.
# Мутации выполняются в транзакции с откатом. Запуск из scripts/run-db-tests.sh после миграций (на базе с привилегиями по умолчанию Supabase).
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

# Строки провала: последнее поле (ok) = f. Учитываются только проверки таблиц (RLS, привилегии, существование): остальные строки postcheck
# (сигнатуры функций прежних этапов) этим скриптом не оцениваются.
run_pc() { # $1 мутация (SQL), выводит строки с ok = f
  { echo "begin;"; echo "$1"; cat db/ops/postcheck.sql; echo "rollback;"; } > "$T/pc.sql"
  $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/pc.sql" | awk -F'|' '$NF == "f"' | grep -E '^(RLS включён: |нет привилегий у |таблица )' || true
}

base=$(run_pc "select 1;")
[ -z "$base" ] && ok "postcheck на защищённых таблицах: провалов нет" || { bad "postcheck даёт провалы на защищённой базе"; echo "$base"; }

for t in equipment_order_batches equipment_sizes; do
  out=$(run_pc "alter table public.$t disable row level security;")
  echo "$out" | grep -q "RLS включён: $t" && ok "отключённый RLS ($t) даёт провал" || bad "отключённый RLS ($t) не обнаружен"
  for r in anon authenticated service_role public; do
    rr=$r; [ "$r" = public ] && rr="PUBLIC"
    for pr in select insert update delete truncate references trigger; do
      out=$(run_pc "grant $pr on public.$t to $rr;")
      echo "$out" | grep -q "нет привилегий у $r: $t" && ok "привилегия $pr у $r на $t даёт провал" || bad "привилегия $pr у $r на $t не обнаружена"
    done
    if [ "$r" != public ]; then  # PostgreSQL не позволяет выдавать grant option псевдороли PUBLIC
      out=$(run_pc "grant select on public.$t to $rr with grant option;")
      echo "$out" | grep -q "нет привилегий у $r: $t" && ok "привилегия с grant option у $r на $t даёт провал" || bad "привилегия с grant option у $r на $t не обнаружена"
    fi
    out=$(run_pc "grant select (created_at) on public.$t to $rr;" 2>/dev/null || true)
    if [ "$t" = equipment_order_batches ]; then
      echo "$out" | grep -q "нет привилегий у $r: $t" && ok "колоночная привилегия у $r на $t даёт провал" || bad "колоночная привилегия у $r на $t не обнаружена"
    fi
  done
done
exit $fail
