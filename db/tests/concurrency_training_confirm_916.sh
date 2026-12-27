#!/usr/bin/env bash
# #916 (0386): одновременные подтверждения и добавления тренера дают одну строку на тренера. Только локальная база.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
c=91638500-0000-0000-0000-000000000c01; a=91638500-0000-0000-0000-000000000a01
q <<SQL
insert into clubs (id,name) values ('$c','Конкурентный журнал 916');
insert into users (id,telegram_id,display_name,club_id,is_admin) values ('$a',9163850,'Админ теста','$c',true);
SQL
as_admin() { printf "set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}'; set statement_timeout='15s';\n" "$a"; }
# $1 дата, $2 барьер, $3 первый вызов, $4 второй вызов. Первый держит незавершенную транзакцию, второй обязан его дождаться.
race() {
  ( { as_admin; echo "begin; select $3; select pg_advisory_xact_lock($2); select pg_sleep(1.5); commit;"; } | q >"$t/first" 2>&1 ) & local first=$! ready=false
  for _ in {1..75}; do
    [[ $(q -c "select exists(select 1 from pg_locks where locktype='advisory' and objid=$2 and granted)") == t ]] && { ready=true; break; }
    sleep .04
  done
  [[ $ready == true ]] || { wait "$first" || true; cat "$t/first"; echo 'not ok - барьер журнала 916' >&2; exit 1; }
  { as_admin; echo "\\set VERBOSITY verbose"; echo "select $4;"; } | q >"$t/second" 2>&1 || true
  wait "$first" || { cat "$t/first"; exit 1; }
}
rows() { q -c "select string_agg(coach, ',' order by coach) from training_log where club_id='$c' and held_on='$1' and held"; }
confirm() { echo "tl_confirm('$1','U9','Групповая','17:00','18:00',null,array[$2])"; }
add() { echo "tl_add('$1','$2','U9','Групповая','17:00','18:00',null)"; }

race 2026-10-05 91638501 "$(confirm 2026-10-05 "'Анна'")" "$(confirm 2026-10-05 "'Анна'")"
[[ $(rows 2026-10-05) == 'Анна' && $(tail -1 "$t/second") == 0 ]] || { cat "$t/second"; echo "not ok - два подтверждения одного тренера: $(rows 2026-10-05)" >&2; exit 1; }
echo 'ok - два одновременных подтверждения одного тренера: одна строка, второй вызов вернул 0'
race 2026-10-06 91638502 "$(confirm 2026-10-06 "'Анна'")" "$(confirm 2026-10-06 "'Борис'")"
[[ $(rows 2026-10-06) == 'Анна,Борис' ]] || { cat "$t/second"; echo "not ok - подтверждения разных тренеров: $(rows 2026-10-06)" >&2; exit 1; }
echo 'ok - одновременные подтверждения разных тренеров: оба записаны'
race 2026-10-07 91638503 "$(add 2026-10-07 'Анна')" "$(add 2026-10-07 'Анна')"
[[ $(rows 2026-10-07) == 'Анна' ]] && grep -q '23505: coach already in' "$t/second" || { cat "$t/second"; echo "not ok - двойное добавление: $(rows 2026-10-07)" >&2; exit 1; }
echo 'ok - двойное нажатие «Добавить тренера»: одна строка, второй вызов отклонен'

# #915 (0473): перенос держит очередь и нового времени, одновременное подтверждение на нем не записывает тренера второй раз.
q -c "insert into training_log (club_id,external_id,held_on,coach,group_label,kind,starts_at,ends_at,held) values ('$c','race-915','2026-10-08','Анна','U9','Групповая','15:00','16:00',true)"
race 2026-10-08 91638504 "tl_edit_session('2026-10-08','U9','15:00','17:00','18:00',null)" "$(confirm 2026-10-08 "'Анна'")"
[[ $(rows 2026-10-08) == 'Анна' && $(tail -1 "$t/second") == 0 ]] || { cat "$t/second"; echo "not ok - перенос и подтверждение: $(rows 2026-10-08)" >&2; exit 1; }
echo 'ok - перенос на 17:00 и одновременное подтверждение 17:00: тренер записан один раз'
