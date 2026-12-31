#!/usr/bin/env bash
# 0484 (#1228, К4 и К5): закрытие ключа против возврата с тем же ключом. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_c484"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
clean() { rm -f "${T:?}"/*; }
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; tail -n +1 "$T"/* 2>/dev/null || true; fail=1; }
id() { printf '04840000-0000-0000-0000-0000000000%s' "$1"; }
CL=$(id 01); AD=$(id 02); AD2=$(id 03); K=$(id 11); EV=$(id 21)
as="set role authenticated; set request.jwt.claims = '{\"sub\":\"$AD\",\"role\":\"authenticated\"}';"
as2=${as/$AD/$AD2}
q <<SQL
insert into clubs (id, name) values ('$CL', 'Гонки ключей');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 99048450, 'Админ', true, '$CL'), ('$AD2', 99048451, 'Админ 2', true, '$CL');
insert into players (id, club_id, full_name, status) values ('$K', '$CL', 'Игрок', 'active');
insert into club_events (id, club_id, name, starts_on, base_price, status) values ('$EV', '$CL', 'Поход', current_date, 1000, 'active');
insert into club_event_participants (event_id, player_id) values ('$EV', '$K');
SQL
pay() { q -c "$as select club_event_pay('$EV', '$K', 500, '$1', null, gen_random_uuid()) ->> 'payment_id'"; }
P=$(pay Перевод); C=$(pay Наличные)
refund() { # ключ, платеж, способ, сумма
  printf "select club_event_record_refund('%s', '%s', '%s', %s, '%s', public.tbilisi_day((select public.club_tz()), now()), 'Болезнь', '%s', true);" "$EV" "$K" "${2:-$P}" "${4:-10}" "${3:-Перевод}" "$1"; }
fin() { printf "select club_event_refund_finalize('%s', '%s', '%s') ->> 'state';" "$EV" "$K" "$1"; }
rows() { q -c "select count(*) from service_payments where op = 'refund' and request_id = '$1'"; }
# Ждет, пока первая транзакция возьмет ключ и уснет
held() { local i; for i in $(seq 100); do [ "$(q -c "select count(*) from pg_stat_activity where datname = '$DB' and wait_event = 'PgSleep'")" -ge 1 ] && return 0; sleep 0.05; done; echo "not ok - первая транзакция не дошла до паузы"; fail=1; }

for m in Перевод Наличные; do
  src=$P; [ "$m" = Наличные ] && src=$C
  k=$(q -c "select gen_random_uuid()")
  q -c "begin; $as $(refund "$k" "$src" "$m") select pg_sleep(1); commit" >"$T/a" 2>&1 & held
  q -c "$as $(fin "$k")" >"$T/b" 2>&1 || true; wait
  grep -qx recorded "$T/b" && [ "$(rows "$k")" = 1 ] && ok "К4: $m, закрытие дождалось возврата и ответило recorded" || bad "К4: $m, возврат записан"
  clean
  k=$(q -c "select gen_random_uuid()")
  q -c "begin; $as $(refund "$k" "$src" "$m") select pg_sleep(1); rollback" >"$T/a" 2>&1 & held
  q -c "$as $(fin "$k")" >"$T/b" 2>&1 || true; wait
  q -c "$as $(refund "$k" "$src" "$m")" >"$T/c" 2>&1 || true
  grep -qx cancelled "$T/b" && grep -q 'refund request cancelled' "$T/c" && [ "$(rows "$k")" = 0 ] && ok "К4: $m, возврат сорвался, ключ закрыт" || bad "К4: $m, возврат сорвался"
  clean
  k=$(q -c "select gen_random_uuid()")
  q -c "begin; $as2 $(fin "$k") select pg_sleep(1); commit" >"$T/a" 2>&1 & held
  q -c "$as $(refund "$k" "$src" "$m")" >"$T/b" 2>&1 || true; wait
  grep -q 'refund request cancelled' "$T/b" && [ "$(rows "$k")" = 0 ] && ok "К5: $m, запоздавший возврат ждал закрытие коллегой и получил отказ" || bad "К5: $m"
  clean
done

# Вставка мимо функции подчиняется той же очереди
k=$(q -c "select gen_random_uuid()")
q -c "begin; $as $(fin "$k") select pg_sleep(1); commit" >"$T/a" 2>&1 & held
q -c "set request.jwt.claims = '{\"sub\":\"$AD\"}'; insert into service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method, note, request_id) values ('event', '$EV', '$K', 'refund', -1, '$P', public.tbilisi_day((select public.club_tz()), now()), 'Перевод', 'Болезнь', '$k')" >"$T/b" 2>&1 || true; wait
grep -q 'refund request cancelled' "$T/b" && [ "$(rows "$k")" = 0 ] && ok "К9: прямая вставка ждет закрытие и получает отказ" || bad "К9: прямая вставка"
clean

# 20 ключей, на каждый возврат, его повтор и два закрытия одновременно, у каждого случайная задержка до 40 мс
mapfile -t KS < <(q -c "select gen_random_uuid() from generate_series(1, 20)")
for k in "${KS[@]}"; do
  q -c "$as select pg_sleep(random() * 0.04)" -c "$as $(refund "$k" "$P" Перевод 1)" >"$T/r-$k" 2>&1 & q -c "$as select pg_sleep(random() * 0.04)" -c "$as $(fin "$k")" >"$T/f1-$k" 2>&1 &
  q -c "$as2 select pg_sleep(random() * 0.04)" -c "$as2 $(fin "$k")" >"$T/f2-$k" 2>&1 & q -c "$as select pg_sleep(random() * 0.04)" -c "$as $(refund "$k" "$P" Перевод 1)" >"$T/s-$k" 2>&1 & wait
done || true
wrong=0; rec=0
for k in "${KS[@]}"; do
  n=$(rows "$k"); [ "$n" = 1 ] && want=recorded || want=cancelled; [ "$n" = 1 ] && rec=$((rec + 1))
  { [ "$n" -le 1 ] && grep -qx "$want" "$T/f1-$k" && grep -qx "$want" "$T/f2-$k" && [ "$(q -c "$as $(fin "$k")")" = "$want" ]; } || { wrong=$((wrong + 1)); echo "ключ $k: строк $n"; }
done
{ [ "$wrong" = 0 ] && ! grep -l deadlock "$T"/* >/dev/null; } && ok "К5: 20 ключей в случайном порядке, ответ всегда совпал с базой (записано $rec, закрыто $((20 - rec)))" || bad "К5: случайный порядок, расхождений $wrong"
clean
q -c "begin isolation level repeatable read; $as $(fin "$(id 99)") commit" >"$T/i" 2>&1 || true
grep -q 'refund requires read committed' "$T/i" && ok "застывший снимок отклоняется" || bad "застывший снимок"
exit $fail
