#!/usr/bin/env bash
# #1322 (0442, С6, С7), #1325 (0491, Г13): правка способа одновременно с отменой, второй правкой и передачей кассы. Своя одноразовая копия базы: вымышленные оплаты не остаются в общей.
set -euo pipefail
SRC="${DB_NAME:-kickstart_test}"; DB="${SRC}_pmrace"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
i() { printf "md5('1322-race/%s')::uuid" "$1"; }
as="select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub',$(i admin),'role','authenticated')::text, false);"
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
N=25; out=$(mktemp -d); trap 'rm -rf -- "$out"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
q <<SQL
insert into clubs (id, name) values ($(i club), 'Гонка способов');
insert into users (id, telegram_id, is_admin, club_id) values ($(i admin), 9132201, true, $(i club)), ($(i owner), 9132202, false, $(i club));
insert into owner_private.grants (id, user_id, role, club_id, note) values ($(i grant), $(i owner), 'owner', $(i club), 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values ($(i club), $(i owner));
insert into groups (id, club_id, name, location) values ($(i g), $(i club), 'Г-1322', 'Ф');
set session_replication_role = replica;
insert into players (id, club_id, full_name, status, group_id) select md5('1322-race/p' || n)::uuid, $(i club), 'И' || n, 'active', $(i g) from generate_series(1, $N) n;
insert into camps (id, club_id, name, starts_on, ends_on) values ($(i camp), $(i club), 'С', '2027-01-01', '2027-01-02');
insert into camp_participants (id, camp_id, player_id) select md5('1322-race/cp' || n)::uuid, $(i camp), md5('1322-race/p' || n)::uuid from generate_series(1, $N) n;
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method, recorded_by) select md5('1322-race/camp' || n)::uuid, $(i camp), md5('1322-race/cp' || n)::uuid, md5('1322-race/p' || n)::uuid, 50, '2026-12-01', 'payment', 'Наличные', $(i admin) from generate_series(1, $N) n;
insert into camp_participants (id, camp_id, player_id, guest_name) select md5('1322-race/gp' || n)::uuid, $(i camp), null, 'Гость ' || n from generate_series(1, $N) n;
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method, recorded_by) select md5('1322-race/' || k || n)::uuid, $(i camp), md5('1322-race/gp' || n)::uuid, null, 50, '2026-12-01', 'payment', 'Наличные', $(i admin) from generate_series(1, $N) n, unnest(array['guest', 'ghand']) k;
insert into sessions (id, group_id, starts_at) values ($(i s), $(i g), '2026-12-07 18:00+04');
insert into own_visits (session_id, player_id, amount, paid, paid_amount, method) select $(i s), md5('1322-race/p' || n)::uuid, 30, true, 30, 'Наличные' from generate_series(1, $N) n;
insert into equipment_orders (id, club_id, player_id, total, paid) select md5('1322-race/o' || n)::uuid, $(i club), md5('1322-race/p' || n)::uuid, 90, 90 from generate_series(1, $N) n;
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op, recorded_by)
  select md5('1322-race/own' || n)::uuid, 'own_visit', $(i s), md5('1322-race/p' || n)::uuid, 30, date '2026-12-07', 'Наличные', 'payment', $(i admin) from generate_series(1, $N) n
  union all select md5('1322-race/eq' || n)::uuid, 'equipment', md5('1322-race/o' || n)::uuid, md5('1322-race/p' || n)::uuid, 90, '2026-12-07', 'Наличные', 'payment', $(i admin) from generate_series(1, $N) n
  union all select md5('1322-race/ind' || n)::uuid, 'individual', md5('1322-race/i' || n)::uuid, md5('1322-race/p' || n)::uuid, 60, '2026-12-07', 'Наличные', 'payment', $(i admin) from generate_series(1, $N) n;
