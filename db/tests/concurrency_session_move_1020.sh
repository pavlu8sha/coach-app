#!/usr/bin/env bash
# Конкурентность переноса занятия (#1020, 0352, П5-П8): перенос исходного дня и обычное открытие того же дня сериализуются
# одной advisory-блокировкой; два одновременных переноса одного дня дают одно занятие.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
CL=00000000-0000-0000-0000-00001020c001
CO=00000000-0000-0000-0000-00001020a001
G=00000000-0000-0000-0000-00001020e001
PL=00000000-0000-0000-0000-00001020d001
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(q -c "select tbilisi_day(now())")
day() { q -c "select (date '$T' + ($1))::text"; }
O1=$(day -9); O2=$(day -2); D1=$(day -7); D2=$(day -6); D3=$(day -1)

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность переноса');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$CO', 9910201, 'Тренер', false, null);
insert into groups (id, club_id, name) values ('$G', '$CL', 'CG1');
insert into coach_groups (user_id, group_id) values ('$CO', '$G');
insert into weekly_schedule (group_id, weekday, starts_at, kind) values ('$G', extract(isodow from date '$O1')::int, '17:00', 'Групповая');
insert into players (id, club_id, group_id, full_name, status, external_id) values ('$PL', '$CL', '$G', 'Игрок переноса', 'active', 'KS-C1020');
insert into rules (club_id, code, points, explanation, active_from) values ('$CL', 'attendance_present', 1, 'Тренировка', date '2020-01-01');
SQL

