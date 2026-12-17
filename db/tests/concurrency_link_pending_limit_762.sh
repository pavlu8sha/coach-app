#!/usr/bin/env bash
# Конкурентный тест лимита 5 ожидающих запросов на привязку (#762, миграция 0342).
# Условия: docs/acceptance/link-pending-limit-762.md. Две (и более) независимые сессии psql:
# первая держит транзакцию открытой (pg_sleep до commit), вторая стартует через секунду.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as_sql() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

CL=00000000-0000-0000-0000-000007620001
GR=00000000-0000-0000-0000-000007620002
A=00000000-0000-0000-0000-000007620003   # администратор
P=00000000-0000-0000-0000-000007620004   # родитель
V=syn-762
k() { printf '00000000-0000-0000-0000-0000076201%02d' "$1"; }   # ребёнок N
r() { printf '00000000-0000-0000-0000-0000076202%02d' "$1"; }   # запрос на ребёнка N

q <<SQL >/dev/null
insert into clubs (id, name) values ('$CL', 'Клуб #762') on conflict do nothing;
insert into groups (id, club_id, name) values ('$GR', '$CL', 'Группа #762') on conflict do nothing;
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('$A', 7620003, 'Админ #762', true, '$CL'),
  ('$P', 7620004, 'Родитель #762', false, '$CL') on conflict do nothing;
insert into consent_versions (version) values ('$V') on conflict do nothing;
insert into players (id, club_id, group_id, full_name)
  select ('00000000-0000-0000-0000-0000076201' || lpad(n::text, 2, '0'))::uuid, '$CL', '$GR', 'Ребёнок 762-' || n
  from generate_series(1, 12) n on conflict do nothing;
SQL

# Состояние: ожидающие запросы на детей из $1 (через пробел), отклонённые позавчера — из $2.
state() {
  local sql="delete from link_requests where user_id = '$P'; delete from link_notify_log where user_id = '$P'; delete from rate_limits where key = 'link_flow:$P'; delete from player_guardians where user_id = '$P';"
  local n
  for n in $1; do sql+="insert into link_requests (id, user_id, player_id, status, consent_version, consent_given_at) values ('$(r "$n")', '$P', '$(k "$n")', 'pending', '$V', now());"; done
  for n in $2; do sql+="insert into link_requests (id, user_id, player_id, status, consent_version, consent_given_at, decided_at, decided_by) values ('$(r "$n")', '$P', '$(k "$n")', 'rejected', '$V', now() - interval '3 days', now() - interval '2 days', '$A');"; done
  q -c "$sql" >/dev/null
}
op_request() { echo "select request_link('$(k "$1")', '$V');"; }
op_retry() { echo "select retry_link('$(r "$1")');"; }
op_cancel() { echo "select cancel_link('$(r "$1")');"; }
op_decide() { echo "select decide_link('$(r "$1")', $2);"; }