insert into matches (id, club_id, played_on, team, kind) values ($(i m), $(i club), '2026-12-05', 'U9', 'friendly');
insert into match_fees (match_id, player_id, amount) select $(i m), md5('1322-race/p' || n)::uuid, 25 from generate_series(1, $N) n;
insert into match_payments (id, match_id, player_id, amount, paid_on, method, recorded_by) select md5('1322-race/match' || n)::uuid, $(i m), md5('1322-race/p' || n)::uuid, 25, '2026-12-05', 'Наличные', $(i admin) from generate_series(1, $N) n;
insert into tournaments (id, club_id, team, kind, name, fee) values ($(i t), $(i club), 'U9', 'championship', 'Ч', 80);
insert into tournament_fees (tournament_id, player_id, amount) select $(i t), md5('1322-race/p' || n)::uuid, 80 from generate_series(1, $N) n;
insert into tournament_payments (id, tournament_id, player_id, amount, paid_on, method, recorded_by) select md5('1322-race/tour' || n)::uuid, $(i t), md5('1322-race/p' || n)::uuid, 80, '2026-12-05', 'Наличные', $(i admin) from generate_series(1, $N) n;
set session_replication_role = origin;
SQL
# Правки идут с первой строки, отмены и передача — с последней: встречаются посередине, поэтому выигрывают то одни, то другие.
run() { { echo "$as"; for n in $(case $1 in c*) seq 1 $N;; *) seq $N -1 1;; esac); do echo "${2//@/$n}"; done; } | $PSQL -XqAt -d "$DB" >"$out/$1" 2>&1 || true; }
chg() { echo "select 'C:' || (payment_method_change('$1', md5('1322-race/$2@')::uuid, 'Перевод', 'Наличные')->>'changed');"; }
pids=()
bg() { run "$@" & pids+=($!); }
bg c1 "$(chg camp_payments camp) $(chg service_payments own) $(chg service_payments eq) $(chg service_payments ind) $(chg match_payments match) $(chg tournament_payments tour) $(chg camp_payments guest) $(chg camp_payments ghand)"
bg c2 "$(chg service_payments ind) $(chg service_payments eq) $(chg camp_payments camp) $(chg service_payments own) $(chg tournament_payments tour) $(chg match_payments match) $(chg camp_payments ghand) $(chg camp_payments guest)"
bg x1 "select camp_cancel_payment(md5('1322-race/camp@')::uuid);"
bg x2 "select own_visit_set_paid($(i s), md5('1322-race/p@')::uuid, false);"
bg x3 "select eq_reverse_payment(md5('1322-race/eq@')::uuid, 'ошибка');"
bg x4 "select match_cancel_payment(md5('1322-race/match@')::uuid);"
bg x5 "select event_cancel_payment(md5('1322-race/tour@')::uuid);"
bg x6 "select camp_cancel_payment(md5('1322-race/guest@')::uuid);"
bg h2 "select cash_handover_create(jsonb_build_array(jsonb_build_object('type','camp_payments','id',md5('1322-race/ghand@')::uuid,'amount',50)), null, md5('1322-race/gk@')::uuid);"
bg h1 "select cash_handover_create(jsonb_build_array(jsonb_build_object('type','service_payments','id',md5('1322-race/ind@')::uuid,'amount',60)), null, md5('1322-race/hk@')::uuid);"
for p in "${pids[@]}"; do wait "$p"; done
[ "$(cat "$out"/* | grep -ciE 'deadlock' || true)" = 0 ] && ok "взаимных блокировок нет" || bad "взаимная блокировка"
unknown=$(cat "$out"/* | grep ERROR | grep -vE 'payment (changed|cancelled|cash handover|disputed|refunded)|not your payment' || true)
[ -z "$unknown" ] && ok "отказы только ожидаемые" || { echo "$unknown" | sort | uniq -c | head -5; bad "неожиданные ошибки"; }
n=$(q -c "select count(*) from (select r.method a, x.method b from service_payments r join service_payments x on x.id = r.cancels union all select r.method, x.method from camp_payments r join camp_payments x on r.legacy_ref = 'cancel:' || x.id::text where x.camp_id = $(i camp)
  union all select r.method, x.method from match_payments r join match_payments x on x.id = r.cancels where x.match_id = $(i m)
  union all select r.method, x.method from tournament_payments r join tournament_payments x on x.id = r.cancels where x.tournament_id = $(i t)) z where a is distinct from b")
[ "$n" = 0 ] && ok "способ отмены всегда равен способу проводки" || bad "разошлись способы: $n"
n=$(q -c "select count(*) from (select entity_id from audit_log where action = 'payment_correct' and actor_id = $(i admin) group by entity_id having count(*) > 1) z")
[ "$n" = 0 ] && ok "две одновременные правки: сработала одна" || bad "двойных правок: $n"
n=$(q -c "select count(*) from owner_private.cash_handover_items i join service_payments s on s.id = i.source_id where s.method <> 'Наличные' and s.player_id in (select id from players where club_id = $(i club))")
[ "$n" = 0 ] && ok "в передаче кассы только наличные" || bad "в передаче перевод: $n"
n=$(q -c "select count(*) from owner_private.cash_handover_items i join camp_payments s on s.id = i.source_id where i.source_type = 'camp_payments' and s.camp_id = $(i camp) and s.method <> 'Наличные'")
[ "$n" = 0 ] && ok "Г13: в передаче только наличные гостей" || bad "в передаче перевод гостя: $n"
done_=$(cat "$out"/c1 "$out"/c2 | grep -c '^C:true' || true); echo "# исправлено $done_ из $((8 * N))"
[ "$done_" -gt 0 ] && ok "правки проходили" || { head -5 "$out/c1"; bad "ни одной правки"; }
exit $fail
