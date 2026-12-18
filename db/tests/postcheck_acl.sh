#!/usr/bin/env bash
# Проверка db/ops/postcheck.sql на закрытых таблицах 0237/0238 (#652, TECH-05): на защищённой базе провалов нет;
# отключённый RLS и привилегия (таблицы или колонки) у любой из ролей PUBLIC, anon, authenticated, service_role дают строку ok = false.
# Мутации выполняются в транзакции с откатом. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
# Сначала проверяем все строки на двух чистых базах. Фильтр ниже относится только к мутациям ACL.
db/tests/postcheck_full.sh
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

# Строки провала: последнее поле (ok) = f. Учитываются только проверки таблиц (RLS, привилегии, существование): остальные строки postcheck
# (сигнатуры функций прежних этапов) этим скриптом не оцениваются.
run_pc() { # $1 мутация (SQL), выводит строки с ok = f
  { echo "begin;"; echo "$1"; cat db/ops/postcheck.sql; echo "rollback;"; } > "$T/pc.sql"
  $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/pc.sql" | awk -F'|' '$NF == "f"' | grep -E '^(RLS включён: |нет привилегий у |таблица |ACL 0245: |ACL 0249: |ACL 0254: |ACL 0260: |0249: )' || true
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

# Функции 0245: любая лишняя выдача EXECUTE и отзыв у authenticated на публичных RPC дают провал.
FN_PUB="public.eq_parent_edit_order(uuid,jsonb,text,text) public.eq_parent_cancel_order(uuid,text)"
FN_INT="public.eq_parent_lock_order(uuid,boolean) public.eq_parent_lines_snapshot(uuid)"
for fn in $FN_PUB $FN_INT; do
  for r in anon service_role PUBLIC; do
    out=$(run_pc "grant execute on function $fn to $r;")
    rl=$(echo "$r" | tr 'A-Z' 'a-z')
    echo "$out" | grep -q "ACL 0245: $fn у $rl" && ok "лишний EXECUTE у $r на $fn даёт провал" || bad "лишний EXECUTE у $r на $fn не обнаружен"
  done
done
for fn in $FN_INT; do
  out=$(run_pc "grant execute on function $fn to authenticated;")
  echo "$out" | grep -q "ACL 0245: $fn у authenticated" && ok "EXECUTE у authenticated на внутренней $fn даёт провал" || bad "EXECUTE у authenticated на $fn не обнаружен"
done
for fn in $FN_PUB; do
  out=$(run_pc "revoke execute on function $fn from authenticated;")
  echo "$out" | grep -q "ACL 0245: $fn у authenticated" && ok "отзыв EXECUTE у authenticated на $fn даёт провал" || bad "отзыв EXECUTE на $fn не обнаружен"
done
# Preflight: строка 0245 без лишних прав и со всеми событиями журнала.
pf() { { echo "begin;"; echo "$1"; cat db/ops/preflight.sql; echo "rollback;"; } > "$T/pf.sql"
  $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/pf.sql" | awk -F'|' -v m="${2:-0245_eq_parent_edit_cancel}" '$1 == m {print $3}'; }
[ "$(pf 'select 1;' 0341_can_see_team_anon)" = APPLIED ] || bad "preflight 0341: ожидался APPLIED"
[ "$(pf 'grant execute on function public.can_see_team(uuid,text) to anon;' 0341_can_see_team_anon)" = NOT_APPLIED ] || bad "preflight 0341: пропущен доступ гостя"
[ "$(pf 'revoke execute on function public.can_see_team(uuid,text) from authenticated;' 0341_can_see_team_anon)" = NOT_APPLIED ] || bad "preflight 0341: пропущена потеря доступа authenticated"
[ "$(pf 'select 1;')" = APPLIED ] && ok "preflight 0245: APPLIED на защищённой базе" || bad "preflight 0245 не APPLIED на защищённой базе"
for fn in $FN_PUB $FN_INT; do
  for r in anon service_role PUBLIC; do
    [ "$(pf "grant execute on function $fn to $r;")" != APPLIED ] && ok "preflight 0245: лишний EXECUTE у $r на $fn не считается APPLIED" || bad "preflight 0245 принял EXECUTE у $r на $fn"
  done
done
for fn in $FN_PUB; do
  [ "$(pf "revoke execute on function $fn from authenticated;")" != APPLIED ] && ok "preflight 0245: без EXECUTE у authenticated на $fn не APPLIED" || bad "preflight 0245 принял отзыв EXECUTE на $fn"
done
for v in edit sewing_mark sewing_unmark; do
  lst=$(for e in cancel restore recalc forfeit forfeit_reset sewing_mark sewing_unmark edit; do [ "$e" = "$v" ] || printf "'%s'," "$e"; done); lst=${lst%,}
  # not valid: уже записанные события не мешают проверке самого ограничения
  mut="alter table public.equipment_order_events drop constraint equipment_order_events_event_check; alter table public.equipment_order_events add constraint equipment_order_events_event_check check (event in ($lst)) not valid;"
  st=$(pf "$mut")
  [ "$st" = NOT_APPLIED ] && ok "preflight 0245: без значения $v в ограничении событий NOT_APPLIED" || bad "preflight 0245 дал '$st' без $v"
done

# Функции 0249: лишний EXECUTE и отзыв у authenticated на админских функциях правки; EXECUTE на внутренних функциях журнала; журнал в теле.
F49_PUB="public.eq_edit_order(uuid,text,text,boolean,text,numeric) public.eq_edit_line(uuid,text,int) public.eq_add_line(uuid,text,text,int) public.eq_delete_line(uuid)"
F49_INT="public.eq_edit_snapshot(uuid) public.eq_admin_edit_log(uuid,text,jsonb)"
for fn in $F49_PUB $F49_INT; do
  for r in anon service_role PUBLIC; do
    out=$(run_pc "grant execute on function $fn to $r;"); rl=$(echo "$r" | tr 'A-Z' 'a-z')
    echo "$out" | grep -q "ACL 0249: $fn у $rl" && ok "0249: лишний EXECUTE у $r на $fn даёт провал" || bad "0249: лишний EXECUTE у $r на $fn не обнаружен"
    [ "$(pf "grant execute on function $fn to $r;" 0249_eq_admin_edit_journal)" != APPLIED ] && ok "preflight 0249: лишний EXECUTE у $r на $fn не APPLIED" || bad "preflight 0249 принял EXECUTE у $r на $fn"
  done
done
for fn in $F49_INT; do
  out=$(run_pc "grant execute on function $fn to authenticated;")
  echo "$out" | grep -q "ACL 0249: $fn у authenticated" && ok "0249: EXECUTE у authenticated на внутренней $fn даёт провал" || bad "0249: EXECUTE у authenticated на $fn не обнаружен"
done
for fn in $F49_PUB; do
  out=$(run_pc "revoke execute on function $fn from authenticated;")
  echo "$out" | grep -q "ACL 0249: $fn у authenticated" && ok "0249: отзыв EXECUTE у authenticated на $fn даёт провал" || bad "0249: отзыв EXECUTE на $fn не обнаружен"
done
[ "$(pf 'select 1;' 0249_eq_admin_edit_journal)" = APPLIED ] && ok "preflight 0249: APPLIED на защищённой базе" || bad "preflight 0249 не APPLIED на защищённой базе"
# Тело eq_edit_line без вызова журнала (старое тело из 0208): preflight и postcheck не подтверждают
old="create or replace function public.eq_edit_line(l uuid, sz text, qty int) returns void language sql security definer set search_path = '' as \$q\$ select 1 \$q\$;"
[ "$(pf "$old" 0249_eq_admin_edit_journal)" != APPLIED ] && ok "preflight 0249: тело без журнала не APPLIED" || bad "preflight 0249 принял тело без журнала"
echo "$(run_pc "$old")" | grep -q "0249: тела админских функций правки пишут журнал" && ok "postcheck: тело без журнала даёт провал" || bad "postcheck не обнаружил тело без журнала"
# Функция 0254: лишний EXECUTE у PUBLIC, anon, service_role и отзыв у authenticated; тело и режим не нарушены.
F53="public.eq_parent_orders(uuid)"
for r in anon service_role PUBLIC; do
  rl=$(echo "$r" | tr 'A-Z' 'a-z')
  out=$(run_pc "grant execute on function $F53 to $r;")
  echo "$out" | grep -q "ACL 0254: $F53 у $rl" && ok "0254: лишний EXECUTE у $r даёт провал" || bad "0254: лишний EXECUTE у $r не обнаружен"
  [ "$(pf "grant execute on function $F53 to $r;" 0254_eq_parent_orders)" != APPLIED ] && ok "preflight 0254: лишний EXECUTE у $r не APPLIED" || bad "preflight 0254 принял EXECUTE у $r"
done
out=$(run_pc "revoke execute on function $F53 from authenticated;")
echo "$out" | grep -q "ACL 0254: $F53 у authenticated" && ok "0254: отзыв EXECUTE у authenticated даёт провал" || bad "0254: отзыв EXECUTE не обнаружен"
[ "$(pf "revoke execute on function $F53 from authenticated;" 0254_eq_parent_orders)" != APPLIED ] && ok "preflight 0254: отзыв EXECUTE не APPLIED" || bad "preflight 0254 принял отзыв EXECUTE"
[ "$(pf 'select 1;' 0254_eq_parent_orders)" = APPLIED ] && ok "preflight 0254: APPLIED на защищённой базе" || bad "preflight 0254 не APPLIED на защищённой базе"
[ "$(pf "alter function $F53 volatile;" 0254_eq_parent_orders)" != APPLIED ] && ok "preflight 0254: функция не stable не APPLIED" || bad "preflight 0254 принял не stable"
[ "$(pf "alter function $F53 reset search_path;" 0254_eq_parent_orders)" != APPLIED ] && ok "preflight 0254: без закрытого search_path не APPLIED" || bad "preflight 0254 принял открытый search_path"
# Функции 0260: лишний EXECUTE у любой роли даёт провал строки и preflight; без триггера строка не APPLIED.
F60="public.eq_notify_parent_status()"
for r in anon authenticated service_role PUBLIC; do
  rl=$(echo "$r" | tr 'A-Z' 'a-z')
  out=$(run_pc "grant execute on function $F60 to $r;")
  echo "$out" | grep -q "ACL 0260: $F60 у $rl" && ok "0260: лишний EXECUTE у $r даёт провал" || bad "0260: лишний EXECUTE у $r не обнаружен"
  [ "$(pf "grant execute on function $F60 to $r;" 0260_eq_parent_notify)" != APPLIED ] && ok "preflight 0260: лишний EXECUTE у $r не APPLIED" || bad "preflight 0260 принял EXECUTE у $r"
done
[ "$(pf 'select 1;' 0260_eq_parent_notify)" = APPLIED ] && ok "preflight 0260: APPLIED на защищённой базе" || bad "preflight 0260 не APPLIED на защищённой базе"
[ "$(pf "drop trigger equipment_status_notify_parent on public.equipment_order_status_history;" 0260_eq_parent_notify)" != APPLIED ] && ok "preflight 0260: без триггера статусов не APPLIED" || bad "preflight 0260 принял базу без триггера"
[ "$(pf "alter function $F60 reset search_path;" 0260_eq_parent_notify)" != APPLIED ] && ok "preflight 0260: без закрытого search_path не APPLIED" || bad "preflight 0260 принял открытый search_path"
exit $fail