# 1. Обычное открытие исходного дня с отметкой держит блокировку; перенос ждёт и получает original already marked.
{ as "$CO"; echo "begin;"; echo "select public.mark_attendance(public.open_session('$G', date '$O1'), '[{\"player_id\":\"$PL\",\"status\":\"present\"}]');"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & A=$!
sleep 1
t0=$(date +%s)
out=$( { as "$CO"; echo "select public.session_special_open('$G', date '$D1', '18:00', 'moved', date '$O1');"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $A
echo "$out" | grep -q "original already marked" && ok "перенос после параллельной отметки исходного дня отклонён" || bad "перенос не отклонён: $out"
[ $((t1 - t0)) -ge 2 ] && ok "перенос дождался открытия ($((t1 - t0)) с)" || bad "перенос не ждал ($((t1 - t0)) с)"
n=$(q -c "select count(*) from sessions where group_id = '$G' and moved_from = date '$O1'")
[ "$n" = 0 ] && ok "переноса дня с отметками нет" || bad "переносов: $n"

# 2. Перенос держит блокировку; обычное открытие того же дня ждёт и получает training_moved.
{ as "$CO"; echo "begin;"; echo "select public.session_special_open('$G', date '$D3', '18:00', 'moved', date '$O2');"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & B=$!
sleep 1
t0=$(date +%s)
out=$( { as "$CO"; echo "select public.open_session('$G', date '$O2');"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $B
echo "$out" | grep -q "training_moved" && ok "обычное открытие после параллельного переноса отклонено (training_moved)" || bad "открытие не отклонено: $out"
[ $((t1 - t0)) -ge 2 ] && ok "открытие дождалось переноса ($((t1 - t0)) с)" || bad "открытие не ждало ($((t1 - t0)) с)"
n=$(q -c "select count(*) from sessions where group_id = '$G' and source_key = 'ATT|$O2'")
[ "$n" = 0 ] && ok "обычного занятия перенесённого дня нет" || bad "обычных занятий: $n"

# 3. Два одновременных переноса одного дня на разные даты: одно занятие, второй получает original already moved.
O3=$(day -16)
{ as "$CO"; echo "begin;"; echo "select public.session_special_open('$G', date '$D1', '18:00', 'moved', date '$O3');"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & C=$!
sleep 1
out=$( { as "$CO"; echo "select public.session_special_open('$G', date '$D2', '18:00', 'moved', date '$O3');"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
wait $C
echo "$out" | grep -q "original already moved" && ok "второй параллельный перенос того же дня отклонён" || bad "второй перенос не отклонён: $out"
n=$(q -c "select count(*) from sessions where group_id = '$G' and moved_from = date '$O3'")
[ "$n" = 1 ] && ok "у дня один перенос" || bad "переносов: $n"

# 4. Два одинаковых плана переноса одновременно (повтор после потери ответа): оба успешны, занятие одно.
F1=$(day 5); F2=$(day 6)
{ as "$CO"; echo "begin;"; echo "select public.session_move_plan('$G', date '$F2', '18:00', date '$F1', false);"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & E=$!
sleep 1
out=$( { as "$CO"; echo "select public.session_move_plan('$G', date '$F2', '18:00', date '$F1', false)->>'created';"; } | timeout 40 $PSQL -q -t -A -d "$DB" 2>&1 || true )
wait $E
echo "$out" | tail -1 | grep -qx "false" && ok "повторный план после параллельного вернул то же занятие (created=false)" || bad "повторный план: $out"
n=$(q -c "select count(*) from sessions where group_id = '$G' and moved_from = date '$F1'")
[ "$n" = 1 ] && ok "запланированный перенос один" || bad "переносов: $n"

# 5. Перепривязка и обычное открытие нового исходного дня: перепривязка держит блокировку, открытие получает training_moved.
O4=$(day -23)
MV=$(q -c "select id from sessions where group_id = '$G' and moved_from = date '$O3'")
{ as "$CO"; echo "begin;"; echo "select public.session_move_relink('$MV','$G','ATT|$D1|moved|1800|$O3', date '$O4', false);"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & H=$!
sleep 1
out=$( { as "$CO"; echo "select public.open_session('$G', date '$O4');"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
wait $H
echo "$out" | grep -q "training_moved" && ok "открытие дня, к которому параллельно привязали перенос, отклонено" || bad "открытие не отклонено: $out"


# 6. Two legacy four-argument unscheduled opens return one exact id.
U=$(day -4)
{ as "$CO"; echo "begin;"; echo "select public.open_session_special('$G', date '$U', '16:15', 'unscheduled');"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & J=$!
sleep 1
out=$( { as "$CO"; echo "select public.open_session_special('$G', date '$U', '16:15', 'unscheduled');"; } | timeout 40 $PSQL -q -t -A -d "$DB" 2>&1 || true )
wait $J
sid=$(q -c "select id from public.sessions where group_id='$G' and source_key='ATT|$U|unscheduled|1615'")
[ -n "$sid" ] && [ "$(printf '%s\n' "$out" | tail -1)" = "$sid" ] && ok "legacy unscheduled retry returns exact canonical id" || bad "legacy unscheduled retry mismatch"
[ "$(q -c "select count(*) from public.sessions where group_id='$G' and source_key='ATT|$U|unscheduled|1615'")" = 1 ] && ok "one legacy unscheduled session" || bad "duplicate legacy unscheduled session"

# 7. Delete an unmarked session concurrently; second call fails, exactly one delete log.
{ as "$CO"; echo "begin;"; echo "select public.session_special_delete('$sid','$G','ATT|$U|unscheduled|1615',false);"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & K=$!
sleep 1
out=$( { as "$CO"; echo "select public.session_special_delete('$sid','$G','ATT|$U|unscheduled|1615',false);"; } | timeout 40 $PSQL -q -t -A -d "$DB" 2>&1 || true )
wait $K
echo "$out" | grep -q "session not found" && ok "second concurrent deletion refuses missing session" || bad "unexpected second deletion: $out"
[ "$(q -c "select count(*) from public.sessions where id='$sid'")" = 0 ] && [ "$(q -c "select count(*) from public.session_move_log where session_id='$sid' and action='delete'")" = 1 ] && ok "one delete audit and no session" || bad "delete audit mismatch"


# 8. Relink holding the old source lock. A stale delete waiting on the old lock
# must NOT delete the same ID after it becomes linked to another original day.
O5=$(day -30)
{ as "$CO"; echo "begin;"; echo "select public.session_move_relink('$MV','$G','ATT|$D1|moved|1800|$O4',date '$O5',false);"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & L=$!
sleep 1
out=$( { as "$CO"; echo "select public.session_special_delete('$MV','$G','ATT|$D1|moved|1800|$O4',true);"; } | timeout 40 $PSQL -q -t -A -d "$DB" 2>&1 || true )
wait $L
echo "$out" | grep -q "session changed" && ok "stale concurrent delete refuses reattached occurrence" || bad "stale concurrent delete: $out"
[ "$(q -c "select source_key from public.sessions where id='$MV'")" = "ATT|$D1|moved|1800|$O5" ] && [ "$(q -c "select count(*) from public.session_move_log where session_id='$MV' and action='delete'")" = 0 ] && ok "reattached session survives with no delete audit" || bad "stale deletion changed occurrence"

# 9. Held relink followed by stale relink; no source deletion, second audit or notification.
O6=$(day -37)
before=$(q -c "select count(*) from public.session_move_log where session_id='$MV' and action='relink'")
notices=$(q -c "select count(*) from public.notifications")
{ as "$CO"; echo "begin;"; echo "select public.session_move_relink('$MV','$G','ATT|$D1|moved|1800|$O5',date '$O6',false);"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & M=$!
sleep 1
out=$( { as "$CO"; echo "select public.session_move_relink('$MV','$G','ATT|$D1|moved|1800|$O5',date '$O3',true);"; } | timeout 40 $PSQL -q -t -A -d "$DB" 2>&1 || true )
wait $M
echo "$out" | grep -q "session changed" && ok "stale concurrent relink refuses reattached occurrence" || bad "stale concurrent relink: $out"
[ "$(q -c "select source_key from public.sessions where id='$MV'")" = "ATT|$D1|moved|1800|$O6" ] && [ "$(q -c "select count(*) from public.session_move_log where session_id='$MV' and action='relink'")" = "$((before+1))" ] && [ "$(q -c "select count(*) from public.notifications")" = "$notices" ] && ok "one relink audit and no notification from stale action" || bad "stale relink changed audit or queue"

q <<SQL
delete from attendance where session_id in (select id from sessions where group_id = '$G');
delete from own_visits where session_id in (select id from sessions where group_id = '$G');
delete from points_ledger where player_id = '$PL';
delete from point_events where player_id = '$PL';
delete from sessions where group_id = '$G';
delete from session_move_log where group_id = '$G';
SQL
exit $fail
