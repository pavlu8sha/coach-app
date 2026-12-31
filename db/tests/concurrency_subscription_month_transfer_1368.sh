#!/usr/bin/env bash
# #1368: «Сформировать месяц» / автосоздание абонементов одновременно с переводом игрока.
# Условия: docs/acceptance/subscription-month-transfer-1368.md. Клон локальной синтетической базы, рабочая база не нужна.
set -euo pipefail
cd "$(dirname "$0")/../.."
src=${DB_NAME:-kickstart_test}
PSQL=${PSQL:-psql}
[[ "$src" =~ ^[A-Za-z_][A-Za-z0-9_]{0,42}$ ]] || exit 2
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
read -r -a psql_args <<< "$PSQL"
(( ${#psql_args[@]} > 0 )) || exit 2
d="${src}_sm_${BASHPID}"; tmp=$(mktemp -d)
worker=
q() { "${psql_args[@]}" -XqAt -v ON_ERROR_STOP=1 -d "$d" "$@"; }
maint() { "${psql_args[@]}" -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
cleanup() {
  if [[ -n "$worker" ]]; then kill "$worker" 2>/dev/null || true; wait "$worker" 2>/dev/null || true; fi
  maint -c "drop database if exists \"$d\" with (force)" >/dev/null
  rm -rf -- "$tmp"
}
trap cleanup EXIT
maint -c "create database \"$d\" template \"$src\""
club=d1368000-0000-0000-0000-000000000001
a=d1368000-0000-0000-0000-000000000002
b=d1368000-0000-0000-0000-000000000003
p=d1368000-0000-0000-0000-000000000004
other=d1368000-0000-0000-0000-000000000005
u1=d1368000-0000-0000-0000-000000000006
u2=d1368000-0000-0000-0000-000000000007
fail=0
ok() { echo "ok - $1"; }
bad() { echo "not ok - $1"; fail=1; }
auth() { printf "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"%s\",\"role\":\"authenticated\"}',false) is not null;\n" "$1"; }
q <<SQL
insert into clubs(id,name) values ('$club','Synthetic month club');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('$u1',13681001,'Synthetic operator 1',true,'$club'),('$u2',13681002,'Synthetic operator 2',true,'$club');
insert into groups(id,club_id,name) values ('$a','$club','U9-X'),('$b','$club','U12-X');
insert into prices(club_id,group_id,kind,amount,valid_from) values
 ('$club','$a','subscription',165,'2026-09-01'),('$club','$b','subscription',200,'2026-09-01');
insert into players(id,club_id,group_id,full_name,status) values
 ('$p','$club','$a','Synthetic moved player','active'),('$other','$club','$a','Synthetic other player','active');
SQL
month="date_trunc('month',public.tbilisi_day(now()))::date"
reset_state() { q -c "delete from subscriptions; update players set group_id='$a' where id='$p' and group_id<>'$a'"; }
generator() {  # $1 manual|auto
  if [[ $1 == manual ]]; then auth "$u2"; echo "select public.create_subscription_month($month);"
  else echo "select public.subscription_month_auto($month);"; fi
}
transfer_sql() {  # перевод с только что полученным предпросмотром
  auth "$u1"
  printf "select public.player_transfer_group('%s','%s',null,true,(select public.player_transfer_group('%s','%s',null,false)->'expectation'));\n" "$p" "$b" "$p" "$b"
}
row() { q -c "select string_agg(case s.group_id when '$a' then 'A' when '$b' then 'B' end || ':' || s.amount_due::int, ',') from subscriptions s where s.player_id='$1' and s.month=$month"; }
wait_sleep() {
  for (( i=0; i<100; i++ )); do
    [[ "$(q -c "select exists(select 1 from pg_stat_activity where datname=current_database() and application_name='$1' and wait_event='PgSleep')")" == t ]] && return
    sleep 0.05
  done
  cat "$tmp/writer.log" >&2; return 1
}
# Запускает $1 и требует, чтобы запрос действительно ждал чужую блокировку. Код завершения запроса — в rc.
run_blocked() {
  local reader seen=false
  PGAPPNAME=sm1368_reader "${psql_args[@]}" -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$d" -f "$1" > "$tmp/reader.log" 2>&1 &
  reader=$!
  for ((i=0; i<60; i++)); do
    if [[ "$(q -c "select exists(select 1 from pg_stat_activity where datname=current_database() and application_name='sm1368_reader' and cardinality(pg_blocking_pids(pid))>0)")" == t ]]; then seen=true; break; fi
    sleep 0.04
  done
  rc=0; wait "$reader" || rc=$?
  wait "$worker"; worker=
  [[ $seen == true ]]
}

for gen in manual auto; do
  # С1: перевод начат раньше — формирование ждет его и берет новую группу и ее цену
  reset_state
  { echo 'begin;'; transfer_sql; echo 'select pg_sleep(2); commit;'; } > "$tmp/writer.sql"
  generator "$gen" > "$tmp/reader.sql"
  PGAPPNAME=sm1368_writer q -f "$tmp/writer.sql" > "$tmp/writer.log" 2>&1 & worker=$!
  wait_sleep sm1368_writer
  if run_blocked "$tmp/reader.sql" && [[ $rc == 0 && "$(row "$p")" == B:200 && "$(row "$other")" == A:165 ]]; then
    ok "$gen: перевод раньше формирования, строка месяца в новой группе с ее ценой, остальные без изменений"
  else bad "$gen: перевод раньше формирования, получено $(row "$p") (ожидалось B:200), сосед $(row "$other")"; cat "$tmp/reader.log"; fi

  # С2: формирование начато раньше — перевод ждет, видит новую строку и просит обновить предпросмотр; повтор переносит строку
  reset_state
  snap=$({ auth "$u1"; echo "select public.player_transfer_group('$p','$b',null,false)->'expectation';"; } | q | tail -n 1)
  { echo 'begin;'; generator "$gen"; echo 'select pg_sleep(2); commit;'; } > "$tmp/writer.sql"
  { auth "$u1"; printf "select public.player_transfer_group('%s','%s',null,true,'%s'::jsonb);\n" "$p" "$b" "$snap"; } > "$tmp/reader.sql"
  PGAPPNAME=sm1368_writer q -f "$tmp/writer.sql" > "$tmp/writer.log" 2>&1 & worker=$!
  wait_sleep sm1368_writer
  if run_blocked "$tmp/reader.sql" && [[ $rc != 0 && "$(row "$p")" == A:165 ]] && grep -qF '40001: PLAYER_TRANSFER_PREVIEW_STALE' "$tmp/reader.log"; then
    ok "$gen: формирование раньше перевода, устаревший предпросмотр отклонен, строка на месте"
  else bad "$gen: формирование раньше перевода, получено $(row "$p"), код $rc"; cat "$tmp/reader.log"; fi
  transfer_sql > "$tmp/again.sql"; q -f "$tmp/again.sql" >/dev/null
  if [[ "$(row "$p")" == B:* ]]; then ok "$gen: повторный перевод переносит неоплаченную строку по правилам 0364"
  else bad "$gen: после повторного перевода $(row "$p")"; fi

  # С3: два формирования одновременно не создают дублей и не блокируют друг друга намертво
  reset_state
  { echo 'begin;'; generator "$gen"; echo 'select pg_sleep(2); commit;'; } > "$tmp/writer.sql"
  generator auto > "$tmp/reader.sql"
  PGAPPNAME=sm1368_writer q -f "$tmp/writer.sql" > "$tmp/writer.log" 2>&1 & worker=$!
  wait_sleep sm1368_writer
  if run_blocked "$tmp/reader.sql" && [[ $rc == 0 && "$(q -c "select count(*)||'/'||count(distinct player_id) from subscriptions where month=$month and player_id in ('$p','$other')")" == 2/2 ]]; then
    ok "$gen: одновременное второе формирование завершилось без дублей"
  else bad "$gen: второе формирование"; cat "$tmp/reader.log"; fi
done

# С4: откат возвращает прежние тела, повторное применение и повтор поверх примененной безопасны; данные не меняются
def() { q -c "select md5(string_agg(pg_get_functiondef(o), '' order by o)) from unnest(array['public.create_subscription_month(date)'::regprocedure::oid,'public.subscription_month_auto(date)'::regprocedure::oid]) o"; }
acl() { q -c "select string_agg(p.proname||coalesce(p.proacl::text,'-')||p.prosecdef, ',' order by p.proname) from pg_proc p where p.proname in ('create_subscription_month','subscription_month_auto')"; }
data() { q -c "select md5(coalesce(string_agg(s::text, '' order by s.id), '')) from subscriptions s"; }
d1=$(def); a1=$(acl); s1=$(data)
q -f db/ops/rollback-0400-subscription-month-player-lock.sql; d2=$(def)
locked=$(q -c "select count(*) from pg_proc where proname in ('create_subscription_month','subscription_month_auto') and prosrc like '%v_locked%'")
q -f db/migrations/0400_subscription_month_player_lock.sql; d3=$(def)
q -f db/migrations/0400_subscription_month_player_lock.sql; d4=$(def)
if [[ "$d1" != "$d2" && "$locked" == 0 && "$d1" == "$d3" && "$d3" == "$d4" && "$a1" == "$(acl)" && "$s1" == "$(data)" ]]; then
  ok 'откат, применение и повторное применение 0400: тела, права и строки месяца ожидаемые'
else bad 'откат или повторное применение 0400'; fi
exit "$fail"
