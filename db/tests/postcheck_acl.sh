#!/usr/bin/env bash
# Проверка db/ops/postcheck.sql на закрытых таблицах 0237/0238 (#652, TECH-05): на защищённой базе провалов нет;
# отключённый RLS и привилегия (таблицы или колонки) у любой из ролей PUBLIC, anon, authenticated, service_role дают строку ok = false.
# Мутации выполняются в транзакции с откатом. Запуск из scripts/run-db-tests.sh после миграций (на базе с привилегиями по умолчанию Supabase).
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
# Mutating negative controls must never run against a remote database.
source scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
case "$DB" in *=*|*://*) echo "Refusing connection string in DB_NAME" >&2; exit 2 ;; esac
mode="${POSTCHECK_ACL_MODE:-plain}"
case "$mode" in
  plain) expected0247=t ;;
  supabase-default) expected0247=f ;;
  *) echo 'Invalid POSTCHECK_ACL_MODE: expected plain or supabase-default' >&2; exit 2 ;;
esac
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
# #1208: only the five corrected Owner rows and 0278 metadata contract.
# The separate known can_see_team anon grant must still make 0247 fail in Supabase-default mode.
# Never treat this focused test as a full green postcheck.
owner_pc() {
  { echo "begin;"; printf '%s\n' "$1" ';'; cat db/ops/postcheck.sql; echo "rollback;"; } > "$T/owner.sql"
  $PSQL -Xq -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/owner.sql"
}
owner_baseline=$(owner_pc "select 1;")
if printf '%s\n' "$owner_baseline" | awk -F'|' '
  BEGIN { n=split("0250 0256 0257 0265 0275 0278", ids, " "); for(i=1;i<=n;i++) want[ids[i]]=1 }
  substr($1,1,4) in want { seen[substr($1,1,4)]++; if(NF!=5 || $NF!="t") bad=1 }
  END { for(i=1;i<=n;i++) if(seen[ids[i]]!=1) bad=1; exit bad ? 1 : 0 }'; then
  ok "postcheck Owner: six current signature/ACL rows pass"
else bad "postcheck Owner: missing or failed current contract"; fi
owner_reject() {
  local sql=$1 expected=$2 output
  output=$(owner_pc "$sql") || { bad "Owner metadata query failed"; return; }
  if printf '%s\n' "$output" | awk -F'|' -v id="$expected" 'index($1,id " ")==1 && NF==5 && $NF=="f" {found=1} END {exit found?0:1}'; then
    ok "postcheck Owner: $expected detects synthetic drift"
  else bad "postcheck Owner: $expected missed synthetic drift"; fi
}
owner_reject 'alter function public.owner_expense_add(uuid,date,numeric,text,text,text,uuid) security invoker' 0250
owner_reject 'alter function public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid) set search_path=public' 0256
owner_reject 'grant execute on function public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid) to service_role' 0257
owner_reject 'alter function public.owner_salary_accrual_add(text,date,text,numeric,text,uuid) rename to missing_accrual' 0265
owner_reject 'revoke execute on function public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid) from authenticated' 0275
owner_reject "create function public.owner_expense_add(uuid,date,numeric,text,text,text) returns integer language sql as 'select 1'" 0278
owner_reject 'grant execute on function public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid) to authenticated with grant option' 0278
owner_reject 'grant execute on function public.owner_expense_add(uuid,date,numeric,text,text,text,uuid) to public' 0278
owner_reject "create or replace function public.owner_salary_accrual_add(p_staff text,p_period date,p_kind text,p_amount numeric,p_basis text,p_request uuid default '00000000-0000-0000-0000-000000000001') returns jsonb language plpgsql security definer set search_path='' as 'begin return null; end'" 0278
# 0247 is a real ACL finding, not a false signature check. A grant must never become a green postcheck.
state0247() { awk -F'|' 'index($1,"0247 ")==1 {n++; if(NF==5 && $NF~/^[tf]$/) value=$NF; else bad=1} END {if(n!=1 || bad) exit 1; print value}'; }
before0247=$(printf '%s\n' "$owner_baseline" | state0247) || { bad '0247 baseline missing or malformed'; exit $fail; }
[ "$before0247" = "$expected0247" ] && ok "0247 baseline $mode: $before0247" || bad "0247 unexpected baseline for $mode"
if [ "$mode" = plain ]; then
  owner_reject 'grant execute on function public.can_see_team(uuid,text) to anon' 0247
else
  without0247=$(owner_pc 'revoke execute on function public.can_see_team(uuid,text) from anon' | state0247) || { bad '0247 revoke control failed'; exit $fail; }
  [ "$without0247" = t ] && ok '0247 known extra anon grant is the failing predicate; real fixture remains red' || bad '0247 additional unexplained failure'
fi
after0247=$(owner_pc 'select 1;' | state0247) || { bad '0247 rollback check failed'; exit $fail; }
[ "$after0247" = "$expected0247" ] && ok "0247 post-rollback $mode: $after0247" || bad '0247 fixture changed after control'
exit $fail