# Сессия: $1 файл, $2 пользователь, $3 операция, $4 пауза перед commit (сек).
session() { printf 'begin;\n%s%s\nselect pg_sleep(%s);\ncommit;\n' "$(as_sql "$2")" "$3" "$4" >"$1"; }
RA=0; RB=0
race() {  # $1 пользователь A, $2 операция A, $3 пользователь B, $4 операция B
  session "$TMP/a.sql" "$1" "$2" 2; session "$TMP/b.sql" "$3" "$4" 0
  $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$TMP/a.sql" >"$TMP/a.out" 2>&1 & local a=$!
  sleep 1
  $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$TMP/b.sql" >"$TMP/b.out" 2>&1 & local b=$!
  wait $a; RA=$?; wait $b; RB=$?
}
wins() { echo $(( (RA == 0) + (RB == 0) )); }
dead() { cat "$TMP"/*.out 2>/dev/null | grep -ci 'deadlock detected'; }
err() { grep -c "$2" "$TMP/$1.out"; }
pending() { q -c "select count(*) from link_requests where user_id = '$P' and status = 'pending'"; }
row() { q -c "select status || '|' || coalesce((decided_at < now() - interval '1 day')::text, 'null') || '|' || coalesce(decided_by::text, 'null') from link_requests where id = '$(r "$1")'"; }
exists_req() { q -c "select count(*) from link_requests where user_id = '$P' and player_id = '$(k "$1")'"; }
notified() { q -c "select count(*) from link_notify_log where user_id = '$P' and player_id = '$(k "$1")'"; }
show() { echo "# A rc=$RA: $(grep -h ERROR "$TMP/a.out" 2>/dev/null | head -2)"; echo "# B rc=$RB: $(grep -h ERROR "$TMP/b.out" 2>/dev/null | head -2)"; echo "# pending=$(pending)"; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; show; fi; }

# 0. Страж и права (условия 10, 11).
guard=$(q <<'SQL'
select count(*) from pg_proc
 where oid in (to_regprocedure('public.request_link(uuid,text)'), to_regprocedure('public.retry_link(uuid)'))
   and position('link_pending_limit' in prosrc) > 0
SQL
)
acl=$(q <<'SQL'
select bool_and(has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
                and p.prosecdef and p.proconfig = array['search_path=""'])
  from pg_proc p
 where p.oid in (to_regprocedure('public.request_link(uuid,text)'), to_regprocedure('public.retry_link(uuid)'))
SQL
)
check "0.1 request_link и retry_link берут блокировку link_pending_limit" '[ "$guard" = 2 ]'
check "0.2 права: authenticated да, anon нет; security definer; search_path = ''" '[ "$acl" = t ]'

# 1. Два request_link при 4 ожидающих.
state "1 2 3 4" ""
race "$P" "$(op_request 5)" "$P" "$(op_request 6)"
check "1.1 request+request при 4: проходит ровно один, без deadlock" '[ "$(wins)" = 1 ] && [ "$(dead)" = 0 ]'
check "1.2 request+request при 4: ожидающих 5" '[ "$(pending)" = 5 ]'
check "1.3 request+request при 4: второй получил too many pending requests, его строки нет" \
  '[ "$(err b "too many pending requests")" = 1 ] && [ "$(exists_req 6)" = 0 ] && [ "$(notified 6)" = 0 ]'

# 2. Два retry_link разных отклонённых запросов при 4 ожидающих.
state "1 2 3 4" "5 6"
race "$P" "$(op_retry 5)" "$P" "$(op_retry 6)"
check "2.1 retry+retry при 4: проходит ровно один, без deadlock" '[ "$(wins)" = 1 ] && [ "$(dead)" = 0 ]'
check "2.2 retry+retry при 4: ожидающих 5" '[ "$(pending)" = 5 ]'
check "2.3 retry+retry при 4: проигравший запрос не изменён (rejected, прежние decided_at и decided_by), без уведомления" \
  '[ "$(err b "too many pending requests")" = 1 ] && [ "$(row 6)" = "rejected|true|$A" ] && [ "$(notified 6)" = 0 ] && [ "$(notified 5)" = 1 ]'

# 3. request_link против retry_link при 4 ожидающих, оба порядка.
state "1 2 3 4" "6"
race "$P" "$(op_request 5)" "$P" "$(op_retry 6)"
check "3.1 request, затем retry при 4: проходит ровно один, без deadlock" '[ "$(wins)" = 1 ] && [ "$(dead)" = 0 ]'
check "3.2 request, затем retry при 4: ожидающих 5, отклонённый не изменён" \
  '[ "$(pending)" = 5 ] && [ "$(row 6)" = "rejected|true|$A" ] && [ "$(err b "too many pending requests")" = 1 ]'
state "1 2 3 4" "6"
race "$P" "$(op_retry 6)" "$P" "$(op_request 5)"
check "3.3 retry, затем request при 4: проходит ровно один, без deadlock" '[ "$(wins)" = 1 ] && [ "$(dead)" = 0 ]'
check "3.4 retry, затем request при 4: ожидающих 5, строки проигравшего нет" \
  '[ "$(pending)" = 5 ] && [ "$(exists_req 5)" = 0 ] && [ "$(err b "too many pending requests")" = 1 ]'

# 5. Меньше лимита: обе допустимые операции проходят.
state "1 2" "6"
race "$P" "$(op_request 5)" "$P" "$(op_retry 6)"
check "5.1 при 2 ожидающих request и retry проходят оба, без deadlock" '[ "$(wins)" = 2 ] && [ "$(dead)" = 0 ]'
check "5.2 при 2 ожидающих итог 4 ожидающих" '[ "$(pending)" = 4 ]'

# 6. Два retry_link одного и того же запроса.
state "1 2 3" "5"
race "$P" "$(op_retry 5)" "$P" "$(op_retry 5)"
check "6.1 retry одного запроса дважды: проходит один, второй request not found or not rejected" \
  '[ "$(wins)" = 1 ] && [ "$(dead)" = 0 ] && [ "$(err b "request not found or not rejected")" = 1 ]'
check "6.2 retry одного запроса дважды: ожидающих 4, одно уведомление" '[ "$(pending)" = 4 ] && [ "$(notified 5)" = 1 ]'

# 7. cancel_link и decide_link одновременно с retry/request.
state "1 2 3 4" "6"
race "$P" "$(op_retry 6)" "$P" "$(op_cancel 1)"
check "7.1 retry (при 4) и cancel: оба проходят, без deadlock, ожидающих 4" '[ "$(wins)" = 2 ] && [ "$(dead)" = 0 ] && [ "$(pending)" = 4 ]'
state "1 2 3 4" "6"
race "$P" "$(op_cancel 1)" "$P" "$(op_retry 6)"
check "7.2 cancel (держит транзакцию) и retry: без deadlock, ожидающих не больше 5" '[ "$(dead)" = 0 ] && [ "$RA" = 0 ] && [ "$(pending)" -le 5 ]'
state "1 2 3 4" "6"
race "$A" "$(op_decide 1 true)" "$P" "$(op_retry 6)"
check "7.3 decide (подтверждение) и retry: оба проходят, без deadlock, ожидающих 4" '[ "$(wins)" = 2 ] && [ "$(dead)" = 0 ] && [ "$(pending)" = 4 ]'
state "1 2 3 4" "6"
race "$P" "$(op_retry 6)" "$A" "$(op_decide 1 false)"
check "7.4 retry и decide (отказ): оба проходят, без deadlock, ожидающих 4" '[ "$(wins)" = 2 ] && [ "$(dead)" = 0 ] && [ "$(pending)" = 4 ]'
state "1 2 3 4" ""
race "$A" "$(op_decide 1 true)" "$P" "$(op_request 5)"
check "7.5 decide (подтверждение) и request: оба проходят, без deadlock, ожидающих 4" '[ "$(wins)" = 2 ] && [ "$(dead)" = 0 ] && [ "$(pending)" = 4 ]'

# 8. Пачка из шести одновременных вызовов, пять раундов.
storm_dead=0; storm_max=0
for round in 1 2 3 4 5; do
  state "1 2 3 4" "6 7"
  i=0
  for spec in "$P|$(op_request 8)" "$P|$(op_request 9)" "$P|$(op_retry 6)" "$P|$(op_retry 7)" "$P|$(op_cancel 1)" "$A|$(op_decide 2 true)"; do
    i=$((i + 1))
    session "$TMP/s$i.sql" "${spec%%|*}" "${spec#*|}" "0.$((RANDOM % 5))"
  done
  pids=()
  for i in 1 2 3 4 5 6; do $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$TMP/s$i.sql" >"$TMP/s$i.out" 2>&1 & pids+=($!); done
  for pid in "${pids[@]}"; do wait "$pid"; done
  d=$(cat "$TMP"/s*.out | grep -ci 'deadlock detected'); storm_dead=$((storm_dead + d))
  pn=$(pending); [ "$pn" -gt "$storm_max" ] && storm_max=$pn
  unexpected=$(cat "$TMP"/s*.out | grep 'ERROR' | grep -v 'too many pending requests' | grep -v 'request not found' || true)
  [ -n "$unexpected" ] && { echo "# раунд $round: $unexpected"; storm_dead=$((storm_dead + 100)); }
done
check "8.1 шесть одновременных вызовов, 5 раундов: ни одного deadlock и посторонних ошибок" '[ "$storm_dead" = 0 ]'
check "8.2 шесть одновременных вызовов, 5 раундов: ожидающих не больше 5 (максимум $storm_max)" '[ "$storm_max" -le 5 ]'

q -c "delete from link_requests where user_id = '$P'; delete from link_notify_log where user_id = '$P'; delete from rate_limits where key = 'link_flow:$P'; delete from player_guardians where user_id = '$P';" >/dev/null
[ "$fail" = 0 ] && echo "ok - конкурентный лимит ожидающих запросов на привязку (#762)" || { echo "not ok - конкурентный лимит ожидающих запросов на привязку (#762)"; exit 1; }
