#!/usr/bin/env bash
# Прогон миграций и pgTAP-тестов доступа на чистой локальной БД PostgreSQL (без Supabase).
# Нужны: PostgreSQL 16 с расширением pgTAP. Запуск: PGUSER=postgres scripts/run-db-tests.sh
# Переменные: DB_NAME (по умолчанию kickstart_test), PSQL (по умолчанию "psql").
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
# shellcheck source=lib/local-db-guard.sh
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2

$PSQL -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
run() { $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1"; }

fail=0
# #914: preflight.sql выполняется на базе любой ранней стадии (после setup_local и после каждой миграции), а не только на полной.
# Ссылка на таблицу или колонку, которой ещё нет, ломает весь preflight (уроки 2026-11-16, #914): такие проверки только через to_regclass и query_to_xml.
pf_steps=0; pf_bad=0
preflight_step() {
  local err
  if ! err=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/preflight.sql 2>&1 >/dev/null); then
    echo "$err" | head -3; echo "not ok - preflight.sql падает на базе после $1"; fail=1; pf_bad=$((pf_bad + 1))
  fi
  pf_steps=$((pf_steps + 1))
}
run db/tests/setup_local.sql
preflight_step setup_local.sql
for f in db/migrations/*.sql; do
  echo "== $f"; run "$f"
  preflight_step "${f##*/}"
done
[ "$pf_bad" = 0 ] && echo "ok - preflight.sql выполнен на $pf_steps стадиях базы (пустая и после каждой миграции)"

# preflight.sql должен выполняться, не падать на отсутствующих объектах и на полной базе
# показывать только APPLIED или SUPERSEDED. NOT_APPLIED/UNKNOWN — красный тест.
echo "== db/ops/preflight.sql"
if ! pf=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/preflight.sql 2>&1); then
  echo "$pf"; echo "not ok - preflight.sql не выполняется"; fail=1
else
  bad=$(printf '%s\n' "$pf" | awk -F'|' '$1 ~ /^[0-9]{4}_/ && $3 != "APPLIED" && $3 != "SUPERSEDED" && $1 != "0224_points_rules_match_rating" {print}')
  if [ -n "$bad" ]; then echo "$bad"; echo "not ok - preflight.sql: NOT_APPLIED/UNKNOWN на полной базе"; fail=1; fi
  for m in 0485_app_club_color 0047_ind_no_autobook 0052_ind_change_type 0081_match_stats_drop_old_overload 0091_event_list_players_count 0392_child_month; do
    st=$(printf '%s\n' "$pf" | awk -F'|' -v m="$m" '$1 == m {print $3}')
    [ "$st" = "SUPERSEDED" ] || { echo "$pf" | grep "^$m|"; echo "not ok - $m: ожидался SUPERSEDED, получено '$st'"; fail=1; }
  done
  # Четвёртая колонка (note) у 0176: на полной базе должно быть ровно «applied» (0173 и 0175 учтены).
  echo "$pf" | grep -qxF '0176_consent_claim_check|t|APPLIED|applied' || { echo "$pf" | grep '^0176'; echo "not ok - preflight.sql: 0176 не в состоянии APPLIED/applied"; fail=1; }
fi
[ "$fail" = 0 ] && echo "ok - preflight.sql выполняется, статусы APPLIED/SUPERSEDED ($(printf '%s\n' "$pf" | grep -cE '\|APPLIED\|'))"
echo "== db/tests/preflight_0180.sh"
PSQL="$PSQL" db/tests/preflight_0180.sh || fail=1
# 0317, 0318 и 0356 откатываются только на точных прежних телах функций, а 0429 меняет в них пояс: порядок отката от новых к старым.
db429="${DB}_no429"
$PSQL -q -d postgres -c "drop database if exists $db429" -c "create database $db429 template $DB"
# 0452 (сообщения тренерам) опирается на 0422 и 0429: на этой базе она снимается первой.
# 0475 и 0474 (#1020, #1019) меняют календари из 0422 и 0298, снимаются до проверок точных тел.
$PSQL -q -v ON_ERROR_STOP=1 -d "$db429" -f db/ops/rollback-0475-child-calendar-moved-session.sql -f db/ops/rollback-0474-calendar-same-day-sessions.sql >/dev/null 2>&1 || { echo "not ok - rollback 0475 и 0474 перед rollback 0429"; fail=1; }
$PSQL -q -v ON_ERROR_STOP=1 -d "$db429" -f db/ops/rollback-0452-coach-notify.sql >/dev/null 2>&1 || { echo "not ok - rollback 0452 перед rollback 0429"; fail=1; }
# 0429 меняет пояс и в функциях дневника сборов: копия (backup-diary-state), пауза и возобновление узнают их и с 0429, и без нее.
diary429() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$db429" -f db/ops/backup-diary-state.sql 2>&1 | sed -n 1p; }
d429="$(diary429)"
if [[ "$d429" == PRESENT* ]] && $PSQL -q -v ON_ERROR_STOP=1 -d "$db429" -f db/ops/rollback-0324-camp-diary.sql >/dev/null \
   && [[ "$(diary429)" == DISABLED* ]] && $PSQL -q -v ON_ERROR_STOP=1 -d "$db429" -f db/ops/resume-0324-camp-diary.sql >/dev/null \
   && [ "$(diary429)" = "$d429" ]; then echo "ok - дневник с 0429: копия PRESENT, пауза и возобновление проходят"
else echo "not ok - дневник с 0429: состояние копии, пауза или возобновление ($d429)"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$db429" -f db/ops/rollback-0429-club-time-zone.sql || { echo "not ok - rollback 0429 перед проверками 0317, 0318 и 0356"; fail=1; }
[ "$(diary429)" = "$d429" ] && echo "ok - дневник без 0429: состояние копии то же" || { echo "not ok - дневник без 0429: состояние копии изменилось"; fail=1; }
echo "== db/tests/migration_0317_coach_workspace.sh"
DB_NAME="$db429" PSQL="$PSQL" db/tests/migration_0317_coach_workspace.sh || fail=1
echo "== db/tests/migration_0318_coach_today.sh"
DB_NAME="$db429" PSQL="$PSQL" db/tests/migration_0318_coach_today.sh || fail=1
echo "== db/tests/migration_0410_payment_method_cash_guard.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0410_payment_method_cash_guard.sh || fail=1
echo "== db/tests/migration_0347_club_event_cancelled_debt.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0347_club_event_cancelled_debt.sh || fail=1
echo "== db/tests/migration_0356_coach_today_club_match.sh"
DB_NAME="$db429" PSQL="$PSQL" db/tests/migration_0356_coach_today_club_match.sh || fail=1
echo "== db/tests/migration_0422_session_moved_unscheduled.sh"
DB_NAME="$db429" PSQL="$PSQL" db/tests/migration_0422_session_moved_unscheduled.sh || fail=1
$PSQL -q -d postgres -c "drop database if exists $db429"
# preflight.sql на базе БЕЗ новых миграций не должен падать: строка неприменённой миграции даёт NOT_APPLIED (урок 2026-11-16: ::regclass падал на отсутствующей таблице).
# Случай 1: нет миграций мероприятий (0202, 0204); случай 2: нет только 0204 (0202 применена).
# 0422 (#1020) проверяет тела функций 0379 и 0380, поэтому пропускается вместе с пакетом.
# Пакет второго клуба (#1236: 0359-0363, 0367, 0368, 0376-0384, 0387) пересоздаёт функции многих старых миграций.
# Откат идёт от новых миграций к старым, поэтому откат старой миграции проверяется на базе без этого пакета;
# откаты самого пакета проверяются ниже своими блоками.
club_stack() { [[ "$1" =~ /(0359|036[01237]|0368|037[6-9]|038[0-4]|0387|0422|0388|0421|0423|0429|0425|0430|0431|0432|0426|0439|0440|0446|0447|0450|0451|0452|0454|0455|0457|0461|0462|0463|0470|0479|0483|0484|0485|0486|0487|0488|0489|0491|0492)_ ]]; }
preflight_partial() {  # $1 метка, $2 шаблон пропускаемых файлов (egrep), остальные аргументы: ожидаемые NOT_APPLIED строки
  local label=$1 skip=$2; shift 2
  local pdb="${DB}_pre"
  $PSQL -q -d postgres -c "drop database if exists $pdb" -c "create database $pdb"
  $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -f db/tests/setup_local.sql
  local ran=" "
  for f in db/migrations/*.sql; do
    # 0351 validates its exact full predecessor; deliberately incomplete fixtures stop before it.
    # 0406 требует тела parent_dues из 0351, поэтому пропускается вместе с ней.
    # 0453 использует канонические 0340/0349/0406: неполная база не является основанием для нулевого долга.
    [ "$f" = db/migrations/0453_parent_debt_status.sql ] && continue
    [ "$f" = db/migrations/0406_guest_visit_waived_debt.sql ] && continue
    # 0474 дополняет parent_calendar из 0422 и без нее отказывается, 0475 идет поверх 0474.
    if [[ "$f" =~ /(0474|0475)_ ]] && [[ "$skip" =~ 0422_session_moved_unscheduled ]]; then continue; fi
    # 0436 вызывает функции 0422 и без нее отказывается.
    if [ "$f" = db/migrations/0436_session_move_expected.sql ] && [[ "$skip" =~ 0422_session_moved_unscheduled ]]; then continue; fi
    [ "$f" = db/migrations/0351_service_waive.sql ] && continue
    # 0437 дополняет список ключей из 0402.
    if [ "$f" = db/migrations/0437_subscription_thanks.sql ] && [[ "$skip" =~ (0240_owner_foundation|0402_notify_switches_in_app) ]]; then continue; fi
    # 0464 дополняет тот же список ключей.
    if [ "$f" = db/migrations/0464_weekend_places_reminder.sql ] && [[ "$skip" =~ (0240_owner_foundation|0402_notify_switches_in_app) ]]; then continue; fi
    # 0324 requires the exact complete diary prerequisites and canonical lease; unrelated partial fixtures omit it.
    [ "$f" = db/migrations/0324_camp_diary.sql ] && continue
    # 0438 дополняет таблицы и функции мероприятий (0202, 0204).
    if [ "$f" = db/migrations/0438_parent_event_signup.sql ] && [[ "$skip" =~ (0202_club_events|0204_club_event_participants) ]]; then continue; fi
    # 0420 and 0428 replace only the 0324 writer and refuse without it.
    [ "$f" = db/migrations/0420_camp_diary_parallel.sql ] && continue
    # 0347 правит функции из 0204, 0210 и 0211 и без них отказывает.
    if [ "$f" = db/migrations/0347_club_event_cancelled_debt.sql ] &&
       [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0210_club_event_payments|0211_club_event_delete_draft) ]]; then continue; fi
    [ "$f" = db/migrations/0428_camp_diary_score_all.sql ] && continue
    # 0455 требует 0286, 0288, 0291 и 0423 и без них отказывает.
    if [ "$f" = db/migrations/0455_debt_notices.sql ] &&
       [[ "$skip" =~ (0286_club_dues|0288_debt_reminders|0291_debt_reminder_no_access|0423_club_currency) ]]; then continue; fi
    # 0461–0463 читают готовые функции клуба, записи и состава и без них отказывают.
    if [[ "$f" =~ /(0461|0462|0463)_ ]] &&
       [[ "$skip" =~ (0202_club_events|0240_owner_foundation|0247_definer_batch1|0248_player_added_date|0251_player_joined_on|0255_guest_joined_date|0289_ind_session_capacity|0336_attention_notify_failed|0423_club_currency|0429_club_time_zone) ]]; then continue; fi
    # 0479 правит функции мероприятий, долгов и способа оплаты и вызывает кассу 0284, 0325 и 0326; без них отказывает.
    # 0484 дополняет функции 0479 и без нее отказывает.
    if [ "$f" = db/migrations/0484_club_event_refund_key.sql ] && [[ "$skip" =~ 0479_club_event_refunds ]]; then continue; fi
    # 0489 правит income_dims из 0473 (со всей цепочкой) и «По группам» 0444 и без них отказывает.
    if [ "$f" = db/migrations/0489_payment_income_branch.sql ] && [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0240_owner_foundation|0242_owner_income|0243_owner_income_breakdown|0276_owner_income_import_not_money|0444_owner_subscription_groups|0456_income_sub_month_group|0460_camp_branch_snapshot|0465_match_fee_branch_snapshot|0466_event_branch_snapshot|0467_order_branch_snapshot|0468_training_branch_snapshot|0469_tournament_fee_branch_snapshot|0473_visit_branch_snapshot) ]]; then continue; fi
    # 0491 сверяет целиком тела, настройки и права 10 функций кассы и поступлений: применяется, только если прошли все миграции, которые их меняют.
    if [ "$f" = db/migrations/0491_camp_guest_cash.sql ]; then
      local need; for need in 0001 0078 0084 0085 0110 0178 0188 0200 0210 0242 0243 0247 0276 0284 0313 0325 0326 0379 0430 0442 0456 0460 0465 0466 0467 0468 0469 0473 0479 0489; do [[ "$ran" == *" $need "* ]] || continue 2; done
    fi
    # 0488 закрывает функции 0485 и без них отказывает.
    if [ "$f" = db/migrations/0488_app_club_color_off.sql ] && [[ "$skip" =~ 0485_app_club_color ]]; then continue; fi
    # 0487 правит сообщение о серии матчей 0274 и список ключей настроек 0321 и без них отказывает.
    if [ "$f" = db/migrations/0487_match_answer_hours.sql ] && [[ "$skip" =~ (0274_|0321_club_settings_audit) ]]; then continue; fi
    # 0486 хранит месяц начала долгов в паспорте клуба 0359 и без него отказывает.
    if [ "$f" = db/migrations/0486_club_debt_start.sql ] && [[ "$skip" =~ 0359_club_profile ]]; then continue; fi
    if [[ "$f" =~ /(0479_club_event_refunds|0484_club_event_refund_key).sql$ ]] &&
       [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0210_club_event_payments|0211_club_event_delete_draft|0240_owner_foundation|0284_cash_handover|0286_club_dues|0292_parent_all_dues|0325_cash_refund_issue|0326_cash_settlement|0442_payment_method_all) ]]; then continue; fi
    # 0471 читает users.telegram_username из 0218 и без нее отказывает.
    if [ "$f" = db/migrations/0471_manual_parent_telegram.sql ] && [[ "$skip" =~ 0218_parent_tg_username ]]; then continue; fi
    # 0456, 0460, 0465, 0466, 0467, 0468, 0469 и 0473 пересоздают income_dims из 0243 поверх income_rows из 0242 и 0276 и без них не применяются.
    if { [ "$f" = db/migrations/0456_income_sub_month_group.sql ] || [ "$f" = db/migrations/0460_camp_branch_snapshot.sql ] || [ "$f" = db/migrations/0465_match_fee_branch_snapshot.sql ] || [ "$f" = db/migrations/0466_event_branch_snapshot.sql ] || [ "$f" = db/migrations/0467_order_branch_snapshot.sql ] || [ "$f" = db/migrations/0468_training_branch_snapshot.sql ] || [ "$f" = db/migrations/0469_tournament_fee_branch_snapshot.sql ] || [ "$f" = db/migrations/0473_visit_branch_snapshot.sql ]; } &&
       [[ "$skip" =~ (0240_owner_foundation|0242_owner_income|0243_owner_income_breakdown|0276_owner_income_import_not_money) ]]; then continue; fi
    # 0460 берет тело income_dims из 0456 (группа оплаченного месяца): без 0456 ее не применяем, иначе 0456 выглядит APPLIED.
    if [ "$f" = db/migrations/0460_camp_branch_snapshot.sql ] && [[ "$skip" =~ 0456_income_sub_month_group ]]; then continue; fi
    # 0465 берет тело income_dims из 0460 (снимок сбора) и без ее колонок не применяется.
    if [ "$f" = db/migrations/0465_match_fee_branch_snapshot.sql ] && [[ "$skip" =~ (0456_income_sub_month_group|0460_camp_branch_snapshot) ]]; then continue; fi
    if [ "$f" = db/migrations/0465_match_fee_branch_snapshot.sql ] && [[ "$skip" =~ 0460_camp_branch_snapshot ]]; then continue; fi
    # 0466 берет тело income_dims из 0465 (снимки сбора и взноса за матч) и без их колонок не применяется.
    if [ "$f" = db/migrations/0466_event_branch_snapshot.sql ] && [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0456_income_sub_month_group|0460_camp_branch_snapshot|0465_match_fee_branch_snapshot) ]]; then continue; fi
    if [ "$f" = db/migrations/0466_event_branch_snapshot.sql ] && [[ "$skip" =~ (0460_camp_branch_snapshot|0465_match_fee_branch_snapshot) ]]; then continue; fi
    # 0467 берет тело income_dims из 0466 (снимки сбора, взноса за матч и мероприятия) и без их колонок не применяется.
    if [ "$f" = db/migrations/0467_order_branch_snapshot.sql ] && [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0456_income_sub_month_group|0460_camp_branch_snapshot|0465_match_fee_branch_snapshot|0466_event_branch_snapshot) ]]; then continue; fi
    if [ "$f" = db/migrations/0467_order_branch_snapshot.sql ] && [[ "$skip" =~ (0460_camp_branch_snapshot|0465_match_fee_branch_snapshot|0466_event_branch_snapshot) ]]; then continue; fi
    # 0468 берет тело income_dims из 0467 (снимки сбора, матча, мероприятия и заказа) и без их колонок не применяется.
    if [ "$f" = db/migrations/0468_training_branch_snapshot.sql ] && [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0456_income_sub_month_group|0460_camp_branch_snapshot|0465_match_fee_branch_snapshot|0466_event_branch_snapshot|0467_order_branch_snapshot) ]]; then continue; fi
    # 0469 берет тело income_dims из 0468 (все предыдущие снимки) и без их колонок не применяется.
    if [ "$f" = db/migrations/0469_tournament_fee_branch_snapshot.sql ] && [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0456_income_sub_month_group|0460_camp_branch_snapshot|0465_match_fee_branch_snapshot|0466_event_branch_snapshot|0467_order_branch_snapshot|0468_training_branch_snapshot) ]]; then continue; fi
    # 0473 берет тело income_dims из 0469 (все предыдущие снимки) и без их колонок не применяется.
    if [ "$f" = db/migrations/0473_visit_branch_snapshot.sql ] && [[ "$skip" =~ (0202_club_events|0204_club_event_participants|0456_income_sub_month_group|0460_camp_branch_snapshot|0465_match_fee_branch_snapshot|0466_event_branch_snapshot|0467_order_branch_snapshot|0468_training_branch_snapshot|0469_tournament_fee_branch_snapshot) ]]; then continue; fi
    # 0470 правит event_create из 0377 (клуб из 0376) и без них пропускается: иначе строка 0470 APPLIED на базе без пакета клуба.
    if [ "$f" = db/migrations/0470_event_create_copy_roster.sql ] && [[ "$skip" =~ (0270_event_cancel_delete|0363_club_isolation_base|0376_club_isolation_equipment|0377_club_isolation_events) ]]; then continue; fi
    # 0435 дополняет функции 0280 и 0396 и требует sessions.moved_from из 0422.
    if [ "$f" = db/migrations/0435_schedule_holiday_manual_resume.sql ] &&
       [[ "$skip" =~ (0280_schedule_day_change|0396_schedule_holiday|0422_session_moved_unscheduled) ]]; then continue; fi
    # 0410 intentionally refuses an incomplete cash/ACL predecessor.
    if [ "$f" = db/migrations/0410_payment_method_cash_guard.sql ] &&
       [[ "$skip" =~ (0202_club_events|0216_payment_set_method|0240_owner_foundation|0247_definer_batch1|0284_cash_handover|0313_payment_intake_snapshot|0325_cash_refund_issue|0326_cash_settlement) ]]; then continue; fi
    # 0430 правит действующие функции кассы и требует оплаты мероприятий 0210 и пояс клуба 0429: без них она отказывается применяться.
    [ "$f" = db/migrations/0430_remote_coach.sql ] && [[ "$skip" =~ (0210_club_event_payments|0429_club_time_zone) ]] && continue
    if echo "$f" | grep -Eq "$skip"; then continue; fi
    $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -f "$f" >/dev/null 2>&1 || { echo "not ok - preflight ($label): миграция $f не применилась"; fail=1; }
    f="${f##*/}"; ran="$ran${f%%_*} "
  done
  local out
  if ! out=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -f db/ops/preflight.sql 2>&1); then
    echo "$out"; echo "not ok - preflight.sql падает на базе без новых миграций ($label)"; fail=1
  else
    local m st bad=0
    for m in "$@"; do
      st=$(printf '%s\n' "$out" | awk -F'|' -v m="$m" '$1 == m {print $3}')
      [ "$st" = "NOT_APPLIED" ] || { echo "not ok - preflight ($label): $m ожидался NOT_APPLIED, получено '$st'"; bad=1; fail=1; }
    done
    [ "$bad" = 0 ] && echo "ok - preflight.sql на базе без новых миграций ($label) выполняется, неприменённые строки NOT_APPLIED"
  fi
  if [ "$label" = "без 0202, 0204, 0210 и 0211" ]; then
    local reject317 unchanged317
    if reject317=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -f db/migrations/0317_coach_workspace.sql 2>&1); then
      echo "not ok - 0317 без клубной идентификации ошибочно применилась"; fail=1
    elif [[ "$reject317" != *'0317 requires the existing club identity functions'* ]]; then
      echo "$reject317"; echo "not ok - 0317 без 0202: неожиданная причина отказа"; fail=1
    elif unchanged317=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -f db/ops/preflight.sql 2>&1) && [ "$out" = "$unchanged317" ]; then
      echo "ok - 0317 без 0202: ожидаемый отказ без изменений"
    else
      echo "not ok - 0317 без 0202: preflight изменился после отказа"; fail=1
    fi
  fi
  if [ "$label" = "без 0270" ]; then
    local reject unchanged
    if reject=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -f db/migrations/0340_player_lifecycle.sql 2>&1); then
      echo "not ok - 0340 без 0334 ошибочно применилась"; fail=1
    elif [[ "$reject" != *'0340 requires the canonical hardened my_children'* ]]; then
      echo "$reject"; echo "not ok - 0340 без 0334: неожиданная причина отказа"; fail=1
    elif unchanged=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -f db/ops/preflight.sql 2>&1) && [ "$out" = "$unchanged" ]; then
      echo "ok - 0340 без 0334: ожидаемый отказ без изменений"
    else
      echo "not ok - 0340 без 0334: preflight изменился после отказа"; fail=1
    fi
  fi
  if [ "$label" = "без 0209" ]; then
    local reject364 unchanged364 absent364
    if reject364=$($PSQL -q -At -v VERBOSITY=verbose -v ON_ERROR_STOP=1 -d "$pdb" -f db/migrations/0364_player_transfer_group.sql 2>&1); then
      echo "not ok - 0364 без таблицы профилей ошибочно применилась"; fail=1
    elif [[ "$reject364" != *'55000: 0364 requires immediate payment, subscription and profile player constraints'* ]]; then
      echo "$reject364"; echo "not ok - 0364 без 0209: неожиданная причина отказа"; fail=1
    elif unchanged364=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -f db/ops/preflight.sql 2>&1) && [ "$out" = "$unchanged364" ] \
      && absent364=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -c "select not exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname in ('player_transfer_group', 'player_save_group_checked'))") \
      && [ "$absent364" = t ]; then
      echo "ok - 0364 без 0209: ожидаемый отказ, preflight не изменился, обе функции отсутствуют"
    else
      echo "not ok - 0364 без 0209: после отказа изменилась схема или preflight"; fail=1
    fi
  fi
  $PSQL -q -d postgres -c "drop database if exists $pdb"
}
# 0435, 0436, 0474 и 0475 требуют 0422: пропускаются вместе с пакетом второго клуба.
eval "$(declare -f club_stack | sed 's/0422/0422|0435|0436|0474|0475/')"
# 0210 (платежи мероприятий) зависит от 0204 и 0202, 0211 (скрытие черновика) от 0210: при пропуске зависимости пропускается и зависимая миграция.
# 0317 использует клубную идентификацию из 0202 и проверяет ее наличие до создания RPC.
preflight_partial "без 0202, 0204, 0210 и 0211" '0202_club_events|0204_club_event_participants|0210_club_event_payments|0211_club_event_delete_draft|0317_coach_workspace|0356_coach_today_club_match|0318_coach_today|0393_coach_history|0432_coach_today_club' 0202_club_events 0204_club_event_participants 0210_club_event_payments 0211_club_event_delete_draft 0317_coach_workspace 0318_coach_today 0356_coach_today_club_match 0432_coach_today_club 0347_club_event_cancelled_debt
preflight_partial "без 0204, 0210 и 0211" '0204_club_event_participants|0210_club_event_payments|0211_club_event_delete_draft' 0204_club_event_participants 0210_club_event_payments 0211_club_event_delete_draft 0347_club_event_cancelled_debt
preflight_partial "без 0210 и 0211" '0210_club_event_payments|0211_club_event_delete_draft' 0210_club_event_payments 0211_club_event_delete_draft 0347_club_event_cancelled_debt
preflight_partial "без 0211" '0211_club_event_delete_draft' 0211_club_event_delete_draft 0347_club_event_cancelled_debt
# 0212 (set_my_role подтверждает сохранение) заменяет функцию из 0022: на базе без неё preflight не падает, строка NOT_APPLIED.
preflight_partial "без 0422" '0422_session_moved_unscheduled|0432_coach_today_club|0452_coach_notify' 0422_session_moved_unscheduled 0432_coach_today_club
preflight_partial "без 0212" '0212_set_my_role_confirm' 0212_set_my_role_confirm
# 0207 (шаг 2c) проверяет отметку freeze_2c в таблице equipment_bundle_steps: на базе без 0205 таблицы нет, preflight не должен падать.
# 0208 требует 0205 и 0207 (отметка freeze_2c), поэтому в «без 0207» и «без 0205 и 0207» её тоже пропускаем.
preflight_partial "без 0207 и 0208" '0207_eq_freeze_2c|0208_eq_auto_recalc' 0207_eq_freeze_2c 0208_eq_auto_recalc
preflight_partial "без 0205, 0207 и 0208" '0205_eq_bundle_model|0207_eq_freeze_2c|0208_eq_auto_recalc' 0205_eq_bundle_model 0207_eq_freeze_2c 0208_eq_auto_recalc
preflight_partial "без 0208" '0208_eq_auto_recalc' 0208_eq_auto_recalc
# 0209 (профиль игрока, #654) самостоятельна: на базе без неё preflight не должен падать (to_regclass), строка 0209 даёт NOT_APPLIED.
# 0364 требует player_profiles и FK из 0209; отказ в установке дополнительно проверяется в preflight_partial.
preflight_partial "без 0209" '0209_player_profile_attributes|0273_player_card_link|0279_player_jersey_duplicates|0283_player_card_link_theme|0394_public_card_color|0364_player_transfer_group|0401_transfer_next_month_subscription|0389_player_card_link_photo|0449_player_photo_mask' 0209_player_profile_attributes 0273_player_card_link 0279_player_jersey_duplicates 0283_player_card_link_theme 0364_player_transfer_group 0394_public_card_color 0389_player_card_link_photo 0449_player_photo_mask
# 0237 (каталог размеров, #652) самостоятельна: на базе без неё preflight не падает (to_regclass/to_regprocedure), строка 0237 даёт NOT_APPLIED.
preflight_partial "без 0237" '0237_eq_sizes_location' 0237_eq_sizes_location
# 0238 (заказ родителем, #652) зависит от 0237 (размеры и локация): при пропуске 0237 пропускается и 0238; на базе без обеих preflight не падает.
preflight_partial "без 0238" '0238_eq_parent_order' 0238_eq_parent_order
# 0245 (правка и отмена заказа родителем, #652) зависит от 0238 и расширяет ограничение событий: на базе без неё preflight не падает, строка 0245 даёт NOT_APPLIED.
# 0249 требует 0245 (eq_parent_lines_snapshot): при пропуске 0245 пропускается и 0249.
preflight_partial "без 0245 и 0249" '0245_eq_parent_edit_cancel|0249_eq_admin_edit_journal' 0245_eq_parent_edit_cancel 0249_eq_admin_edit_journal
preflight_partial "без 0241, 0245 и 0249" '0241_eq_order_alerts|0245_eq_parent_edit_cancel|0249_eq_admin_edit_journal' 0241_eq_order_alerts 0245_eq_parent_edit_cancel 0249_eq_admin_edit_journal
# 0249 (журнал правок админа, #652) зависит от 0245 (eq_parent_lines_snapshot): на базе без неё preflight не падает, строка 0249 даёт NOT_APPLIED.
preflight_partial "без 0249" '0249_eq_admin_edit_journal' 0249_eq_admin_edit_journal
# 0254 (безопасный вид заказов родителя, #652) самостоятельна: на базе без неё preflight не падает (to_regprocedure), строка 0254 даёт NOT_APPLIED.
preflight_partial "без 0254" '0254_eq_parent_orders' 0254_eq_parent_orders
preflight_partial "без 0237 и 0238" '0237_eq_sizes_location|0238_eq_parent_order' 0237_eq_sizes_location 0238_eq_parent_order
# 0214 (идемпотентность платежей, #724) самостоятельна: на базе без неё preflight не должен падать, строка 0214 даёт NOT_APPLIED.
preflight_partial "без 0214" '0214_payment_idempotency' 0214_payment_idempotency
# 0435 (#1436: ручная отмена поверх каникул и дата возобновления): на базе без нее строка NOT_APPLIED.
preflight_partial "без 0435" '0435_schedule_holiday_manual_resume' 0435_schedule_holiday_manual_resume
# 0215 (my_children, серверный список детей) самостоятельна: на базе без неё preflight не падает (to_regprocedure), строка 0215 даёт NOT_APPLIED.
# 0262 зависит от my_children(), поэтому на базе без 0215 её тоже не применяем и ждём NOT_APPLIED.
preflight_partial "без 0215, 0262 и 0340" '0215_my_children|0262_parent_match_totals|0340_player_lifecycle' 0215_my_children 0262_parent_match_totals 0340_player_lifecycle  # 0340 пересоздает my_children (поверх 0215)
# 0231 (идемпотентность возврата за сбор, #721) самостоятельна: на базе без неё preflight не падает, строка 0231 даёт NOT_APPLIED.
# 0331 (способ оплаты в возврате за сбор, #719) зависит от 0231: при пропуске 0231 пропускается и 0331; строка 0231 при этом NOT_APPLIED.
preflight_partial "без 0231 и 0331" '0231_camp_refund_idempotency|0331_camp_refund_method' 0231_camp_refund_idempotency 0331_camp_refund_method
# без одной 0331 (0231 применена): строка 0331 NOT_APPLIED, строка 0231 остаётся APPLIED (проверяется ниже в test).
preflight_partial "без 0331" '0331_camp_refund_method' 0331_camp_refund_method
# 0436 (#1444: действия из устаревшего окна переноса): на базе без нее строка NOT_APPLIED.
preflight_partial "без 0436" '0436_session_move_expected' 0436_session_move_expected
# 0216 (payment_set_method) самостоятельна: на базе без неё preflight не падает, строка 0216 даёт NOT_APPLIED.
preflight_partial "без 0216" '0216_payment_set_method' 0216_payment_set_method
# 0217 (my_link_requests, my_pending_consents) самостоятельна: на базе без неё preflight не падает, строка 0217 даёт NOT_APPLIED.
preflight_partial "без 0217" '0217_link_screens' 0217_link_screens
# 0342 (блокировка лимита ожидающих запросов, #762) пересоздаёт request_link и retry_link: на базе без неё тела старые, строка 0342 NOT_APPLIED, preflight не падает.
# 0454 содержит то же тело request_link, поэтому пропускается вместе с 0342.
preflight_partial "без 0342" '0342_link_pending_limit_lock|0454_request_link_club' 0454_request_link_club 0342_link_pending_limit_lock
# 0218 (ник родителя: колонка и group_parent_usernames) самостоятельна: на базе без неё preflight не падает, строка 0218 даёт NOT_APPLIED.
preflight_partial "без 0218" '0218_parent_tg_username' 0218_parent_tg_username
# 0219 (player_group_since) самостоятельна: на базе без неё preflight не падает (to_regprocedure), строка 0219 даёт NOT_APPLIED.
preflight_partial "без 0219" '0219_player_group_since' 0219_player_group_since
# 0220 (finish/renew lease) проверяет отсутствие старой сигнатуры finish_notification: на базе без неё строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0220" '0220_notifications_finish_lease' 0220_notifications_finish_lease
# 0221 (session_guest_discount, расширение fee_discount_log) самостоятельна: на базе без неё preflight не падает (to_regprocedure, to_regclass), строка 0221 даёт NOT_APPLIED.
preflight_partial "без 0221" '0221_visit_discount' 0221_visit_discount
# 0222 (is_admin против pg_temp) пересоздаёт функцию, существующую с 0002: на базе без 0222 функция есть со старым телом (search_path=public), строка 0222 даёт NOT_APPLIED, preflight не падает.
preflight_partial "без 0222 и 0247" '0222_is_admin_pg_temp_hardening|0247_definer_batch1' 0222_is_admin_pg_temp_hardening
# 0223 (оценка тренера за матч) самостоятельна: на базе без неё preflight не падает (information_schema, to_regprocedure), строка 0223 даёт NOT_APPLIED.
# Строка 0224 (версия правил от 2026-12-01): на пустой базе без клуба версии нет, статус NOT_APPLIED; её проверяет db/tests/migration_match_rating.sh (нет версии, старая, новая).
preflight_partial "без 0223" '0223_match_rating_points' 0223_match_rating_points
# 0464 (#556, пятничное напоминание о местах): без нее строка NOT_APPLIED; откат убирает функцию и свой ключ, повторное применение проходит.
preflight_partial "без 0464" '0464_weekend_places_reminder' 0464_weekend_places_reminder
st464() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0464_weekend_places_reminder" {print $3}'; }
if [ "$(st464)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0464-weekend-places-reminder.sql >/dev/null 2>&1 \
   && [ "$(st464)" = NOT_APPLIED ] \
   && [ "$($PSQL -qAt -d "$DB" -c "select to_regprocedure('public.booking_weekend_remind(timestamptz)') is null and not public.club_setting_history_key('booking.weekend_reminder') and public.club_setting_history_key('booking.notify') and public.club_setting_history_key('coach.notify_marks')")" = t ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0464_weekend_places_reminder.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0464_weekend_places_reminder.sql >/dev/null 2>&1 \
   && [ "$(st464)" = APPLIED ]; then echo "ok - rollback 0464 убрал напоминание о местах, прочие ключи на месте, повторное применение проходит"
else echo "not ok - rollback 0464 не отработал"; fail=1; fi
# 0437 (#1120, «Спасибо» за оплату абонемента): на базе без нее строка NOT_APPLIED.
preflight_partial "без 0437" '0437_subscription_thanks' 0437_subscription_thanks
# 0225 (remove_match_player с проверкой клуба) пересоздаёт функцию 0192/0223: на базе без 0225 функция есть со старым телом, строка 0225 даёт NOT_APPLIED, preflight не падает.
preflight_partial "без 0225" '0225_remove_match_player_club' 0225_remove_match_player_club
# 0225 меняет семь функций (четыре RPC, save_match_team и два helper-а): частичные состояния (ревью #830, P2) не должны показываться как APPLIED.
preflight_0225_state() {  # $1 метка, $2 sql, который портит состояние после полной миграции
  local label=$1 sql=$2 pdb="${DB}_pre" out st
  $PSQL -q -d postgres -c "drop database if exists $pdb" -c "create database $pdb"
  $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -f db/tests/setup_local.sql
  for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -f "$f" >/dev/null 2>&1 || { echo "not ok - preflight 0225 ($label): миграция $f не применилась"; fail=1; }; done
  $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -c "$sql" >/dev/null
  out=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$pdb" -f db/ops/preflight.sql 2>&1) || { echo "$out"; echo "not ok - preflight 0225 ($label): preflight падает"; fail=1; }
  st=$(printf '%s\n' "$out" | awk -F'|' '$1 == "0225_remove_match_player_club" {print $3}')
  if [ "$st" = "NOT_APPLIED" ]; then echo "ok - preflight 0225 ($label): частичное состояние даёт NOT_APPLIED"; else echo "not ok - preflight 0225 ($label): ожидался NOT_APPLIED, получено '$st'"; fail=1; fi
  $PSQL -q -d postgres -c "drop database if exists $pdb"
}
preflight_0225_state "save_match без pg_temp в search_path" "alter function public.save_match(uuid,uuid,date,text,int,int,jsonb) set search_path = public"
preflight_0225_state "remove_match_player без pg_temp в search_path" "alter function public.remove_match_player(uuid,uuid) set search_path = public"
preflight_0225_state "save_match доступна anon" "grant execute on function public.save_match(uuid,uuid,date,text,int,int,jsonb) to anon"
preflight_0225_state "save_match недоступна authenticated" "revoke execute on function public.save_match(uuid,uuid,date,text,int,int,jsonb) from authenticated"
preflight_0225_state "remove_match_player со старым телом (без проверки клуба)" "do \$f\$ begin execute replace(pg_get_functiondef('public.remove_match_player(uuid,uuid)'::regprocedure), 'club_event_current_club', 'current_user_id'); end \$f\$"
preflight_0225_state "save_match со старым телом (без проверки клуба)" "do \$f\$ begin execute replace(pg_get_functiondef('public.save_match(uuid,uuid,date,text,integer,integer,jsonb)'::regprocedure), 'club_event_current_club', 'current_user_id'); end \$f\$"
preflight_0225_state "set_match_technical со старым телом (без проверки клуба)" "do \$f\$ begin execute replace(pg_get_functiondef('public.set_match_technical(uuid,boolean)'::regprocedure), 'club_event_current_club', 'current_user_id'); end \$f\$"
preflight_0225_state "delete_match со старым телом (без проверки клуба)" "do \$f\$ begin execute replace(pg_get_functiondef('public.delete_match(uuid)'::regprocedure), 'club_event_current_club', 'current_user_id'); end \$f\$"
preflight_0225_state "set_match_technical без pg_temp в search_path" "alter function public.set_match_technical(uuid,boolean) set search_path = public"
preflight_0225_state "delete_match без pg_temp в search_path" "alter function public.delete_match(uuid) set search_path = public"
preflight_0225_state "delete_match доступна anon" "grant execute on function public.delete_match(uuid) to anon"
preflight_0225_state "remove_match_player не SECURITY DEFINER" "alter function public.remove_match_player(uuid,uuid) security invoker"
preflight_0225_state "save_match не SECURITY DEFINER" "alter function public.save_match(uuid,uuid,date,text,integer,integer,jsonb) security invoker"
preflight_0225_state "set_match_technical не SECURITY DEFINER" "alter function public.set_match_technical(uuid,boolean) security invoker"
preflight_0225_state "delete_match не SECURITY DEFINER" "alter function public.delete_match(uuid) security invoker"
preflight_0225_state "set_match_technical недоступна authenticated" "revoke execute on function public.set_match_technical(uuid,boolean) from authenticated"
preflight_0225_state "подстрока club_event_current_club только в комментарии" "do \$f\$ begin execute replace(pg_get_functiondef('public.delete_match(uuid)'::regprocedure), 'uclub := club_event_current_club()', 'uclub := current_user_id(); -- club_event_current_club()'); end \$f\$"
preflight_0225_state "is_any_coach без pg_temp в search_path" "alter function public.is_any_coach() set search_path = public"
preflight_0225_state "club_event_current_club без pg_temp в search_path" "alter function public.club_event_current_club() set search_path = public"
preflight_0225_state "is_any_coach доступна anon" "grant execute on function public.is_any_coach() to anon"
preflight_0225_state "club_event_current_club недоступна authenticated" "revoke execute on function public.club_event_current_club() from authenticated"
preflight_0225_state "is_any_coach со старым телом (таблица без public.)" "do \$f\$ begin execute replace(replace(pg_get_functiondef('public.is_any_coach()'::regprocedure), 'public.coach_groups', 'coach_groups'), 'SET search_path TO ''''', 'SET search_path TO public, pg_temp'); end \$f\$"
preflight_0225_state "is_any_coach без public.current_user_id()" "do \$f\$ begin execute replace(replace(pg_get_functiondef('public.is_any_coach()'::regprocedure), 'public.current_user_id()', 'current_user_id()'), 'SET search_path TO ''''', 'SET search_path TO public, pg_temp'); end \$f\$"
preflight_0225_state "is_any_coach не SECURITY DEFINER" "alter function public.is_any_coach() security invoker"
preflight_0225_state "club_event_current_club теряет public.users" "do \$f\$ begin execute replace(replace(pg_get_functiondef('public.club_event_current_club()'::regprocedure), 'public.users', 'users'), 'SET search_path TO ''''', 'SET search_path TO public, pg_temp'); end \$f\$"
preflight_0225_state "club_event_current_club теряет public.clubs" "do \$f\$ begin execute replace(replace(pg_get_functiondef('public.club_event_current_club()'::regprocedure), 'public.clubs', 'clubs'), 'SET search_path TO ''''', 'SET search_path TO public, pg_temp'); end \$f\$"
preflight_0225_state "club_event_current_club теряет public.current_user_id()" "do \$f\$ begin execute replace(replace(pg_get_functiondef('public.club_event_current_club()'::regprocedure), 'public.current_user_id()', 'current_user_id()'), 'SET search_path TO ''''', 'SET search_path TO public, pg_temp'); end \$f\$"
preflight_0225_state "club_event_current_club не SECURITY DEFINER" "alter function public.club_event_current_club() security invoker"
preflight_0225_state "save_match_team со старым телом (первый клуб по id)" "do \$f\$ begin execute replace(pg_get_functiondef('public.save_match_team(text,date,text,integer,integer,jsonb)'::regprocedure), 'club := club_event_current_club();', 'select c.id into club from clubs c order by c.id limit 1;'); end \$f\$"
preflight_0225_state "save_match_team без pg_temp в search_path" "alter function public.save_match_team(text,date,text,integer,integer,jsonb) set search_path = public"
preflight_0225_state "save_match_team доступна anon" "grant execute on function public.save_match_team(text,date,text,integer,integer,jsonb) to anon"
# 0226 (взнос за матч с подтверждением) пересоздаёт функции матчей с подтверждением: на базе без неё колонки matches.fee нет, preflight не падает (information_schema, to_regprocedure), строка 0226 даёт NOT_APPLIED.
preflight_partial "без 0226" '0226_match_rsvp_fee|0307_match_fee_numeric_bounds' 0226_match_rsvp_fee 0307_match_fee_numeric_bounds
# 0227 (единый экран матча, PR 2) пересоздаёт match_rsvp_cancel/reschedule/update и save_match: на базе без неё функции есть со старыми телами, строка 0227 даёт NOT_APPLIED.
preflight_partial "без 0227" '0227_match_unified_pr2|0307_match_fee_numeric_bounds' 0227_match_unified_pr2 0307_match_fee_numeric_bounds
# 0232 (сериализация оплат event_pay / match_pay, #722): на базе без неё функции есть со старым телом без блокировки.
preflight_partial "без 0232" '0232_fee_pay_serialization' 0232_fee_pay_serialization
# 0234 (взнос за матч после начала, match_fee_set_started) самостоятельна: на базе без неё функции нет (to_regprocedure), строка 0234 даёт NOT_APPLIED.
preflight_partial "без 0234" '0234_match_fee_set_started|0307_match_fee_numeric_bounds' 0234_match_fee_set_started 0307_match_fee_numeric_bounds
# 0307 depends on the original RSVP functions and matches.fee. Old absence checks skip the replacement too.
preflight_partial "без 0307" '0307_match_fee_numeric_bounds' 0307_match_fee_numeric_bounds
# 0236 (идемпотентный revoke_consent) самостоятельна: на базе без неё строка 0236 даёт NOT_APPLIED.
preflight_partial "без 0236" '0236_revoke_consent_idempotent' 0236_revoke_consent_idempotent
# 0239 (права service_role на сборы, #602) самостоятельна: на базе без неё preflight не падает (to_regclass, has_table_privilege), строка 0239 даёт NOT_APPLIED.
preflight_partial "без 0239" '0239_camp_service_role_privileges' 0239_camp_service_role_privileges
# 0240 (основа Owner, #269 PR-A) самостоятельна: на базе без неё схемы и функций нет (to_regnamespace/to_regclass/to_regprocedure), строка 0240 даёт NOT_APPLIED.
preflight_partial "без 0240, 0242, 0243, 0250, 0256, 0257, 0258 и 0259" '0240_owner_foundation|0242_owner_income|0243_owner_income_breakdown|0250_owner_expenses|0256_owner_expense_templates|0257_owner_salaries|0258_pay_rates|0259_salary_calc|0265_salary_period_close|0267_owner_report|0269_owner_event_budget|0272_owner_directions|0275_owner_other_income|0276_owner_income_import_not_money|0278_owner_request_id|0284_cash_handover|0290_rates_by_role|0325_cash_refund_issue|0326_cash_settlement|0395_cash_handover_notify|0446_club_self_create|0457_guest_to_own_club|0450_app_owner_admin' 0240_owner_foundation 0242_owner_income 0243_owner_income_breakdown 0250_owner_expenses 0256_owner_expense_templates 0257_owner_salaries 0258_pay_rates 0259_salary_calc 0265_salary_period_close 0267_owner_report 0269_owner_event_budget 0272_owner_directions 0275_owner_other_income 0276_owner_income_import_not_money 0278_owner_request_id 0284_cash_handover 0290_rates_by_role 0325_cash_refund_issue 0326_cash_settlement 0395_cash_handover_notify 0446_club_self_create
# 0246 (сводка считает и заказы админа): на базе без неё строка 0246 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0246" '0246_eq_digest_admin_orders' 0246_eq_digest_admin_orders
# Откат 0246: сводка снова считает только заказы родителей; повторное применение проходит без ошибок.
echo "== rollback 0246 (db/ops/rollback-0246-eq-digest-admin-orders.sql)"
rb46="${DB}_rb46"
$PSQL -q -d postgres -c "drop database if exists $rb46" -c "create database $rb46"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb46" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb46" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0246: миграция $f не применилась"; fail=1; }; done
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb46" -f db/ops/rollback-0246-eq-digest-admin-orders.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb46" -c "select pg_get_functiondef(to_regprocedure('public.eq_digest_run()')) like '%source = ''parent''%'")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb46" -f db/migrations/0246_eq_digest_admin_orders.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb46" -c "select pg_get_functiondef(to_regprocedure('public.eq_digest_run()')) not like '%source = ''parent''%'")" = "t" ]; then
  echo "ok - rollback 0246 вернул сводку только для заказов родителей, повторное применение проходит"
else echo "not ok - rollback 0246 не отработал"; fail=1; fi
# Строка 0246 проверяет и закрытие функции от anon: лишний EXECUTE у anon даёт NOT_APPLIED, после REVOKE снова APPLIED (ревью #960).
st46() { $PSQL -q -At -d "$rb46" -f db/ops/preflight.sql | awk -F'|' '$1 == "0246_eq_digest_admin_orders" {print $3}'; }
[ "$(st46)" = "APPLIED" ] || { echo "not ok - preflight 0246 до проверки ACL не APPLIED ($(st46))"; fail=1; }
$PSQL -q -d "$rb46" -c "grant execute on function public.eq_digest_run() to anon"
[ "$(st46)" = "NOT_APPLIED" ] && echo "ok - preflight 0246: EXECUTE у anon даёт NOT_APPLIED" || { echo "not ok - preflight 0246 не заметил EXECUTE у anon ($(st46))"; fail=1; }
$PSQL -q -d "$rb46" -c "revoke execute on function public.eq_digest_run() from anon"
[ "$(st46)" = "APPLIED" ] && echo "ok - preflight 0246: после REVOKE снова APPLIED" || { echo "not ok - preflight 0246 после REVOKE не APPLIED ($(st46))"; fail=1; }
$PSQL -q -d postgres -c "drop database if exists $rb46"
# 0252 («К пошиву» не показывает выданные вещи): на базе без неё строка 0252 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0252" '0252_eq_sewing_skip_issued|0263_eq_sewing_sent' 0252_eq_sewing_skip_issued 0263_eq_sewing_sent
# Откат 0252: тело eq_sewing_summary из 0241 (без проверки выдачи); повторное применение проходит без ошибок.
echo "== rollback 0252 (db/ops/rollback-0252-eq-sewing-skip-issued.sql)"
rb52="${DB}_rb52"
$PSQL -q -d postgres -c "drop database if exists $rb52" -c "create database $rb52"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb52" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb52" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0252: миграция $f не применилась"; fail=1; }; done
has52() { $PSQL -q -At -d "$rb52" -c "select pg_get_functiondef(to_regprocedure('public.eq_sewing_summary()')) like '%equipment_issues%'"; }
if [ "$(has52)" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb52" -f db/ops/rollback-0252-eq-sewing-skip-issued.sql >/dev/null 2>&1 \
   && [ "$(has52)" = "f" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb52" -f db/migrations/0252_eq_sewing_skip_issued.sql >/dev/null 2>&1 \
   && [ "$(has52)" = "t" ]; then
  echo "ok - rollback 0252 вернул «К пошиву» без учёта выдачи, повторное применение проходит"
else echo "not ok - rollback 0252 не отработал"; fail=1; fi
# Строка 0252 проверяет сам фильтр (not exists по заказу и комплекту), а не упоминание таблицы (ревью #974, P3).
st52() { $PSQL -q -At -d "$rb52" -f db/ops/preflight.sql | awk -F'|' '$1 == "0252_eq_sewing_skip_issued" {print $3}'; }
[ "$(st52)" = "APPLIED" ] || { echo "not ok - preflight 0252 после повторного применения не APPLIED ($(st52))"; fail=1; }
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb52" -f db/ops/rollback-0252-eq-sewing-skip-issued.sql >/dev/null 2>&1
$PSQL -q -d "$rb52" -c "comment on function public.eq_sewing_summary() is 'equipment_issues'" >/dev/null
[ "$(st52)" = "NOT_APPLIED" ] && echo "ok - preflight 0252: после отката NOT_APPLIED (упоминание equipment_issues вне фильтра не засчитывается)" || { echo "not ok - preflight 0252 после отката не NOT_APPLIED ($(st52))"; fail=1; }
$PSQL -q -d postgres -c "drop database if exists $rb52"
# 0263 («К пошиву»: список sent): на базе без неё строка 0263 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0263" '0263_eq_sewing_sent' 0263_eq_sewing_sent
# 0266 (сообщение «оформлен клубом»): на базе без неё строка 0266 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0266" '0266_eq_admin_created_notice' 0266_eq_admin_created_notice
# 0438 (#1353, запись на мероприятия родителем): на базе без нее строка NOT_APPLIED.
preflight_partial "без 0438" '0438_parent_event_signup' 0438_parent_event_signup
# 0274 (серия матчей): на базе без неё строка 0274 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0274" '0274_match_series' 0274_match_series
# Откат 0274: функции серии убраны, rsvp_matches_notify без признака серии; повторное применение возвращает их.
echo "== rollback 0274 (db/ops/rollback-0274-match-series.sql)"
rb74="${DB}_rb74"
$PSQL -q -d postgres -c "drop database if exists $rb74" -c "create database $rb74"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb74" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb74" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0274: миграция $f не применилась"; fail=1; }; done
st74() { $PSQL -q -At -d "$rb74" -f db/ops/preflight.sql | awk -F'|' '$1 == "0274_match_series" {print $3}'; }
if [ "$(st74)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb74" -f db/ops/rollback-0274-match-series.sql >/dev/null 2>&1 \
   && [ "$(st74)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb74" -c "select to_regprocedure('public.match_rsvp_create_series(uuid,uuid,jsonb,numeric)') is null and to_regprocedure('public.match_rsvp_publish_series(uuid[])') is null and to_regprocedure('public.rsvp_notify_series(uuid[])') is null and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'matches' and column_name = 'series_id') and position('app.rsvp_series' in pg_get_functiondef(to_regprocedure('public.rsvp_matches_notify()'))) = 0 and to_regprocedure('public.match_rsvp_create_draft(uuid,text,text,text,timestamptz,text,text,text,uuid,numeric)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb74" -f db/migrations/0274_match_series.sql >/dev/null 2>&1 \
   && [ "$(st74)" = "APPLIED" ]; then
  echo "ok - rollback 0274 убрал функции серии и признак в триггере, повторное применение возвращает их, preflight 0274 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0274 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb74"
# 0276 (#1025: import не деньги): на базе без неё строка 0276 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0276" '0276_owner_income_import_not_money|0313_payment_intake_snapshot' 0276_owner_income_import_not_money 0313_payment_intake_snapshot
preflight_partial "без 0313" '0313_payment_intake_snapshot' 0313_payment_intake_snapshot
# Откат 0276: тела возвращены к 0242/0210 (import снова деньги), preflight NOT_APPLIED; повторное применение возвращает APPLIED.
echo "== rollback 0276 (db/ops/rollback-0276-import-not-money.sql)"
rb76="${DB}_rb76"
$PSQL -q -d postgres -c "drop database if exists $rb76" -c "create database $rb76"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb76" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb76" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0276: миграция $f не применилась"; fail=1; }; done
st76() { $PSQL -q -At -d "$rb76" -f db/ops/preflight.sql | awk -F'|' '$1 == "0276_owner_income_import_not_money" {print $3}'; }
if [ "$(st76)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb76" -f db/ops/rollback-0276-import-not-money.sql >/dev/null 2>&1 \
   && [ "$(st76)" = "NOT_APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb76" -f db/migrations/0276_owner_income_import_not_money.sql >/dev/null 2>&1 \
   && [ "$(st76)" = "APPLIED" ]; then
  echo "ok - rollback 0276 вернул прежние тела, повторное применение даёт APPLIED, preflight 0276 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0276 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb76"
# Preflight 0276 проверяет точные предикаты и права (ревью #1067 P2): мутации не должны давать APPLIED.
echo "== preflight 0276: мутации (точный предикат и права)"
mu76="${DB}_mu76"
$PSQL -q -d postgres -c "drop database if exists $mu76" -c "create database $mu76"
$PSQL -q -v ON_ERROR_STOP=1 -d "$mu76" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$mu76" -f "$f" >/dev/null 2>&1 || { echo "not ok - preflight 0276 мутации: миграция $f не применилась"; fail=1; }; done
mst76() { $PSQL -q -At -d "$mu76" -f db/ops/preflight.sql | awk -F'|' '$1 == "0276_owner_income_import_not_money" {print $3}'; }
mutate76() {  # $1 метка, $2 sql мутации; после неё статус не APPLIED, затем повторное применение 0276 возвращает APPLIED
  $PSQL -q -v ON_ERROR_STOP=1 -d "$mu76" -c "$2" >/dev/null 2>&1 || { echo "not ok - preflight 0276 мутация '$1' не выполнилась"; fail=1; return; }
  local st; st=$(mst76)
  if [ "$st" != "APPLIED" ]; then echo "ok - preflight 0276: мутация '$1' даёт $st, не APPLIED"; else echo "not ok - preflight 0276: мутация '$1' осталась APPLIED"; fail=1; fi
  $PSQL -q -v ON_ERROR_STOP=1 -d "$mu76" -f db/migrations/0276_owner_income_import_not_money.sql >/dev/null 2>&1
  [ "$(mst76)" = "APPLIED" ] || { echo "not ok - preflight 0276: после повторного применения не APPLIED ('$1')"; fail=1; }
}
[ "$(mst76)" = "APPLIED" ] || { echo "not ok - preflight 0276: до мутаций не APPLIED"; fail=1; }
inv76() {  # $1 сигнатура, $2 исходный предикат, $3 искажённый: пересоздаёт функцию с подменой текста
  echo "do \$m\$ declare d text; begin d := pg_get_functiondef(to_regprocedure('$1')); d := replace(d, '$2', '$3'); if d = pg_get_functiondef(to_regprocedure('$1')) then raise exception 'нет подмены'; end if; execute d; end \$m\$;"
}
mutate76 "income_rows: фильтр match инвертирован" "$(inv76 'owner_private.income_rows(uuid[],date,date)' "mp.method is distinct from ''import''" "mp.method = ''import''")"
mutate76 "income_rows: фильтр турнира убран" "$(inv76 'owner_private.income_rows(uuid[],date,date)' "tp.method is distinct from ''import''" "tp.method is distinct from ''x''")"
mutate76 "cash_report: фильтр матча инвертирован" "$(inv76 'public.cash_report(date,date,text,uuid,text)' "m.method is distinct from ''import''" "m.method = ''import''")"
mutate76 "cash_day_service: фильтр турнира инвертирован" "$(inv76 'public.cash_day_service(date)' "tp.method is distinct from ''import''" "tp.method = ''import''")"
mutate76 "owner_income_summary: диагностика считает import деньгами" "$(inv76 'public.owner_income_summary(date,date)' "p.method is distinct from ''import''" "p.method is not null")"
mutate76 "cash_report: фильтр турнира инвертирован" "$(inv76 'public.cash_report(date,date,text,uuid,text)' "t.method is distinct from ''import''" "t.method = ''import''")"
mutate76 "cash_day_service: фильтр матча инвертирован" "$(inv76 'public.cash_day_service(date)' "mp.method is distinct from ''import''" "mp.method = ''import''")"
mutate76 "income_rows: фильтр match остался только в блочном комментарии" "$(inv76 'owner_private.income_rows(uuid[],date,date)' "mp.method is distinct from ''import''" "mp.method = ''import'' /* mp.method is distinct from ''import'' */")"
mutate76 "cash_report: фильтр матча остался только в строчном комментарии" "$(inv76 'public.cash_report(date,date,text,uuid,text)' "m.method is distinct from ''import''" "m.method = ''import'' -- m.method is distinct from ''import''
")"
mutate76 "owner_income_summary: нет диагностики paid_flags_info" "$(inv76 'public.owner_income_summary(date,date)' "paid_flags_info" "paid_flags_gone")"
mutate76 "cash_report: EXECUTE у anon" "grant execute on function public.cash_report(date, date, text, uuid, text) to anon"
mutate76 "cash_day_service: EXECUTE у public" "grant execute on function public.cash_day_service(date) to public"
mutate76 "cash_report: нет EXECUTE у authenticated" "revoke execute on function public.cash_report(date, date, text, uuid, text) from authenticated"
mutate76 "owner_income_summary: EXECUTE у anon" "grant execute on function public.owner_income_summary(date, date) to anon"
mutate76 "income_rows: EXECUTE у authenticated" "grant execute on function owner_private.income_rows(uuid[], date, date) to authenticated"
$PSQL -q -d postgres -c "drop database if exists $mu76"
# 0278 (#1023, идемпотентность ручных операций Owner): на базе без неё строка 0278 даёт NOT_APPLIED и preflight не падает (строки 0250, 0256, 0257, 0265, 0275 принимают и прежние сигнатуры).
preflight_partial "без 0278" '0278_owner_request_id' 0278_owner_request_id
# 0284 (#719, передача наличных): на базе без неё preflight не падает (to_regclass/to_regprocedure), строка 0284 даёт NOT_APPLIED.
preflight_partial "без 0284, 0325, 0326 и 0395" '0284_cash_handover|0325_cash_refund_issue|0326_cash_settlement|0395_cash_handover_notify' 0284_cash_handover 0325_cash_refund_issue 0326_cash_settlement 0395_cash_handover_notify
# 0325 (#719, этап 2а, возвраты из остатков): на базе без неё строка 0286 даёт NOT_APPLIED, 0284 остаётся APPLIED.
preflight_partial "без 0325, 0326 и 0395" '0325_cash_refund_issue|0326_cash_settlement|0395_cash_handover_notify' 0325_cash_refund_issue 0326_cash_settlement 0395_cash_handover_notify
# Откат 0325: функции и таблицы возвратов убраны, тела этапа 1 и cancel(uuid) возвращены; повторное применение даёт APPLIED.
echo "== rollback 0325 (db/ops/rollback-0325-cash-refund-issue.sql)"
rb86="${DB}_rb86"
$PSQL -q -d postgres -c "drop database if exists $rb86" -c "create database $rb86"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb86" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do [ "$f" = db/migrations/0410_payment_method_cash_guard.sql ] && continue; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb86" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0325: миграция $f не применилась"; fail=1; }; done
st86() { $PSQL -q -At -d "$rb86" -f db/ops/preflight.sql | awk -F'|' -v k="$1" '$1 == k {print $3}'; }
if [ "$(st86 0325_cash_refund_issue)" = "APPLIED" ] && [ "$(st86 0284_cash_handover)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb86" -f db/ops/rollback-0326-cash-settlement.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb86" -f db/ops/rollback-0325-cash-refund-issue.sql >/dev/null 2>&1 \
   && [ "$(st86 0325_cash_refund_issue)" = "NOT_APPLIED" ] && [ "$(st86 0284_cash_handover)" = "APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb86" -c "select to_regprocedure('public.cash_handover_cancel(uuid)') is not null and to_regprocedure('public.cash_handover_cancel(uuid,uuid)') is null and to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') is null and to_regclass('owner_private.cash_refund_fundings') is null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb86" -f db/migrations/0325_cash_refund_issue.sql >/dev/null 2>&1 \
   && [ "$(st86 0325_cash_refund_issue)" = "APPLIED" ] && [ "$(st86 0284_cash_handover)" = "APPLIED" ]; then
  echo "ok - rollback 0325 вернул тела этапа 1 и cancel(uuid), повторное применение даёт APPLIED"
else echo "not ok - rollback 0325 не отработал (0325=$(st86 0325_cash_refund_issue), 0284=$(st86 0284_cash_handover))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb86"
# 0326 (#719, этап 2б, погашения): на базе без неё строка 0326 даёт NOT_APPLIED, 0325 остаётся APPLIED.
preflight_partial "без 0410" '0410_payment_method_cash_guard' 0410_payment_method_cash_guard
preflight_partial "без 0326" '0326_cash_settlement' 0326_cash_settlement
# Откат 0326: функции погашений убраны, прежние cash_settlement_open и cash_refund_void возвращены; повторное применение даёт APPLIED.
echo "== rollback 0326 (db/ops/rollback-0326-cash-settlement.sql)"
rb87="${DB}_rb87"
$PSQL -q -d postgres -c "drop database if exists $rb87" -c "create database $rb87"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb87" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do [ "$f" = db/migrations/0410_payment_method_cash_guard.sql ] && continue; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb87" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0326: миграция $f не применилась"; fail=1; }; done
st87() { $PSQL -q -At -d "$rb87" -f db/ops/preflight.sql | awk -F'|' -v k="$1" '$1 == k {print $3}'; }
if [ "$(st87 0326_cash_settlement)" = "APPLIED" ] && [ "$(st87 0325_cash_refund_issue)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb87" -f db/ops/rollback-0326-cash-settlement.sql >/dev/null 2>&1 \
   && [ "$(st87 0326_cash_settlement)" = "NOT_APPLIED" ] && [ "$(st87 0325_cash_refund_issue)" = "APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb87" -c "select to_regprocedure('public.cash_settlement_repay(numeric,text,uuid)') is null and to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') is not null and not exists (select 1 from pg_attribute where attrelid = to_regclass('owner_private.cash_settlement_entries') and attname = 'ref_entry_id' and not attisdropped) and position('cash_settle:' in (select prosrc from pg_proc where oid = to_regprocedure('public.cash_refund_void(uuid,text,uuid)'))) = 0")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb87" -f db/migrations/0326_cash_settlement.sql >/dev/null 2>&1 \
   && [ "$(st87 0326_cash_settlement)" = "APPLIED" ] && [ "$(st87 0325_cash_refund_issue)" = "APPLIED" ]; then
  echo "ok - rollback 0326 убрал погашения и вернул тела 2a, повторное применение даёт APPLIED"
else echo "not ok - rollback 0326 не отработал (0326=$(st87 0326_cash_settlement), 0325=$(st87 0325_cash_refund_issue))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb87"
# 0395 (#719, уведомления о передаче наличных): на базе без неё строка 0395 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0395" '0395_cash_handover_notify' 0395_cash_handover_notify
# Откат 0395: триггеры и функции уведомлений убраны, повторное применение возвращает APPLIED.
echo "== rollback 0395 (db/ops/rollback-0395-cash-handover-notify.sql)"
rb95="${DB}_rb95"
$PSQL -q -d postgres -c "drop database if exists $rb95" -c "create database $rb95"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb95" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb95" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0395: миграция $f не применилась"; fail=1; }; done
st95() { $PSQL -q -At -d "$rb95" -f db/ops/preflight.sql | awk -F'|' -v k="$1" '$1 == k {print $3}'; }
if [ "$(st95 0395_cash_handover_notify)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb95" -f db/ops/rollback-0395-cash-handover-notify.sql >/dev/null 2>&1 \
   && [ "$(st95 0395_cash_handover_notify)" = "NOT_APPLIED" ] && [ "$(st95 0284_cash_handover)" = "APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb95" -c "select not exists (select 1 from pg_trigger where tgname like 'cash_handover_notify%') and to_regprocedure('owner_private.cash_notify_event()') is null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb95" -f db/migrations/0395_cash_handover_notify.sql >/dev/null 2>&1 \
   && [ "$(st95 0395_cash_handover_notify)" = "APPLIED" ]; then
  echo "ok - rollback 0395 убрал триггеры и функции уведомлений, повторное применение даёт APPLIED"
else echo "not ok - rollback 0395 не отработал (0395=$(st95 0395_cash_handover_notify))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb95"
# 0402 (все уведомления включаются переключателем в приложении): на базе без неё строка 0402 даёт NOT_APPLIED и preflight не падает.
# 0425 дополняет список ключей из 0402 и без нее отказывает.
preflight_partial "без 0402" '0402_notify_switches_in_app|0425_owner_access_fixes|0452_coach_notify' 0402_notify_switches_in_app 0425_owner_access_fixes
# Откат 0402: список ключей возвращается к 0395 (шесть ключей уведомлений закрыты для club_setting_write), повторное применение даёт APPLIED.
echo "== rollback 0402 (db/ops/rollback-0402-notify-switches-in-app.sql)"
rb97="${DB}_rb97"
$PSQL -q -d postgres -c "drop database if exists $rb97" -c "create database $rb97"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb97" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb97" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0402: миграция $f не применилась"; fail=1; }; done
st97() { $PSQL -q -At -d "$rb97" -f db/ops/preflight.sql | awk -F'|' -v k="$1" '$1 == k {print $3}'; }
if [ "$(st97 0402_notify_switches_in_app)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb97" -f db/ops/rollback-0402-notify-switches-in-app.sql >/dev/null 2>&1 \
   && [ "$(st97 0402_notify_switches_in_app)" = "NOT_APPLIED" ] && [ "$(st97 0395_cash_handover_notify)" = "APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb97" -c "select public.club_setting_history_key('cash.notify') and not public.club_setting_history_key('booking.notify')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb97" -f db/migrations/0402_notify_switches_in_app.sql >/dev/null 2>&1 \
   && [ "$(st97 0402_notify_switches_in_app)" = "APPLIED" ]; then
  echo "ok - rollback 0402 вернул список ключей 0395, повторное применение даёт APPLIED"
else echo "not ok - rollback 0402 не отработал (0402=$(st97 0402_notify_switches_in_app))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb97"
# 0286 (#269, «Все долги»): на базе без нее preflight не падает (to_regprocedure), строка 0286 дает NOT_APPLIED.
preflight_partial "без 0286 и 0327" '0286_club_dues|0327_club_dues_home_branch' 0286_club_dues 0327_club_dues_home_branch
preflight_partial "без 0327" '0327_club_dues_home_branch' 0327_club_dues_home_branch
# 0288 (#988, напоминания должникам): на базе без нее (и без зависящей от нее 0291) preflight не падает (to_regclass/to_regprocedure), строки дают NOT_APPLIED.
# 0349 (#1008) пересоздает debt_reminder_plan из 0291, поэтому без 0288 и 0291 ее тоже нет.
preflight_partial "без 0288, 0291 и 0349" '0288_debt_reminders|0291_debt_reminder_no_access|0349_group_has_subscription' 0288_debt_reminders 0291_debt_reminder_no_access 0349_group_has_subscription
# 0291 (причина no_access): на базе с 0288 без 0291 строка 0291 дает NOT_APPLIED, а 0288 остается примененной.
preflight_partial "без 0291" '0291_debt_reminder_no_access' 0291_debt_reminder_no_access
# 0336 (#1004, счетчик недошедших уведомлений): на базе без нее строка 0336 дает NOT_APPLIED, preflight не падает.
preflight_partial "без 0336" '0336_attention_notify_failed' 0336_attention_notify_failed
# 0289 (свое число мест на индивидуальном занятии): на базе без нее preflight не падает, строка 0289 дает NOT_APPLIED.
preflight_partial "без 0289" '0289_ind_session_capacity' 0289_ind_session_capacity
# 0294 (#644, отдельный выключатель записи на сбор): на базе без нее preflight не падает, строка 0294 дает NOT_APPLIED.
preflight_partial "без 0294" '0294_camp_signup_notify_toggle' 0294_camp_signup_notify_toggle
preflight_partial "без 0319" '0319_trial_journey' 0319_trial_journey
preflight_partial "без 0445" '0445_booking_settings' 0445_booking_settings
preflight_partial "без 0321" '0321_club_settings_audit|0445_booking_settings' 0321_club_settings_audit 0445_booking_settings
preflight_partial "без 0337" '0337_match_fee_save' 0337_match_fee_save
preflight_partial "без 0349" '0349_group_has_subscription' 0349_group_has_subscription
# 0400 (#1368) дополняет действующие тела create_subscription_month и subscription_month_auto: на базе без нее функции есть без блокировки, строка 0400 даёт NOT_APPLIED.
preflight_partial "без 0400" '0400_subscription_month_player_lock' 0400_subscription_month_player_lock
preflight_partial "без 0441" '0441_link_reminder' 0441_link_reminder
# 0354 (#969, дети родителя в результате рассылки): на базе без нее строка 0354 дает NOT_APPLIED, preflight не падает.
# 0368 добавляет проверку клуба в camp_broadcast_recipients из 0354, поэтому без 0354 пропускается вместе с ней.
preflight_partial "без 0354" '0354_camp_broadcast_recipient_children|0368_club_isolation_camps' 0354_camp_broadcast_recipient_children
preflight_partial "без 0355 и 0411" '0355_parents_roster_links|0411_coach_squad_read' 0355_parents_roster_links 0411_coach_squad_read
preflight_partial "без 0423" '0423_club_currency|0429_club_time_zone|0439_price_period|0440_individual_holiday|0451_new_club_fixes' 0423_club_currency 0429_club_time_zone 0451_new_club_fixes
preflight_partial "без 0429" '0429_club_time_zone|0439_price_period|0440_individual_holiday' 0429_club_time_zone 0439_price_period 0440_individual_holiday
preflight_partial "без 0421" '0421_club_owner_setup|0425_owner_access_fixes' 0421_club_owner_setup 0425_owner_access_fixes
preflight_partial "без 0446" '0446_club_self_create|0450_app_owner_admin|0457_guest_to_own_club' 0446_club_self_create 0450_app_owner_admin 0457_guest_to_own_club
preflight_partial "без 0450" '0450_app_owner_admin' 0450_app_owner_admin
preflight_partial "без 0425" '0425_owner_access_fixes' 0425_owner_access_fixes
preflight_partial "без 0426" '0426_players_import' 0426_players_import
preflight_partial "без 0447" '0447_club_export' 0447_club_export
preflight_partial "без 0451" '0451_new_club_fixes' 0451_new_club_fixes
# 0461–0463 выпускаются по одной в любом порядке: проверяются те, чей файл миграции уже есть.
for m461 in 0461_notification_journal 0462_booking_weekend_preview 0463_player_testing; do
  if [ -f "db/migrations/$m461.sql" ]; then preflight_partial "без ${m461%%_*}" "$m461" "$m461"; fi
done
preflight_partial "без 0457" '0457_guest_to_own_club' 0457_guest_to_own_club
preflight_partial "без 0455" '0455_debt_notices' 0455_debt_notices
preflight_partial "без 0454" '0454_request_link_club' 0454_request_link_club
# 0456 (#1308, группа абонемента в разрезах владельца): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0456" '0456_income_sub_month_group' 0456_income_sub_month_group
# 0460 (#1308, снимок филиала у записи на сбор): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0460" '0460_camp_branch_snapshot' 0460_camp_branch_snapshot
# 0465 (#1308, снимок филиала у взноса за матч): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0465" '0465_match_fee_branch_snapshot' 0465_match_fee_branch_snapshot
# 0466 (#1308, снимок филиала у записи на мероприятие): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0466" '0466_event_branch_snapshot' 0466_event_branch_snapshot
# 0467 (#1308, снимок филиала у заказа экипировки): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0467" '0467_order_branch_snapshot' 0467_order_branch_snapshot
# 0468 (#1308, снимок филиала у записи на доп. и индивидуальную тренировку): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0468" '0468_training_branch_snapshot' 0468_training_branch_snapshot
# 0469 (#1308, снимок филиала у взноса за турнир): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0469" '0469_tournament_fee_branch_snapshot' 0469_tournament_fee_branch_snapshot
# 0492 (#951, функции триггеров): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0492" '0492_definer_triggers' 0492_definer_triggers
# 0483 (#951, внутренние функции на языке SQL): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0483" '0483_definer_sql_helpers' 0483_definer_sql_helpers
# 0482 (#951, проверки доступа на пустом search_path): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0482" '0482_definer_access_checks' 0482_definer_access_checks
# 0477 (#1008, участие группы в матчах): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0477" '0477_group_plays_matches' 0477_group_plays_matches
# 0474 (#1019, две тренировки в день в календаре), 0475 (#1020, перенос у ребенка) и 0476 (#915, перенос тренировки в журнале): без них строки NOT_APPLIED.
preflight_partial "без 0474, 0475 и 0476" '0474_calendar_same_day_sessions|0475_child_calendar_moved_session|0476_tl_edit_session_identity' 0474_calendar_same_day_sessions 0475_child_calendar_moved_session 0476_tl_edit_session_identity
# 0470 (копия состава турнира): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0470" '0470_event_create_copy_roster' 0470_event_create_copy_roster
# 0471 (#699, ручной контакт родителя): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0471" '0471_manual_parent_telegram' 0471_manual_parent_telegram
# 0472 (#1329, фото товара экипировки по ID из 0405): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0479 и 0484" '0479_club_event_refunds|0484_club_event_refund_key' 0479_club_event_refunds 0484_club_event_refund_key
# 0491 (#1325, гости сборов в кассе): без нее строка NOT_APPLIED, прежние строки кассы и поступлений остаются APPLIED.
preflight_partial "без 0491" '0491_camp_guest_cash' 0491_camp_guest_cash
# 0489 (#1308, филиал дохода в форме оплаты): без нее строка NOT_APPLIED.
preflight_partial "без 0489" '0489_payment_income_branch' 0489_payment_income_branch
# 0488 (#1647, цвет чужих клубов закрыт): без нее строка NOT_APPLIED, 0485 остается APPLIED.
preflight_partial "без 0488" '0488_app_club_color_off' 0488_app_club_color_off
# 0487 (#1108, срок ответа на матч): без нее строка NOT_APPLIED.
preflight_partial "без 0487" '0487_match_answer_hours' 0487_match_answer_hours
# 0486 (#1107, месяц начала долгов): без нее строка NOT_APPLIED.
preflight_partial "без 0486" '0486_club_debt_start' 0486_club_debt_start
# 0485 (#1643, цвет клуба из кабинета владельца приложения): без нее строка NOT_APPLIED, 0450 остается APPLIED.
preflight_partial "без 0485" '0485_app_club_color' 0485_app_club_color
# 0484 (#1228, закрытие ключа возврата): без нее строка NOT_APPLIED, 0479 остается APPLIED.
preflight_partial "без 0484" '0484_club_event_refund_key' 0484_club_event_refund_key
preflight_partial "без 0472" '0472_equipment_product_photo' 0472_equipment_product_photo
preflight_partial "без 0405 и 0472" '0405_equipment_product_identity|0472_equipment_product_photo' 0405_equipment_product_identity 0472_equipment_product_photo
# 0473 (#1308, снимок филиала у разовых посещений): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0473" '0473_visit_branch_snapshot' 0473_visit_branch_snapshot
# 0478 (#987, приглашения на соревнования): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0478" '0478_competition_invitations' 0478_competition_invitations
# 0480 (#1223, гостевая веб-заявка на сбор): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0480" '0480_camp_guest_web' 0480_camp_guest_web
# 0481 (#793, история заявок): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0481" '0481_leads_history' 0481_leads_history
preflight_partial "без 0365" '0365_guardian_coverage' 0365_guardian_coverage
# 0433 (#1362, доступ ребенка в отчете о привязках): без нее строка NOT_APPLIED, preflight не падает.
preflight_partial "без 0433" '0433_player_access_coverage' 0433_player_access_coverage
# 0369 (#893, отмененные матчи вне сводки): на базе без нее строка 0369 дает NOT_APPLIED, preflight не падает.
preflight_partial "без 0369" '0369_match_stats_not_cancelled' 0369_match_stats_not_cancelled
# 0358 (#887, время сервера для «матч начался»): на базе без нее строка 0358 дает NOT_APPLIED, preflight не падает.
preflight_partial "без 0358" '0358_server_now' 0358_server_now
# 0385 (цвет клуба): на базе без нее строка 0385 дает NOT_APPLIED, preflight не падает.
preflight_partial "без 0385" '0385_club_brand_color' 0385_club_brand_color
# 0394 (цвет публичной карточки): на базе без нее строка 0394 дает NOT_APPLIED, preflight не падает.
preflight_partial "без 0394" '0394_public_card_color' 0394_public_card_color
# Откат 0289 (ревью #1101, P2): тела пяти функций и триггер очереди совпадают с базой без 0289, колонки и функций нет;
# повторное применение возвращает APPLIED и тесты 0289 проходят.
echo "== rollback 0289 (db/ops/rollback-0289-ind-session-capacity.sql)"
rb89="${DB}_rb89"; ref89="${DB}_ref89"
snap89="select (select string_agg(md5(pg_get_functiondef(to_regprocedure('public.' || x))), ',' order by x) from unnest(array['ind_book(uuid,uuid)', 'waitlist_state(text,uuid)', 'booking_board()', 'ind_edit_session(uuid,date,time,text,boolean,time)', 'waitlist_trg_ind_session()']) x) || '|' || (select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgname = 'waitlist_ind_session' and t.tgrelid = 'public.individual_sessions'::regclass)"
for d in "$rb89" "$ref89"; do
  $PSQL -q -d postgres -c "drop database if exists $d" -c "create database $d"
  $PSQL -q -v ON_ERROR_STOP=1 -d "$d" -f db/tests/setup_local.sql
done
# 0351 (#723) пересоздаёт booking_board поверх 0289: откат 0289 проверяется на базе без 0351 (откат идёт от новых к старым, сначала rollback-0351).
for f in db/migrations/*.sql; do
  [ "$f" = db/migrations/0406_guest_visit_waived_debt.sql ] && continue
  [ "$f" = db/migrations/0351_service_waive.sql ] && continue
  club_stack "$f" && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb89" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0289: миграция $f не применилась"; fail=1; }
  [ "$f" = db/migrations/0289_ind_session_capacity.sql ] && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$ref89" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0289 (эталон без 0289): миграция $f не применилась"; fail=1; }
done
st89() { $PSQL -q -At -d "$rb89" -f db/ops/preflight.sql | awk -F'|' '$1 == "0289_ind_session_capacity" {print $3}'; }
ref89s=$($PSQL -q -At -d "$ref89" -c "$snap89")
if [ "$(st89)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb89" -f db/ops/rollback-0289-ind-session-capacity.sql >/dev/null 2>&1 \
   && [ "$(st89)" = "NOT_APPLIED" ] \
   && [ -n "$ref89s" ] && [ "$($PSQL -q -At -d "$rb89" -c "$snap89")" = "$ref89s" ] \
   && [ "$($PSQL -q -At -d "$rb89" -c "select to_regprocedure('public.ind_session_cap(uuid)') is null and to_regprocedure('public.ind_set_capacity(uuid,integer)') is null and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'individual_sessions' and column_name = 'capacity')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb89" -f db/migrations/0289_ind_session_capacity.sql >/dev/null 2>&1 \
   && [ "$(st89)" = "APPLIED" ] \
   && out89=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb89" -f db/tests/rls_ind_session_capacity_test.sql 2>&1) \
   && ! printf '%s\n' "$out89" | grep -q '^not ok' && printf '%s\n' "$out89" | grep -q '^ok'; then
  echo "ok - rollback 0289 вернул тела функций и триггер как без 0289, убрал колонку и функции; повторное применение дает APPLIED и тесты 0289 проходят"
else echo "not ok - rollback 0289 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb89" -c "drop database if exists $ref89"
# Откат 0291 (замечание P3 к #1100): тело debt_reminder_plan и ограничение причины совпадают с базой без 0291;
# повторное применение возвращает APPLIED и тест напоминаний проходит.
echo "== rollback 0291 (db/ops/rollback-0291-debt-reminder-no-access.sql)"
rb91="${DB}_rb91"; ref91="${DB}_ref91"
snap91="select md5(pg_get_functiondef(to_regprocedure('public.debt_reminder_plan(uuid,date)'))) || '|' || has_function_privilege('authenticated', to_regprocedure('public.debt_reminder_plan(uuid,date)'), 'execute') || '|' || (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.debt_reminder_recipients'::regclass and conname = 'debt_reminder_recipients_reason_check')"
for d in "$rb91" "$ref91"; do
  $PSQL -q -d postgres -c "drop database if exists $d" -c "create database $d"
  $PSQL -q -v ON_ERROR_STOP=1 -d "$d" -f db/tests/setup_local.sql
done
for f in db/migrations/*.sql; do
  # 0349 пересоздаёт debt_reminder_plan, а 0351 требует 0349; откат 0291 проверяем до обеих.
  [ "$f" = db/migrations/0406_guest_visit_waived_debt.sql ] && continue
  case "$f" in db/migrations/0349_group_has_subscription.sql|db/migrations/0351_service_waive.sql) continue;; esac
  club_stack "$f" && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb91" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0291: миграция $f не применилась"; fail=1; }
  [ "$f" = db/migrations/0291_debt_reminder_no_access.sql ] && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$ref91" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0291 (эталон без 0291): миграция $f не применилась"; fail=1; }
done
st91() { $PSQL -q -At -d "$rb91" -f db/ops/preflight.sql | awk -F'|' '$1 == "0291_debt_reminder_no_access" {print $3}'; }
ref91s=$($PSQL -q -At -d "$ref91" -c "$snap91")
if [ "$(st91)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb91" -f db/ops/rollback-0291-debt-reminder-no-access.sql >/dev/null 2>&1 \
   && [ "$(st91)" = "NOT_APPLIED" ] \
   && [ -n "$ref91s" ] && [ "$($PSQL -q -At -d "$rb91" -c "$snap91")" = "$ref91s" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb91" -f db/migrations/0291_debt_reminder_no_access.sql >/dev/null 2>&1 \
   && [ "$(st91)" = "APPLIED" ] \
   && out91=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb91" -f db/tests/rls_debt_reminders_test.sql 2>&1) \
   && ! printf '%s\n' "$out91" | grep -q '^not ok' && printf '%s\n' "$out91" | grep -q '^ok'; then
  echo "ok - rollback 0291 вернул план и ограничение причины как без 0291; повторное применение дает APPLIED и тест напоминаний проходит"
else echo "not ok - rollback 0291 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb91" -c "drop database if exists $ref91"
# 0292 (все долги у родителя, без «Спасибо» после оплаты): на базе без нее preflight не падает, строка 0292 дает NOT_APPLIED.
preflight_partial "без 0292" '0292_parent_all_dues' 0292_parent_all_dues
# Откат 0292: тело parent_dues из 0200 и триггер payments_notify из 0031 возвращены; повторное применение дает APPLIED.
echo "== rollback 0292 (db/ops/rollback-0292-parent-all-dues.sql)"
rb92="${DB}_rb92"
$PSQL -q -d postgres -c "drop database if exists $rb92" -c "create database $rb92"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb92" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb92" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0292: миграция $f не применилась"; fail=1; }; done
st92() { $PSQL -q -At -d "$rb92" -f db/ops/preflight.sql | awk -F'|' '$1 == "0292_parent_all_dues" {print $3}'; }
if [ "$(st92)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb92" -f db/ops/rollback-0292-parent-all-dues.sql >/dev/null 2>&1 \
   && [ "$(st92)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb92" -c "select to_regprocedure('public.notify_payment()') is not null and exists (select 1 from pg_trigger where tgname = 'payments_notify' and not tgisinternal) and position('club_event' in pg_get_functiondef(to_regprocedure('public.parent_dues()'))) = 0 and not has_function_privilege('authenticated', to_regprocedure('public.notify_payment()'), 'execute')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb92" -f db/migrations/0292_parent_all_dues.sql >/dev/null 2>&1 \
   && [ "$(st92)" = "APPLIED" ]; then
  echo "ok - rollback 0292 вернул parent_dues из 0200 и триггер payments_notify, повторное применение дает APPLIED"
else echo "not ok - rollback 0292 не отработал (0292=$(st92))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb92"
# 0293 (кнопка «Записаться» под «Открыта запись»): на базе без нее preflight не падает, строка 0293 дает NOT_APPLIED.
preflight_partial "без 0293" '0293_booking_notice_button' 0293_booking_notice_button
# Откат 0293: booking_family_notice без кнопки (как в 0176), preflight NOT_APPLIED; повторное применение дает APPLIED и тесты 0293 проходят.
echo "== rollback 0293 (db/ops/rollback-0293-booking-notice-button.sql)"
rb93="${DB}_rb93"
$PSQL -q -d postgres -c "drop database if exists $rb93" -c "create database $rb93"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb93" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb93" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0293: миграция $f не применилась"; fail=1; }
done
st93() { $PSQL -q -At -d "$rb93" -f db/ops/preflight.sql | awk -F'|' '$1 == "0293_booking_notice_button" {print $3}'; }
def93="select md5(pg_get_functiondef(to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)')))"
if [ "$(st93)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb93" -f db/ops/rollback-0293-booking-notice-button.sql >/dev/null 2>&1 \
   && [ "$(st93)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb93" -c "select pg_get_functiondef(to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)')) not like '%bs:%' and pg_get_functiondef(to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)')) like '%enqueue_notification(r.user_id, nk, head || r.names || tail, r.pids)%'")" = "t" ] \
   && [ "$($PSQL -q -At -d "$rb93" -c "$def93")" = "$($PSQL -q -At -d "$rb93" -c "begin; $(sed -n '/^CREATE OR REPLACE FUNCTION public.booking_family_notice/,/^end \$function\$;/p' db/migrations/0176_consent_claim_check.sql) $def93; rollback;" | tail -1)" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb93" -f db/migrations/0293_booking_notice_button.sql >/dev/null 2>&1 \
   && [ "$(st93)" = "APPLIED" ] \
   && out93=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb93" -f db/tests/rls_booking_notice_button_test.sql 2>&1) \
   && ! printf '%s\n' "$out93" | grep -q '^not ok' && printf '%s\n' "$out93" | grep -q '^ok'; then
  echo "ok - rollback 0293 вернул booking_family_notice как в 0176 (без кнопки); повторное применение дает APPLIED и тесты 0293 проходят"
else echo "not ok - rollback 0293 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb93"
# Откат 0294 (#644): camp_notify_event совпадает с базой без 0294, helper убран, настройка не удаляется;
# повторное применение возвращает APPLIED и тест 0294 проходит.
echo "== rollback 0294 (db/ops/rollback-0294-camp-signup-notify-toggle.sql)"
rb94="${DB}_rb94"; ref94="${DB}_ref94"
snap94="select md5(pg_get_functiondef(to_regprocedure('public.camp_notify_event()')))"
for d in "$rb94" "$ref94"; do
  $PSQL -q -d postgres -c "drop database if exists $d" -c "create database $d"
  $PSQL -q -v ON_ERROR_STOP=1 -d "$d" -f db/tests/setup_local.sql
done
for f in db/migrations/*.sql; do
  club_stack "$f" && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb94" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0294: миграция $f не применилась"; fail=1; }
  [ "$f" = db/migrations/0294_camp_signup_notify_toggle.sql ] && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$ref94" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0294 (эталон без 0294): миграция $f не применилась"; fail=1; }
done
st94() { $PSQL -q -At -d "$rb94" -f db/ops/preflight.sql | awk -F'|' '$1 == "0294_camp_signup_notify_toggle" {print $3}'; }
ref94s=$($PSQL -q -At -d "$ref94" -c "$snap94")
phase94="исходный preflight"; out94=""
if [ "$(st94)" = "APPLIED" ] \
   && { phase94="создание контрольного клуба"; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb94" -c "insert into clubs (id, name) values ('00000000-0000-0000-0000-000000000990', 'Тест 0294') on conflict (id) do nothing; insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-000000000990', 'camps.notifySignup', 'on', '') on conflict do nothing" >/dev/null; } \
   && { phase94="rollback"; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb94" -f db/ops/rollback-0294-camp-signup-notify-toggle.sql >/dev/null; } \
   && { phase94="preflight после отката"; [ "$(st94)" = "NOT_APPLIED" ]; } \
   && { phase94="сверка тела триггера"; [ -n "$ref94s" ] && [ "$($PSQL -q -At -d "$rb94" -c "$snap94")" = "$ref94s" ]; } \
   && { phase94="права и сохранность настройки"; [ "$($PSQL -q -At -d "$rb94" -c "select to_regprocedure('public.camp_signup_notify_enabled(uuid)') is null and to_regprocedure('public.camp_enqueue_signup_admins(uuid,text,uuid)') is null and exists (select 1 from club_settings where club_id = '00000000-0000-0000-0000-000000000990' and key = 'camps.notifySignup' and value = 'on')")" = "t" ]; } \
   && { phase94="очистка контрольного клуба до pgTAP"; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb94" -c "delete from club_settings where club_id = '00000000-0000-0000-0000-000000000990' and key = 'camps.notifySignup' and scope = ''; delete from clubs where id = '00000000-0000-0000-0000-000000000990';" >/dev/null; } \
   && { phase94="повторное применение"; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb94" -f db/migrations/0294_camp_signup_notify_toggle.sql >/dev/null; } \
   && { phase94="preflight после повторного применения"; [ "$(st94)" = "APPLIED" ]; } \
   && { phase94="pgTAP signup"; out94=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb94" -f db/tests/rls_camp_signup_notify_test.sql 2>&1); } \
   && ! printf '%s\n' "$out94" | grep -q '^not ok' && printf '%s\n' "$out94" | grep -q '^ok'; then
  echo "ok - rollback 0294 вернул camp_notify_event как без 0294 и убрал helper; настройка сохранилась, повторное применение дает APPLIED и тест 0294 проходит"
else
  echo "not ok - rollback 0294 не отработал ($phase94)"
  [ -z "$out94" ] || printf '%s\n' "$out94"
  fail=1
fi
$PSQL -q -d postgres -c "drop database if exists $rb94" -c "drop database if exists $ref94"
# Откат 0278: прежние сигнатуры без p_request возвращены, индексы и колонки убраны; повторное применение возвращает APPLIED.
echo "== rollback 0278 (db/ops/rollback-0278-owner-request-id.sql)"
rb77="${DB}_rb77"
$PSQL -q -d postgres -c "drop database if exists $rb77" -c "create database $rb77"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb77" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb77" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0278: миграция $f не применилась"; fail=1; }; done
st77() { $PSQL -q -At -d "$rb77" -f db/ops/preflight.sql | awk -F'|' '$1 == "0278_owner_request_id" {print $3}'; }
st77o() { $PSQL -q -At -d "$rb77" -f db/ops/preflight.sql | awk -F'|' '$1 == "0275_owner_other_income" || $1 == "0265_salary_period_close" || $1 == "0257_owner_salaries" || $1 == "0256_owner_expense_templates" || $1 == "0250_owner_expenses" {print $3}' | sort -u | tr '\n' ' '; }
if [ "$(st77)" = "APPLIED" ] && [ "$(st77o)" = "APPLIED " ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb77" -f db/ops/rollback-0278-owner-request-id.sql >/dev/null 2>&1 \
   && [ "$(st77)" = "NOT_APPLIED" ] && [ "$(st77o)" = "APPLIED " ] \
   && [ "$($PSQL -q -At -d "$rb77" -c "select to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)') is not null and to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)') is null and to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)') is not null and not exists (select 1 from pg_attribute where attrelid = to_regclass('owner_private.expenses') and attname = 'request_id' and not attisdropped)")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb77" -f db/migrations/0278_owner_request_id.sql >/dev/null 2>&1 \
   && [ "$(st77)" = "APPLIED" ]; then
  echo "ok - rollback 0278 вернул прежние сигнатуры и убрал ключи, повторное применение даёт APPLIED, строки preflight 0250/0256/0257/0265/0275 остаются APPLIED"
else echo "not ok - rollback 0278 не отработал (0278=$(st77), прочие=$(st77o))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb77"
# Preflight 0278 проверяет точные признаки (колонки, уникальные индексы, тела, права): мутации не должны давать APPLIED.
echo "== preflight 0278: мутации"
mu77="${DB}_mu77"
$PSQL -q -d postgres -c "drop database if exists $mu77" -c "create database $mu77"
$PSQL -q -v ON_ERROR_STOP=1 -d "$mu77" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$mu77" -f "$f" >/dev/null 2>&1 || { echo "not ok - preflight 0278 мутации: миграция $f не применилась"; fail=1; }; done
mst77() { $PSQL -q -At -d "$mu77" -f db/ops/preflight.sql | awk -F'|' '$1 == "0278_owner_request_id" {print $3}'; }
mutate77() {  # $1 метка, $2 sql; после мутации статус не APPLIED, повторное применение 0278 возвращает APPLIED
  $PSQL -q -v ON_ERROR_STOP=1 -d "$mu77" -c "$2" >/dev/null 2>&1 || { echo "not ok - preflight 0278 мутация '$1' не выполнилась"; fail=1; return; }
  local st; st=$(mst77)
  if [ "$st" != "APPLIED" ]; then echo "ok - preflight 0278: мутация '$1' даёт $st, не APPLIED"; else echo "not ok - preflight 0278: мутация '$1' осталась APPLIED"; fail=1; fi
  # восстановление: неуникальный индекс с тем же именем миграция не заменяет (create index if not exists), поэтому снимаем его перед повторным применением
  $PSQL -q -v ON_ERROR_STOP=1 -d "$mu77" -c "drop index if exists owner_private.salary_payments_request_uq" >/dev/null 2>&1
  $PSQL -q -v ON_ERROR_STOP=1 -d "$mu77" -f db/migrations/0278_owner_request_id.sql >/dev/null 2>&1
  [ "$(mst77)" = "APPLIED" ] || { echo "not ok - preflight 0278: после повторного применения не APPLIED ('$1')"; fail=1; }
}
[ "$(mst77)" = "APPLIED" ] || { echo "not ok - preflight 0278: до мутаций не APPLIED"; fail=1; }
mutate77 "нет уникального индекса расходов" "drop index owner_private.expenses_request_uq"
mutate77 "индекс выплат не уникальный" "drop index owner_private.salary_payments_request_uq; create index salary_payments_request_uq on owner_private.salary_payments (created_by, request_id)"
mutate77 "вернулась прежняя сигнатура расхода" "create function public.owner_expense_add(p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb language sql as 'select null::jsonb'"
mutate77 "EXECUTE у anon на начисление" "grant execute on function public.owner_salary_accrual_add(text, date, text, numeric, text, uuid) to anon"
mutate77 "нет EXECUTE у authenticated на прочее поступление" "revoke execute on function public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid, uuid) from authenticated"
mutate77 "выплата без блокировки и duplicate" "create or replace function public.owner_salary_payment_add(p_staff text, p_paid_on date, p_amount numeric, p_method text, p_period date, p_comment text, p_request uuid default null) returns jsonb language sql security definer set search_path = '' as 'select null::jsonb'"
$PSQL -q -d postgres -c "drop database if exists $mu77"
# 0270 (отмена и удаление события): на базе без неё строка 0270 даёт NOT_APPLIED и preflight не падает.
# 0334 (#951) требует my_tournaments из 0270; 0340 требует my_children из 0334.
# Без зависимости используем старую схему для preflight и отдельно проверяем безопасный отказ 0340.
# 0377 добавляет проверку клуба в функции турниров из 0270, поэтому без 0270 пропускается вместе с ней.
preflight_partial "без 0270" '0270_event_cancel_delete|0377_club_isolation_events|0334_definer_search_path_helpers|0340_player_lifecycle' 0270_event_cancel_delete 0334_definer_search_path_helpers 0340_player_lifecycle
# Откат 0270: убирает функции, триггеры, статус cancelled; прежние event_list/event_set_status/my_tournaments возвращены; повторное применение проходит (ревью #1041 P2).
echo "== rollback 0270 (db/ops/rollback-0270-event-cancel-delete.sql)"
rb70="${DB}_rb70"
$PSQL -q -d postgres -c "drop database if exists $rb70" -c "create database $rb70"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb70" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb70" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0270: миграция $f не применилась"; fail=1; }; done
st70() { $PSQL -q -At -d "$rb70" -f db/ops/preflight.sql | awk -F'|' '$1 == "0270_event_cancel_delete" {print $3}'; }
if [ "$(st70)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb70" -f db/ops/rollback-0270-event-cancel-delete.sql >/dev/null 2>&1 \
   && [ "$(st70)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb70" -c "select to_regprocedure('public.event_cancel(uuid,text)') is null and to_regprocedure('public.event_delete(uuid)') is null and to_regprocedure('public.event_restore(uuid)') is null and not exists (select 1 from pg_trigger where tgname like '%cancelled_guard') and not exists (select 1 from information_schema.columns where table_name = 'tournaments' and column_name = 'cancel_reason') and pg_get_function_result(to_regprocedure('public.my_tournaments()')) = 'TABLE(id uuid, team text, kind text, name text, starts_on date, games integer)' and pg_get_function_result(to_regprocedure('public.event_list()')) = 'TABLE(id uuid, team text, kind text, name text, starts_on date, players integer, games integer, status text)' and has_function_privilege('authenticated', to_regprocedure('public.my_tournaments()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.my_tournaments()'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.event_list()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.event_list()'), 'execute') and (select p.proconfig = array['search_path=public'] from pg_proc p where p.oid = to_regprocedure('public.event_set_status(uuid,text)')) and not exists (select 1 from pg_constraint where conname = 'tournaments_status_check' and pg_get_constraintdef(oid) like '%cancelled%')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb70" -f db/migrations/0270_event_cancel_delete.sql >/dev/null 2>&1 \
   && [ "$(st70)" = "APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb70" -c "select pg_get_function_result(to_regprocedure('public.my_tournaments()')) = 'TABLE(id uuid, team text, kind text, name text, starts_on date, games integer, status text, cancel_reason text)' and pg_get_function_result(to_regprocedure('public.event_list()')) = 'TABLE(id uuid, team text, kind text, name text, starts_on date, players integer, games integer, status text, cancel_reason text)' and has_function_privilege('authenticated', to_regprocedure('public.my_tournaments()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.my_tournaments()'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.event_list()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.event_list()'), 'execute') and (select p.proconfig @> array['search_path=public, pg_temp'] from pg_proc p where p.oid = to_regprocedure('public.event_set_status(uuid,text)'))")" = "t" ]; then
  echo "ok - rollback 0270 убрал функции и триггеры, вернул прежние сигнатуры и доступы event_list/my_tournaments/event_set_status, повторное применение возвращает новые, preflight 0270 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0270 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb70"
# 0271 (приватное фото игрока): на базе без неё строка 0271 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0271" '0271_player_photo|0389_player_card_link_photo|0449_player_photo_mask' 0271_player_photo 0389_player_card_link_photo 0449_player_photo_mask
# Откат 0271: убирает таблицу и функции; повторное применение проходит.
echo "== rollback 0271 (db/ops/rollback-0271-player-photo.sql)"
rb71="${DB}_rb71"
$PSQL -q -d postgres -c "drop database if exists $rb71" -c "create database $rb71"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb71" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb71" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0271: миграция $f не применилась"; fail=1; }; done
st71() { $PSQL -q -At -d "$rb71" -f db/ops/preflight.sql | awk -F'|' '$1 == "0271_player_photo" {print $3}'; }
if [ "$(st71)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb71" -f db/ops/rollback-0271-player-photo.sql >/dev/null 2>&1 \
   && [ "$(st71)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb71" -c "select to_regclass('public.player_photos') is null and to_regprocedure('public.player_photo_get(uuid)') is null and to_regprocedure('public.player_photo_set(uuid,text)') is null and to_regprocedure('public.player_photo_remove(uuid)') is null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb71" -f db/migrations/0271_player_photo.sql >/dev/null 2>&1 \
   && [ "$(st71)" = "APPLIED" ]; then
  echo "ok - rollback 0271 убрал таблицу и функции, повторное применение возвращает их, preflight 0271 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0271 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb71"
# 0273 (публичная ссылка на карточку): на базе без неё строка 0273 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0273" '0273_player_card_link|0283_player_card_link_theme|0394_public_card_color|0389_player_card_link_photo|0449_player_photo_mask' 0273_player_card_link 0283_player_card_link_theme 0394_public_card_color 0389_player_card_link_photo 0449_player_photo_mask
# Откат 0273: убирает таблицу и функции; повторное применение проходит.
echo "== rollback 0273 (db/ops/rollback-0273-player-card-link.sql)"
rb73="${DB}_rb73"
$PSQL -q -d postgres -c "drop database if exists $rb73" -c "create database $rb73"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb73" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb73" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0273: миграция $f не применилась"; fail=1; }; done
st73() { $PSQL -q -At -d "$rb73" -f db/ops/preflight.sql | awk -F'|' '$1 == "0273_player_card_link" {print $3}'; }
if [ "$(st73)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb73" -f db/ops/rollback-0273-player-card-link.sql >/dev/null 2>&1 \
   && [ "$(st73)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb73" -c "select to_regclass('public.player_card_links') is null and to_regprocedure('public.public_player_card(text)') is null and to_regprocedure('public.player_card_link_create(uuid,jsonb)') is null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb73" -f db/migrations/0273_player_card_link.sql >/dev/null 2>&1 \
   && [ "$(st73)" = "APPLIED" ]; then
  echo "ok - rollback 0273 убрал таблицу и функции, повторное применение возвращает их, preflight 0273 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0273 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb73"
# Откат 0266: убирает триггер и функцию; повторное применение проходит.
echo "== rollback 0266 (db/ops/rollback-0266-eq-admin-created-notice.sql)"
rb66="${DB}_rb66"
$PSQL -q -d postgres -c "drop database if exists $rb66" -c "create database $rb66"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb66" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb66" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0266: миграция $f не применилась"; fail=1; }; done
st66() { $PSQL -q -At -d "$rb66" -f db/ops/preflight.sql | awk -F'|' '$1 == "0266_eq_admin_created_notice" {print $3}'; }
if [ "$(st66)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb66" -f db/ops/rollback-0266-eq-admin-created-notice.sql >/dev/null 2>&1 \
   && [ "$(st66)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb66" -c "select to_regprocedure('public.eq_notify_parent_created()') is null and not exists (select 1 from pg_trigger where tgname = 'equipment_admin_created_notice')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb66" -f db/migrations/0266_eq_admin_created_notice.sql >/dev/null 2>&1 \
   && [ "$(st66)" = "APPLIED" ]; then
  echo "ok - rollback 0266 убрал триггер и функцию, повторное применение проходит, preflight 0266 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0266 не отработал"; fail=1; fi
# 0268 (одно сообщение админам на заказ нескольких детей): на базе без неё строка 0268 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0268" '0268_eq_notify_each_family' 0268_eq_notify_each_family
# Откат 0268: возвращает тело eq_notify_each_order из 0241; повторное применение проходит.
echo "== rollback 0268 (db/ops/rollback-0268-eq-notify-each-family.sql)"
rb68="${DB}_rb68"
$PSQL -q -d postgres -c "drop database if exists $rb68" -c "create database $rb68"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb68" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb68" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0268: миграция $f не применилась"; fail=1; }; done
st68() { $PSQL -q -At -d "$rb68" -f db/ops/preflight.sql | awk -F'|' '$1 == "0268_eq_notify_each_family" {print $3}'; }
if [ "$(st68)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb68" -f db/ops/rollback-0268-eq-notify-each-family.sql >/dev/null 2>&1 \
   && [ "$(st68)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb68" -c "select to_regprocedure('public.eq_notify_each_order()') is not null and exists (select 1 from pg_trigger where tgname = 'equipment_orders_notify_each')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb68" -f db/migrations/0268_eq_notify_each_family.sql >/dev/null 2>&1 \
   && [ "$(st68)" = "APPLIED" ]; then
  echo "ok - rollback 0268 вернул тело 0241, повторное применение проходит, preflight 0268 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0268 не отработал"; fail=1; fi
# Откат 0263: тело eq_sewing_summary из 0252 (без sent, с учётом выдачи); повторное применение проходит.
echo "== rollback 0263 (db/ops/rollback-0263-eq-sewing-sent.sql)"
rb63="${DB}_rb63"
$PSQL -q -d postgres -c "drop database if exists $rb63" -c "create database $rb63"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb63" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb63" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0263: миграция $f не применилась"; fail=1; }; done
has63() { $PSQL -q -At -d "$rb63" -c "select pg_get_functiondef(to_regprocedure('public.eq_sewing_summary()')) like '%sentl%'"; }
st63() { $PSQL -q -At -d "$rb63" -f db/ops/preflight.sql | awk -F'|' '$1 == "0263_eq_sewing_sent" {print $3}'; }
if [ "$(has63)" = "t" ] && [ "$(st63)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb63" -f db/ops/rollback-0263-eq-sewing-sent.sql >/dev/null 2>&1 \
   && [ "$(has63)" = "f" ] && [ "$(st63)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb63" -c "select pg_get_functiondef(to_regprocedure('public.eq_sewing_summary()')) like '%equipment_issues%'")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb63" -f db/migrations/0263_eq_sewing_sent.sql >/dev/null 2>&1 \
   && [ "$(has63)" = "t" ] && [ "$(st63)" = "APPLIED" ]; then
  echo "ok - rollback 0263 убрал список sent, учёт выдачи (0252) остался, повторное применение проходит, preflight 0263 APPLIED/NOT_APPLIED"
else echo "not ok - rollback 0263 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb63"
preflight_partial "без 0242 и 0243" '0242_owner_income|0243_owner_income_breakdown|0267_owner_report|0269_owner_event_budget|0272_owner_directions|0275_owner_other_income|0278_owner_request_id' 0242_owner_income 0243_owner_income_breakdown 0267_owner_report 0269_owner_event_budget 0272_owner_directions 0275_owner_other_income 0278_owner_request_id
# 0243 (разрезы поступлений Owner, #269 PR-D): на базе без неё (0240 и 0242 применены) строка 0243 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0243" '0243_owner_income_breakdown' 0243_owner_income_breakdown
# 0247 (пачка 1 закрепления search_path, #951–#953): на базе без неё строка 0247 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0247" '0247_definer_batch1' 0247_definer_batch1
# 0250 (журнал расходов Owner, #269 шаг 1): на базе без неё строка 0250 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0250, 0256, 0257, 0258 и 0259" '0250_owner_expenses|0256_owner_expense_templates|0257_owner_salaries|0258_pay_rates|0259_salary_calc|0265_salary_period_close|0267_owner_report|0269_owner_event_budget|0272_owner_directions|0275_owner_other_income|0278_owner_request_id|0290_rates_by_role' 0250_owner_expenses 0256_owner_expense_templates 0257_owner_salaries 0258_pay_rates 0259_salary_calc 0265_salary_period_close 0267_owner_report 0269_owner_event_budget 0272_owner_directions 0275_owner_other_income 0278_owner_request_id 0290_rates_by_role
# 0241 (оповещения о заказах экипировки) самостоятельна: на базе без неё preflight не падает (to_regclass/to_regprocedure), строка 0241 даёт NOT_APPLIED.
preflight_partial "без 0241" '0241_eq_order_alerts' 0241_eq_order_alerts
# Откат 0241: убирает функции, триггеры, таблицу передач и колонки; повторное применение проходит без ошибок.
echo "== rollback 0241 (db/ops/rollback-0241-equipment-alerts.sql)"
rb41="${DB}_rb41"
$PSQL -q -d postgres -c "drop database if exists $rb41" -c "create database $rb41"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb41" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb41" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0241: миграция $f не применилась"; fail=1; }; done
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb41" -f db/ops/rollback-0241-equipment-alerts.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb41" -c "select to_regclass('public.equipment_sewing_batches') is null and to_regprocedure('public.eq_digest_run()') is null and to_regprocedure('public.eq_sewing_mark(uuid[],uuid)') is null and not exists (select 1 from information_schema.columns where table_schema = 'public' and column_name in ('digest_sent_at', 'sewing_batch_id')) and not exists (select 1 from pg_trigger where tgname in ('equipment_orders_notify_each', 'equipment_lines_sewing_reset'))")" = "t" ]; then
  echo "ok - rollback 0241 убрал функции, триггеры, таблицу передач и колонки"
else echo "not ok - rollback 0241 не отработал"; fail=1; fi
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb41" -f db/migrations/0241_eq_order_alerts.sql >/dev/null 2>&1 && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb41" -f db/migrations/0241_eq_order_alerts.sql >/dev/null 2>&1; then
  echo "ok - 0241 применяется после отката и повторно без ошибок"
else echo "not ok - 0241 после отката или повторно не применилась"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb41"
# 0244 (рассылка «не записанным на сбор», #602) пересоздаёт функции рассылок 0187/0190: на базе без неё функции есть со старыми телами, строка 0244 даёт NOT_APPLIED.
preflight_partial "без 0244" '0244_camp_broadcast_unregistered' 0244_camp_broadcast_unregistered
preflight_partial "без 0443" '0443_camp_chat_link' 0443_camp_chat_link
# 0244: права EXECUTE у service_role и anon на функции рассылок (ревью #955): выдача права портит состояние, REVOKE возвращает APPLIED.
preflight_0244_state() {  # $1 метка, $2 sql порчи, $3 sql возврата
  local label=$1 bad=$2 fix=$3 pdb="${DB}_pre" out st
  $PSQL -q -d postgres -c "drop database if exists $pdb" -c "create database $pdb"
  $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -f db/tests/setup_local.sql
  for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -f "$f" >/dev/null 2>&1 || { echo "not ok - preflight 0244 ($label): миграция $f не применилась"; fail=1; }; done
  st=$($PSQL -q -At -d "$pdb" -f db/ops/preflight.sql 2>&1 | awk -F'|' '$1 == "0244_camp_broadcast_unregistered" {print $3}')
  [ "$st" = "APPLIED" ] || { echo "not ok - preflight 0244 ($label): до порчи ожидался APPLIED, получено '$st'"; fail=1; }
  $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -c "$bad" >/dev/null
  st=$($PSQL -q -At -d "$pdb" -f db/ops/preflight.sql 2>&1 | awk -F'|' '$1 == "0244_camp_broadcast_unregistered" {print $3}')
  if [ "$st" = "NOT_APPLIED" ]; then echo "ok - preflight 0244 ($label): право выдано, статус NOT_APPLIED"; else echo "not ok - preflight 0244 ($label): ожидался NOT_APPLIED, получено '$st'"; fail=1; fi
  $PSQL -q -v ON_ERROR_STOP=1 -d "$pdb" -c "$fix" >/dev/null
  st=$($PSQL -q -At -d "$pdb" -f db/ops/preflight.sql 2>&1 | awk -F'|' '$1 == "0244_camp_broadcast_unregistered" {print $3}')
  if [ "$st" = "APPLIED" ]; then echo "ok - preflight 0244 ($label): после REVOKE снова APPLIED"; else echo "not ok - preflight 0244 ($label): после REVOKE ожидался APPLIED, получено '$st'"; fail=1; fi
  $PSQL -q -d postgres -c "drop database if exists $pdb"
}
for fn in "camp_broadcast_check(uuid,text,text)" "camp_broadcast_audience(uuid,text,text)" "camp_broadcast_preview(uuid,text,text)" "camp_broadcast_send(uuid,text,text,integer,text)"; do
  preflight_0244_state "service_role: $fn" "grant execute on function public.$fn to service_role" "revoke execute on function public.$fn from service_role"
done
for fn in "camp_broadcast_check(uuid,text,text)" "camp_broadcast_audience(uuid,text,text)" "camp_broadcast_preview(uuid,text,text)" "camp_broadcast_send(uuid,text,text,integer,text)"; do
  preflight_0244_state "PUBLIC: $fn" "grant execute on function public.$fn to public" "revoke execute on function public.$fn from public"
done
for fn in "camp_broadcast_check(uuid,text,text)" "camp_broadcast_audience(uuid,text,text)" "camp_broadcast_preview(uuid,text,text)" "camp_broadcast_send(uuid,text,text,integer,text)"; do
  preflight_0244_state "anon: $fn" "grant execute on function public.$fn to anon" "revoke execute on function public.$fn from anon"
done
for fn in "camp_broadcast_check(uuid,text,text)" "camp_broadcast_audience(uuid,text,text)"; do
  preflight_0244_state "authenticated: $fn" "grant execute on function public.$fn to authenticated" "revoke execute on function public.$fn from authenticated"
done
# Откат 0240 (#269 PR-A): на пустом реестре убирает контур, при непустом отказывает и ничего не теряет (O14).
echo "== rollback 0240 (db/ops/rollback-0240-owner-foundation.sql)"
rbdb="${DB}_rb"
$PSQL -q -d postgres -c "drop database if exists $rbdb" -c "create database $rbdb"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do club_stack "$f" && continue; $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0240: миграция $f не применилась"; fail=1; }; done
# 0351 владеет отдельной историей внутри owner_private. Сначала безопасный откат 0351 на пустой истории.
if out240=$($PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0240-owner-foundation.sql 2>&1); then
  echo "not ok - rollback 0240 не отказал при установленной 0351"; fail=1
elif [ "${out240#*rollback 0240 refused: 0351 objects exist}" = "$out240" ]; then
  echo "not ok - rollback 0240 отказал не из-за 0351: $out240"; fail=1
elif [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.service_waiver_audit') is not null and to_regprocedure('public.owner_me()') is not null")" = "t" ]; then
  echo "ok - rollback 0240 при 0351 отказал, контур владельца и аудит закрытий на месте"
else
  echo "not ok - rollback 0240 потерял объекты до отката 0351"; fail=1
fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0406-guest-visit-waived-debt.sql >/dev/null 2>&1 || { echo "not ok - rollback 0406 перед rollback 0351 не отработал"; fail=1; }
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0351-service-waive.sql >/dev/null 2>&1 || { echo "not ok - rollback 0351 перед rollback 0240 не отработал"; fail=1; }
# Порядок отката (ревью #949): пока есть объекты 0242, rollback 0240 отказывает и ничего не удаляет; сначала rollback 0242.
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0240-owner-foundation.sql >/dev/null 2>&1; then echo "not ok - rollback 0240 не отказал при наличии объектов 0242"; fail=1
elif [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_income_summary(date,date)') is not null and to_regprocedure('public.owner_income_list(date,date,text,integer,integer)') is not null and to_regprocedure('public.owner_me()') is not null and to_regclass('owner_private.grants') is not null")" = "t" ]; then echo "ok - rollback 0240 при наличии 0242 отказал, функции 0242 и контур 0240 на месте"
else echo "not ok - rollback 0240 при наличии 0242 что-то удалил"; fail=1; fi
# Порядок отката (PR-D): пока есть объекты 0243, rollback 0242 и rollback 0240 отказывают; сначала rollback 0243.
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0242-owner-income.sql >/dev/null 2>&1; then echo "not ok - rollback 0242 не отказал при наличии объектов 0243"; fail=1
elif [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_income_breakdown(date,date,date,date)') is not null and to_regprocedure('public.owner_income_summary(date,date)') is not null")" = "t" ]; then echo "ok - rollback 0242 при наличии 0243 отказал, функции 0242 и 0243 на месте"
else echo "not ok - rollback 0242 при наличии 0243 что-то удалил"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0243-owner-income-breakdown.sql >/dev/null 2>&1 || { echo "not ok - rollback 0243 не отработал"; fail=1; }
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0242-owner-income.sql >/dev/null 2>&1 || { echo "not ok - rollback 0242 перед rollback 0240 не отработал"; fail=1; }
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0240-owner-foundation.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regnamespace('owner_private') is null and to_regprocedure('public.owner_me()') is null")" = "t" ]; then
  echo "ok - rollback 0240 на пустом реестре убрал схему и owner_me"
else echo "not ok - rollback 0240 на пустом реестре не отработал"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0240_owner_foundation.sql >/dev/null 2>&1
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -c "insert into public.clubs (id, name) values ('00000000-0000-0000-0000-000000000c39', 'c'); insert into public.users (id, telegram_id) values ('00000000-0000-0000-0000-000000000a39', 3939); insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-000000000a39', 'owner', '00000000-0000-0000-0000-000000000c39')" >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0240-owner-foundation.sql >/dev/null 2>&1; then echo "not ok - rollback 0240 не отказал при непустом реестре"; fail=1
elif [ "$($PSQL -q -At -d "$rbdb" -c "select count(*) from owner_private.grants")" = "1" ]; then echo "ok - rollback 0240 при непустом реестре отказал, строка на месте"
else echo "not ok - rollback 0240 при непустом реестре потерял данные"; fail=1; fi
# Откат 0242 (#269 PR-B): убирает только функции поступлений, реестр владельцев (0240) остаётся.
echo "== rollback 0242 (db/ops/rollback-0242-owner-income.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0240_owner_foundation.sql >/dev/null 2>&1
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0242_owner_income.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0242-owner-income.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_income_summary(date,date)') is null and to_regprocedure('public.owner_income_list(date,date,text,integer,integer)') is null and to_regprocedure('owner_private.income_guard(date,date)') is null and to_regprocedure('owner_private.income_rows(uuid[],date,date)') is null and to_regclass('owner_private.grants') is not null and to_regprocedure('public.owner_me()') is not null")" = "t" ]; then
  echo "ok - rollback 0242 убрал функции поступлений, реестр 0240 на месте"
else echo "not ok - rollback 0242 не отработал"; fail=1; fi
# Откат 0243 (#269 PR-D): убирает только функции разрезов; сводка и список 0242 и реестр 0240 остаются.
echo "== rollback 0243 (db/ops/rollback-0243-owner-income-breakdown.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0242_owner_income.sql >/dev/null 2>&1
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0243_owner_income_breakdown.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0243-owner-income-breakdown.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_income_breakdown(date,date,date,date)') is null and to_regprocedure('owner_private.income_dims(uuid[],date,date)') is null and to_regprocedure('public.owner_income_summary(date,date)') is not null and to_regprocedure('public.owner_income_list(date,date,text,integer,integer)') is not null and to_regclass('owner_private.grants') is not null")" = "t" ]; then
  echo "ok - rollback 0243 убрал функции разрезов, 0242 и реестр 0240 на месте"
else echo "not ok - rollback 0243 не отработал"; fail=1; fi
# Откат 0250: убирает функции и таблицы расходов; реестр 0240 и поступления 0242/0243 остаются; повторное применение проходит.
echo "== rollback 0250 (db/ops/rollback-0250-owner-expenses.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0250_owner_expenses.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0250-owner-expenses.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.expenses') is null and to_regclass('owner_private.expense_categories') is null and to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)') is null and to_regprocedure('owner_private.expense_club()') is null and to_regclass('owner_private.grants') is not null and to_regprocedure('public.owner_income_summary(date,date)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0250_owner_expenses.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0250_owner_expenses.sql >/dev/null 2>&1; then
  echo "ok - rollback 0250 убрал расходы, реестр 0240 и поступления на месте, повторное применение проходит"
else echo "not ok - rollback 0250 не отработал"; fail=1; fi
# 0256 (шаблоны расходов Owner, #269 шаг 1б): на базе без неё (0250 применена) строка 0256 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0256" '0256_owner_expense_templates' 0256_owner_expense_templates
# Откат 0256: убирает шаблоны и template_id, расходы 0250 остаются, сериализация расхода возвращается к виду 0250; повторное применение проходит.
echo "== rollback 0256 (db/ops/rollback-0256-owner-expense-templates.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0250_owner_expenses.sql >/dev/null 2>&1
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0256_owner_expense_templates.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0256-owner-expense-templates.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.expense_templates') is null and to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text)') is null and to_regprocedure('owner_private.expense_template_check(uuid,uuid,uuid,numeric,text,text,text)') is null and to_regclass('owner_private.expenses') is not null and to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)') is not null and not exists (select 1 from information_schema.columns where table_schema = 'owner_private' and table_name = 'expenses' and column_name = 'template_id')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0256_owner_expense_templates.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0256_owner_expense_templates.sql >/dev/null 2>&1; then
  echo "ok - rollback 0256 убрал шаблоны, журнал расходов 0250 на месте, повторное применение проходит"
else echo "not ok - rollback 0256 не отработал"; fail=1; fi
# 0257 (зарплаты Owner, #269 шаг 2, этап 2а): на базе без неё (0250 применена) строка 0257 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0257, 0258 и 0259" '0257_owner_salaries|0258_pay_rates|0259_salary_calc|0265_salary_period_close|0267_owner_report|0278_owner_request_id|0290_rates_by_role' 0257_owner_salaries 0258_pay_rates 0259_salary_calc 0265_salary_period_close 0267_owner_report 0278_owner_request_id 0290_rates_by_role
# 0258 (ставки оплаты, этап 2б-1): на базе без неё (0257 применена) строка 0258 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0258 и 0259" '0258_pay_rates|0259_salary_calc|0265_salary_period_close|0290_rates_by_role' 0258_pay_rates 0259_salary_calc 0265_salary_period_close 0290_rates_by_role
# 0259 (расчёт начислений, этап 2б-2): на базе без неё (0258 применена) строка 0259 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0259" '0259_salary_calc|0265_salary_period_close|0290_rates_by_role' 0259_salary_calc 0265_salary_period_close 0290_rates_by_role
# 0265 (закрытие зарплатного периода, этап 2в): на базе без неё (0259 применена) строка 0265 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0265" '0265_salary_period_close|0290_rates_by_role' 0265_salary_period_close 0290_rates_by_role
# 0260 (уведомления родителю о заказе экипировки, #652 этап 8) самостоятельна: на базе без неё preflight не падает, строка 0260 даёт NOT_APPLIED.
preflight_partial "без 0260" '0260_eq_parent_notify' 0260_eq_parent_notify
# 0261 (метки турниров только для выбранных матчей, #904) независима; на базе без неё строка 0261 даёт NOT_APPLIED.
preflight_partial "без 0261" '0261_match_tournaments_ids' 0261_match_tournaments_ids
# 0262 (серверный агрегат матчей родителя, #703) независима; на базе без неё строка 0262 даёт NOT_APPLIED.
preflight_partial "без 0262" '0262_parent_match_totals' 0262_parent_match_totals
# Откат 0260: убирает триггеры и функции уведомлений родителю, остальное остаётся; повторное применение проходит.
echo "== rollback 0260 (db/ops/rollback-0260-eq-parent-notify.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0260_eq_parent_notify.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0260-eq-parent-notify.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.eq_notify_parent_status()') is null and to_regprocedure('public.eq_notify_parent_event()') is null and to_regprocedure('public.eq_notify_parent_send(uuid,text,uuid,boolean)') is null and to_regprocedure('public.eq_notify_parent_enabled(uuid)') is null and to_regprocedure('public.eq_parent_orders(uuid)') is not null and to_regprocedure('public.enqueue_notification(uuid,text,text,uuid[])') is not null and not exists (select 1 from pg_trigger where tgname in ('equipment_status_notify_parent', 'equipment_events_notify_parent'))")" = t ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0260_eq_parent_notify.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0260_eq_parent_notify.sql >/dev/null 2>&1; then
  echo "ok - rollback 0260 убрал триггеры и функции уведомлений, остальное на месте, повторное применение проходит"
else echo "not ok - rollback 0260 не отработал"; fail=1; fi
# Откат 0262: убирает агрегат и индекс, повторное применение проходит.
echo "== rollback 0262 (db/ops/rollback-0262-parent-match-totals.sql)"
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0262-parent-match-totals.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.parent_match_totals()') is null and to_regclass('public.match_players_player_id_idx') is null")" = t ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0262_parent_match_totals.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.parent_match_totals()') is not null and to_regclass('public.match_players_player_id_idx') is not null")" = t ]; then
  echo "ok - rollback 0262 убрал агрегат и индекс, повторное применение проходит"
else echo "not ok - rollback 0262 не отработал"; fail=1; fi
# Откат 0257: убирает таблицы и функции зарплат, журнал расходов 0250 и шаблоны 0256 остаются; повторное применение проходит.
echo "== rollback 0257 (db/ops/rollback-0257-owner-salaries.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0257_owner_salaries.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0257-owner-salaries.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.salary_accruals') is null and to_regclass('owner_private.salary_payments') is null and to_regprocedure('public.owner_salary_summary(date,date)') is null and to_regprocedure('owner_private.salary_known(uuid)') is null and to_regclass('owner_private.expenses') is not null and to_regclass('owner_private.expense_templates') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0257_owner_salaries.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0257_owner_salaries.sql >/dev/null 2>&1; then
  echo "ok - rollback 0257 убрал зарплаты, журнал расходов и шаблоны на месте, повторное применение проходит"
else echo "not ok - rollback 0257 не отработал"; fail=1; fi
# Откат 0258: убирает ставки; зарплаты 0257 остаются; повторное применение проходит.
echo "== rollback 0258 (db/ops/rollback-0258-pay-rates.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0258_pay_rates.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0258-pay-rates.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.pay_rates') is null and to_regprocedure('public.owner_pay_rates()') is null and to_regprocedure('owner_private.pay_rate_on(uuid,text,text,date)') is null and to_regclass('owner_private.salary_accruals') is not null and to_regprocedure('public.owner_salary_summary(date,date)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0258_pay_rates.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0258_pay_rates.sql >/dev/null 2>&1; then
  echo "ok - rollback 0258 убрал ставки, зарплаты на месте, повторное применение проходит"
else echo "not ok - rollback 0258 не отработал"; fail=1; fi
# Откат 0259: убирает расчёт и колонки источника; ставки 0258 и зарплаты 0257 остаются; повторное применение проходит.
echo "== rollback 0259 (db/ops/rollback-0259-salary-calc.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0259_salary_calc.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0259-salary-calc.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_salary_calc_apply(date)') is null and to_regprocedure('public.owner_salary_calc_preview(date)') is null and to_regprocedure('owner_private.salary_calc_rows(uuid,date)') is null and not exists (select 1 from pg_attribute where attrelid = to_regclass('owner_private.salary_accruals') and attname in ('source', 'source_key', 'work_date', 'rate_amount', 'rate_valid_from') and not attisdropped) and to_regclass('owner_private.pay_rates') is not null and to_regprocedure('public.owner_salary_summary(date,date)') is not null and to_regprocedure('owner_private.salary_accrual_to_json(owner_private.salary_accruals)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0259_salary_calc.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0259_salary_calc.sql >/dev/null 2>&1; then
  echo "ok - rollback 0259 убрал расчёт, ставки и зарплаты на месте, повторное применение проходит"
else echo "not ok - rollback 0259 не отработал"; fail=1; fi
# 0264 (Поступления: абонементы за месяц): на базе без неё строка 0264 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0264" '0264_owner_income_subscriptions' 0264_owner_income_subscriptions
# Откат 0264: убирает функцию; повторное применение проходит.
echo "== rollback 0264 (db/ops/rollback-0264-owner-income-subscriptions.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0264_owner_income_subscriptions.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0264-owner-income-subscriptions.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_income_subscriptions(date)') is null and to_regprocedure('public.owner_income_summary(date,date)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0264_owner_income_subscriptions.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0264_owner_income_subscriptions.sql >/dev/null 2>&1; then
  echo "ok - rollback 0264 убрал функцию, поступления на месте, повторное применение проходит"
else echo "not ok - rollback 0264 не отработал"; fail=1; fi
# Откат 0265: убирает закрытие периода и снимки; начисления, ставки и зарплаты остаются; функции начисления возвращаются к прежним версиям; повторное применение проходит.
echo "== rollback 0265 (db/ops/rollback-0265-salary-period-close.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0259_salary_calc.sql >/dev/null 2>&1
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0265_salary_period_close.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0265-salary-period-close.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.salary_period_closes') is null and to_regprocedure('public.owner_salary_close(date,boolean)') is null and to_regprocedure('owner_private.salary_period_open(uuid,date)') is null and to_regclass('owner_private.salary_accruals') is not null and to_regprocedure('public.owner_salary_calc_apply(date)') is not null and position('salary_period_open' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_salary_calc_apply(date)'))) = 0 and position('salary_period_open' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text)'))) = 0 and position('salary_period_open' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_salary_accrual_void(uuid,text)'))) = 0")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0265_salary_period_close.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0265_salary_period_close.sql >/dev/null 2>&1; then
  echo "ok - rollback 0265 убрал закрытие периода, начисления на месте, повторное применение проходит"
else echo "not ok - rollback 0265 не отработал"; fail=1; fi
# 0267 (отчёт владельца): на базе без неё строка 0267 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0267" '0267_owner_report' 0267_owner_report
# Откат 0267: убирает отчёт и отметку полноты; остальное остаётся; повторное применение проходит.
echo "== rollback 0267 (db/ops/rollback-0267-owner-report.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0267_owner_report.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0267-owner-report.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.report_sources') is null and to_regprocedure('public.owner_report_summary(date,date)') is null and to_regprocedure('public.owner_report_set_complete(boolean)') is null and to_regprocedure('public.owner_expense_summary(date,date)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0267_owner_report.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0267_owner_report.sql >/dev/null 2>&1; then
  echo "ok - rollback 0267 убрал отчёт, расходы на месте, повторное применение проходит"
else echo "not ok - rollback 0267 не отработал"; fail=1; fi
# 0269 (бюджет мероприятий): на базе без неё строка 0269 даёт NOT_APPLIED и preflight не падает.
# 0275 (прочие поступления) ссылается на строки бюджета 0269: при пропуске 0269 пропускается и 0275.
preflight_partial "без 0269" '0269_owner_event_budget|0275_owner_other_income|0278_owner_request_id' 0269_owner_event_budget 0275_owner_other_income 0278_owner_request_id
# Откат 0269: убирает бюджеты и привязки; расходы журнала остаются; повторное применение проходит.
echo "== rollback 0269 (db/ops/rollback-0269-owner-event-budget.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0269_owner_event_budget.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0269-owner-event-budget.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regclass('owner_private.event_budget_lines') is null and to_regclass('owner_private.expense_targets') is null and to_regprocedure('public.owner_event_budget(text,uuid)') is null and to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)') is not null and to_regclass('owner_private.expenses') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0269_owner_event_budget.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0269_owner_event_budget.sql >/dev/null 2>&1; then
  echo "ok - rollback 0269 убрал бюджеты, расходы на месте, повторное применение проходит"
else echo "not ok - rollback 0269 не отработал"; fail=1; fi
# 0272 (результат по направлениям): на базе без неё строка 0272 даёт NOT_APPLIED и preflight не падает.
# 0275 пересоздаёт owner_direction_report: при пропуске 0272 пропускается и 0275.
preflight_partial "без 0272" '0272_owner_directions|0275_owner_other_income|0278_owner_request_id' 0272_owner_directions 0275_owner_other_income 0278_owner_request_id
# Откат 0272: убирает RPC; остальное остаётся; повторное применение проходит.
echo "== rollback 0272 (db/ops/rollback-0272-owner-directions.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0272_owner_directions.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0272-owner-directions.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_direction_report(date,date)') is null and to_regprocedure('public.owner_report_summary(date,date)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0272_owner_directions.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0272_owner_directions.sql >/dev/null 2>&1; then
  echo "ok - rollback 0272 убрал отчёт, остальное на месте, повторное применение проходит"
else echo "not ok - rollback 0272 не отработал"; fail=1; fi
# 0275 (прочие поступления): на базе без неё строка 0275 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0275" '0275_owner_other_income|0278_owner_request_id' 0275_owner_other_income 0278_owner_request_id
# Откат 0275: убирает таблицу и RPC, возвращает функции отчётов; повторное применение проходит.
echo "== rollback 0275 (db/ops/rollback-0275-owner-other-income.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0275_owner_other_income.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0275-owner-other-income.sql >/dev/null 2>&1 \
   && [ "$($PSQL -At -d "$rbdb" -c "select to_regclass('owner_private.other_income') is null and to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)') is null and to_regprocedure('public.owner_report_summary(date,date)') is not null and pg_get_functiondef(to_regprocedure('public.owner_report_summary(date,date)')) not like '%other_income%'")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0275_owner_other_income.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0275_owner_other_income.sql >/dev/null 2>&1; then
  echo "ok - rollback 0275 убрал таблицу и RPC, отчёты вернулись, повторное применение проходит"
else echo "not ok - rollback 0275 не отработал"; fail=1; fi
# 0277 (Поступления: занятия по месяцу занятия): на базе без неё строка 0277 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0277" '0277_owner_income_services' 0277_owner_income_services
# Откат 0277: убирает функцию; повторное применение проходит.
echo "== rollback 0277 (db/ops/rollback-0277-owner-income-services.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0277_owner_income_services.sql >/dev/null 2>&1
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0277-owner-income-services.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.owner_income_services(date)') is null and to_regprocedure('public.owner_income_subscriptions(date)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0277_owner_income_services.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0277_owner_income_services.sql >/dev/null 2>&1; then
  echo "ok - rollback 0277 убрал функцию, абонементы на месте, повторное применение проходит"
else echo "not ok - rollback 0277 не отработал"; fail=1; fi
# 0280 (изменение времени тренировки на день): на базе без неё (и без зависящей от неё 0396) строки дают NOT_APPLIED и preflight не падает.
preflight_partial "без 0280" '0280_schedule_day_change|0310_parent_calendar_cancelled_slot|0356_coach_today_club_match|0318_coach_today|0353_parent_calendar_invited_matches|0390_training_absences|0396_schedule_holiday|0427_schedule_holiday_speed|0422_session_moved_unscheduled|0397_quarter_summary|0432_coach_today_club|0452_coach_notify' 0280_schedule_day_change 0318_coach_today 0356_coach_today_club_match 0396_schedule_holiday 0427_schedule_holiday_speed 0432_coach_today_club
# 0427 (каникулы для большого филиала): на базе с 0396, но без нее строка NOT_APPLIED.
preflight_partial "без 0427" '0427_schedule_holiday_speed' 0427_schedule_holiday_speed
preflight_partial "без 0444" '0444_owner_subscription_groups' 0444_owner_subscription_groups
# 0439 (цена на период): без нее строка NOT_APPLIED.
preflight_partial "без 0439" '0439_price_period' 0439_price_period
# 0440 (каникулы индивидуальных и вратарских): без нее строка NOT_APPLIED.
preflight_partial "без 0440" '0440_individual_holiday' 0440_individual_holiday
# 0448 (#911, неделя тренера): без нее строка NOT_APPLIED; откат убирает только функцию, повторное применение проходит.
preflight_partial "без 0448" '0448_coach_week' 0448_coach_week
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0448-coach-week.sql >/dev/null 2>&1 \
   && [[ "$($PSQL -qAt -d "$DB" -c "select to_regprocedure('public.coach_week(uuid,boolean)') is null")" == t ]] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0448_coach_week.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0448_coach_week.sql >/dev/null 2>&1; then
  echo "ok - rollback 0448 убрал coach_week, повторное применение проходит"
else echo "not ok - rollback 0448 не отработал"; fail=1; fi
# 0452 (#911, сообщения тренерам): без нее строка NOT_APPLIED; откат убирает триггеры и свои ключи настроек, прежние ключи остаются.
preflight_partial "без 0452" '0452_coach_notify' 0452_coach_notify
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0452-coach-notify.sql >/dev/null 2>&1 \
   && [[ "$($PSQL -qAt -d "$DB" -c "select not exists (select 1 from pg_trigger where tgname like 'coach\_notify%') and to_regclass('public.coach_notice_events') is null and not public.club_setting_history_key('coach.notify_changes') and public.club_setting_history_key('equipment.parent_order')")" == t ]] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0452_coach_notify.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0452_coach_notify.sql >/dev/null 2>&1 \
   && [[ "$($PSQL -qAt -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0452_coach_notify" {print $3}')" == APPLIED ]]; then
  echo "ok - rollback 0452 убрал сообщения тренерам, повторное применение проходит"
else echo "not ok - rollback 0452 не отработал"; fail=1; fi
# 0458 и 0459 (#911, заработок тренера и заметки об игроке): без них строки NOT_APPLIED; откат убирает только свое.
preflight_partial "без 0459" '0459_coach_earnings' 0459_coach_earnings
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0459-coach-earnings.sql >/dev/null 2>&1 \
   && [[ "$($PSQL -qAt -d "$DB" -c "select to_regclass('public.coach_earnings_access') is null and to_regprocedure('public.coach_earnings(date)') is null and to_regclass('owner_private.salary_accruals') is not null")" == t ]] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0459_coach_earnings.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0459_coach_earnings.sql >/dev/null 2>&1 \
   && [[ "$($PSQL -qAt -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0459_coach_earnings" {print $3}')" == APPLIED ]]; then
  echo "ok - rollback 0459 закрыл заработок, начисления на месте, повторное применение проходит"
else echo "not ok - rollback 0459 не отработал"; fail=1; fi
preflight_partial "без 0458" '0458_player_notes' 0458_player_notes
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0458-player-notes.sql >/dev/null 2>&1 \
   && [[ "$($PSQL -qAt -d "$DB" -c "select to_regclass('public.player_notes') is null and to_regprocedure('public.player_notes_club(uuid,uuid)') is null and to_regclass('public.player_month_notes') is not null")" == t ]] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0458_player_notes.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0458_player_notes.sql >/dev/null 2>&1 \
   && [[ "$($PSQL -qAt -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0458_player_notes" {print $3}')" == APPLIED ]]; then
  echo "ok - rollback 0458 убрал заметки, повторное применение проходит"
else echo "not ok - rollback 0458 не отработал"; fail=1; fi
preflight_partial "без 0310" '0310_parent_calendar_cancelled_slot|0353_parent_calendar_invited_matches|0422_session_moved_unscheduled|0432_coach_today_club|0452_coach_notify' 0310_parent_calendar_cancelled_slot 0432_coach_today_club
# 0364 (перевод игрока в другую группу): на базе без неё строка 0364 даёт NOT_APPLIED, preflight не падает.
# 0401 дополняет тело player_transfer_group из 0364: без 0364 ее тоже нет; без одной 0401 строка 0364 остается APPLIED.
preflight_partial "без 0364 и 0401" '0364_player_transfer_group|0401_transfer_next_month_subscription' 0364_player_transfer_group 0401_transfer_next_month_subscription
preflight_partial "без 0401" '0401_transfer_next_month_subscription' 0401_transfer_next_month_subscription
# 0386 (#910, имена тренеров в учете): на базе без неё строка NOT_APPLIED, preflight не падает; откат возвращает tl_add/tl_confirm из 0300 и не трогает журнал.
preflight_partial "без 0386" '0386_trainer_log_names|0393_coach_history|0452_coach_notify' 0386_trainer_log_names 0393_coach_history
echo "== rollback 0386 (db/ops/rollback-0386-trainer-log-names.sql)"
rb386="${DB}_rb386"
$PSQL -q -d postgres -c "drop database if exists $rb386" -c "create database $rb386"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb386" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  [[ "$f" == */0386_* || "$f" == */0429_* || "$f" == */0430_* || "$f" == */046[123]_* || "$f" == */0439_* || "$f" == */0440_* || "$f" == */0491_* ]] && continue # 0430, 0439 и 0440 требуют 0429; 0429 меняет пояс в tl_add и tl_confirm, откат возвращает точные прежние тела
  [[ "$f" == */0393_* || "$f" == */0452_* ]] && continue  # зависят от 0386
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb386" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0386: миграция $f не применилась"; fail=1; }
done
q385="select md5(string_agg(p.oid::regprocedure::text || pg_get_functiondef(p.oid) || coalesce(p.proacl::text, ''), '' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'"
before385=$($PSQL -q -At -d "$rb386" -c "$q385")
# в журнале уже есть дубль и имя, совпадающее с карточкой: миграция обязана примениться и ничего в журнале не менять (Р20, Р2)
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb386" >/dev/null 2>&1 <<'SQL385'
insert into clubs(id,name) values ('38500000-0000-0000-0000-0000000000f1','К');
insert into training_log(club_id,external_id,held_on,coach,group_label,kind,starts_at,held) values
 ('38500000-0000-0000-0000-0000000000f1','a','2026-10-01','Дима','U9','Групповая','17:00',true),
 ('38500000-0000-0000-0000-0000000000f1','b','2026-10-01','Дима','U9','Групповая','17:00',true);
insert into trainers(club_id,display_name) values ('38500000-0000-0000-0000-0000000000f1','Дима'),('38500000-0000-0000-0000-0000000000f1','Новый');
create table t385 as select * from training_log;
SQL385
then :; else echo "not ok - rollback 0386: данные для проверки не созданы"; fail=1; fi
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb386" -f db/migrations/0386_trainer_log_names.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb386" -c "select (select string_agg(display_name || '=' || coalesce(log_name, '-'), ',' order by display_name) from trainers) || (select count(*) from (table training_log except table t385) x)")" = "Дима=-,Новый=Новый0" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb386" -f db/ops/rollback-0386-trainer-log-names.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb386" -c "$q385")" = "$before385" ] \
   && [ "$($PSQL -q -At -d "$rb386" -c "select (select count(*) from training_log) || (select count(*) from (table training_log except table t385) x)::text || (select count(*) from trainers)")" = "202" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb386" -f db/migrations/0386_trainer_log_names.sql >/dev/null 2>&1; then
  echo "ok - 0386 применяется при дублях в журнале; откат вернул все функции байт в байт, журнал и карточки целы; повторное применение проходит"
else echo "not ok - rollback 0386 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb386"
# После повторной 0393 применяется и 0429 (она повторяемая): в 0393 постоянный пояс.
# 0393 (#911, «Моя история» тренера): без неё строка NOT_APPLIED, preflight не падает; откат убирает одну функцию.
preflight_partial "без 0393" '0393_coach_history' 0393_coach_history
fn393="select md5(string_agg(p.oid::regprocedure::text || pg_get_functiondef(p.oid) || coalesce(p.proacl::text, ''), '' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'"
all393=$($PSQL -q -At -d "$DB" -c "$fn393")
rest393=$($PSQL -q -At -d "$DB" -c "$fn393 and p.proname <> 'coach_history'")
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0393-coach-history.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$DB" -c "$fn393")" = "$rest393" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0393_coach_history.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0429_club_time_zone.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$DB" -c "$fn393")" = "$all393" ]; then
  echo "ok - откат 0393 убирает только coach_history; повторное применение возвращает её с теми же правами"
else echo "not ok - rollback 0393 не отработал"; fail=1; fi
# 0431 (#1437) и 0432 (#1445, #1365): без них строки NOT_APPLIED; откат возвращает прежние функции байт в байт.
preflight_partial "без 0431 и 0432" '0431_guest_visit_zero_amount|0432_coach_today_club' 0431_guest_visit_zero_amount 0432_coach_today_club
st432() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1=="0432_coach_today_club" {print $3}'; }
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c 'grant execute on function public.coach_today_club(uuid,text) to service_role' || fail=1
if [ "$(st432)" = UNKNOWN ] && ! $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0432-coach-today-club.sql >/dev/null 2>&1; then
  echo "ok - 0432 drift is UNKNOWN and rollback refused"
else echo "not ok - 0432 drift accepted"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c 'revoke execute on function public.coach_today_club(uuid,text) from service_role' || fail=1
[ "$(st432)" = APPLIED ] || { echo "not ok - 0432 ACL undo did not restore APPLIED"; fail=1; }
all431=$($PSQL -q -At -d "$DB" -c "$fn393")
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0432-coach-today-club.sql -f db/ops/rollback-0431-guest-visit-zero-amount.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | grep -cE '^043[12]_.*\|NOT_APPLIED\|')" = 2 ] \
   && [ "$($PSQL -q -At -d "$DB" -c "$fn393")" != "$all431" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0431_guest_visit_zero_amount.sql -f db/migrations/0431_guest_visit_zero_amount.sql -f db/migrations/0432_coach_today_club.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$DB" -c "$fn393")" = "$all431" ]; then
  echo "ok - откат 0431 и 0432 дает NOT_APPLIED; повторное применение возвращает те же функции и права"
else echo "not ok - rollback 0431 и 0432 не отработал"; fail=1; fi
# 0353 (календарь родителя: только приглашённые матчи): без неё строка 0353 даёт NOT_APPLIED, preflight не падает.
preflight_partial "без 0353" '0353_parent_calendar_invited_matches|0422_session_moved_unscheduled|0432_coach_today_club|0452_coach_notify' 0353_parent_calendar_invited_matches 0422_session_moved_unscheduled 0432_coach_today_club
# Откат 0353: возвращает parent_calendar из 0310 (матчи по команде); повторное применение проходит.
echo "== rollback 0353 (db/ops/rollback-0353-parent-calendar-invited-matches.sql)"
rb353="${DB}_rb353"
$PSQL -q -d postgres -c "drop database if exists $rb353" -c "create database $rb353"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb353" -f db/tests/setup_local.sql
# без 0429: она меняет пояс в parent_calendar, и сверка точного тела не сойдется
for f in db/migrations/*.sql; do [[ "$f" == */0422_* || "$f" == */047[45]_* || "$f" == */0429_* || "$f" == */0430_* || "$f" == */046[123]_* || "$f" == */0432_* || "$f" == */0439_* || "$f" == */0440_* || "$f" == */0491_* || "$f" == */0435_* || "$f" == */0436_* || "$f" == */0452_* ]] && continue; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb353" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0353: миграция $f не применилась"; fail=1; }; done
st353() { $PSQL -q -At -d "$rb353" -f db/ops/preflight.sql | awk -F'|' '$1 == "0353_parent_calendar_invited_matches" {print $3}'; }
if [ "$(st353)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb353" -f db/ops/rollback-0353-parent-calendar-invited-matches.sql >/dev/null 2>&1 \
   && [ "$(st353)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -At -d "$rb353" -c "select position('m.team = player_group_name' in prosrc) > 0 and position('#1019' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.parent_calendar(uuid,date,date)')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb353" -f db/migrations/0353_parent_calendar_invited_matches.sql >/dev/null 2>&1 \
   && [ "$(st353)" = "APPLIED" ]; then
  echo "ok - rollback 0353 вернул parent_calendar из 0310, повторное применение проходит"
else echo "not ok - rollback 0353 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb353"
preflight_partial "без 0283" '0283_player_card_link_theme|0389_player_card_link_photo|0449_player_photo_mask' 0283_player_card_link_theme 0389_player_card_link_photo 0449_player_photo_mask
# Откат 0280: возвращает open_session и parent_calendar к прежним телам, убирает таблицы и функции; повторное применение проходит.
echo "== rollback 0280 (db/ops/rollback-0280-schedule-day-change.sql)"
rb80="${DB}_rb80"
$PSQL -q -d postgres -c "drop database if exists $rb80" -c "create database $rb80"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb80" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do [[ "$f" == */0422_* || "$f" == */047[45]_* || "$f" == */0432_* || "$f" == */0435_* || "$f" == */0436_* || "$f" == */0452_* ]] && continue; $PSQL -q -v ON_ERROR_STOP=1 -d "$rb80" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0280: миграция $f не применилась"; fail=1; }; done
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb80" -f db/ops/rollback-0280-schedule-day-change.sql >/dev/null 2>&1 \
   && [ "$($PSQL -At -d "$rb80" -c "select to_regclass('public.schedule_day_changes') is null and to_regprocedure('public.schedule_day_change_set(uuid,date,uuid,time,time,text,boolean,text,boolean)') is null and pg_get_functiondef(to_regprocedure('public.open_session(uuid,date)')) not like '%schedule_day_changes%' and pg_get_functiondef(to_regprocedure('public.parent_calendar(uuid,date,date)')) not like '%schedule_day_changes%' and pg_get_functiondef(to_regprocedure('public.parent_calendar(uuid,date,date)')) like '%parent_access_ok%'")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb80" -f db/migrations/0280_schedule_day_change.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb80" -f db/migrations/0280_schedule_day_change.sql >/dev/null 2>&1; then
  echo "ok - rollback 0280 убрал таблицы и функции, open_session и parent_calendar вернулись, повторное применение проходит"
else echo "not ok - rollback 0280 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb80"
# 0281 (убрать из заявки при нулевом итоге оплат): на базе без неё строка 0281 даёт NOT_APPLIED и preflight не падает.
preflight_partial "без 0281" '0281_event_roster_remove_cancelled' 0281_event_roster_remove_cancelled
# Откат 0281: возвращает тело event_roster_remove из 0076, убирает триггер и ссылки; повторное применение проходит.
echo "== rollback 0281 (db/ops/rollback-0281-event-roster-remove-cancelled.sql)"
rb81="${DB}_rb81"
$PSQL -q -d postgres -c "drop database if exists $rb81" -c "create database $rb81"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb81" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$rb81" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0281: миграция $f не применилась"; fail=1; }; done
st81() { $PSQL -q -At -d "$rb81" -f db/ops/preflight.sql | awk -F'|' '$1 == "0281_event_roster_remove_cancelled" {print $3}'; }
if [ "$(st81)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb81" -f db/ops/rollback-0281-event-roster-remove-cancelled.sql >/dev/null 2>&1 \
   && [ "$(st81)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb81" -c "select count(*) from pg_proc where proname = 'event_roster_remove' and prosrc like '%<> 0%'")" = "0" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb81" -f db/migrations/0281_event_roster_remove_cancelled.sql >/dev/null 2>&1 \
   && [ "$(st81)" = "APPLIED" ]; then
  echo "ok - rollback 0281 вернул прежнее тело и ссылки, повторное применение проходит, preflight 0281 APPLIED/NOT_APPLIED/APPLIED"
else echo "not ok - rollback 0281 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb81"
preflight_partial "без 0282" '0282_fee_pay_request_id' 0282_fee_pay_request_id
preflight_partial "без 0340" '0340_player_lifecycle' 0340_player_lifecycle
# 0362 строится на паспорте 0359–0361 (bot_username, club_profile_save), поэтому на базе без них пропускается вместе с ними.
preflight_partial "без 0359, 0360, 0361 и 0362" '0359_club_profile|0360_club_profile_short_logo|0361_club_profile_bot|0362_club_invite_login|0388_club_photos_guest_read' 0359_club_profile 0360_club_profile_short_logo 0361_club_profile_bot 0362_club_invite_login 0388_club_photos_guest_read
preflight_partial "без 0360, 0361 и 0362" '0360_club_profile_short_logo|0361_club_profile_bot|0362_club_invite_login|0388_club_photos_guest_read' 0360_club_profile_short_logo 0361_club_profile_bot 0362_club_invite_login 0388_club_photos_guest_read
preflight_partial "без 0361 и 0362" '0361_club_profile_bot|0362_club_invite_login|0388_club_photos_guest_read' 0361_club_profile_bot 0362_club_invite_login 0388_club_photos_guest_read
preflight_partial "без 0362" '0362_club_invite_login' 0362_club_invite_login
preflight_partial "без 0362 и 0363" '0362_club_invite_login|0363_club_isolation_base' 0362_club_invite_login 0363_club_isolation_base
preflight_partial "без 0363" '0363_club_isolation_base' 0363_club_isolation_base
preflight_partial "без 0363 и 0367" '0363_club_isolation_base|0367_club_isolation_matches' 0363_club_isolation_base 0367_club_isolation_matches
preflight_partial "без 0367" '0367_club_isolation_matches' 0367_club_isolation_matches
preflight_partial "без 0363, 0367 и 0368" '0363_club_isolation_base|0367_club_isolation_matches|0368_club_isolation_camps' 0363_club_isolation_base 0367_club_isolation_matches 0368_club_isolation_camps
preflight_partial "без 0368" '0368_club_isolation_camps' 0368_club_isolation_camps
preflight_partial "без 0368 и 0376" '0368_club_isolation_camps|0376_club_isolation_equipment' 0368_club_isolation_camps 0376_club_isolation_equipment
preflight_partial "без 0376" '0376_club_isolation_equipment' 0376_club_isolation_equipment
# 0377 использует assert_my_club из 0376, поэтому на базе без 0376 пропускается вместе с ней.
preflight_partial "без 0376 и 0377" '0376_club_isolation_equipment|0377_club_isolation_events' 0376_club_isolation_equipment 0377_club_isolation_events
preflight_partial "без 0377" '0377_club_isolation_events' 0377_club_isolation_events
preflight_partial "без 0377, 0378 и 0379" '0377_club_isolation_events|0378_club_isolation_sessions|0379_club_isolation_payments|0422_session_moved_unscheduled|0432_coach_today_club|0452_coach_notify' 0377_club_isolation_events 0378_club_isolation_sessions 0379_club_isolation_payments 0432_coach_today_club
preflight_partial "без 0378 и 0379" '0378_club_isolation_sessions|0379_club_isolation_payments|0422_session_moved_unscheduled|0432_coach_today_club|0452_coach_notify' 0378_club_isolation_sessions 0379_club_isolation_payments 0432_coach_today_club
preflight_partial "без 0379 и 0380" '0379_club_isolation_payments|0380_club_isolation_players|0422_session_moved_unscheduled|0432_coach_today_club|0452_coach_notify' 0379_club_isolation_payments 0380_club_isolation_players 0432_coach_today_club
preflight_partial "без 0380 и 0381" '0380_club_isolation_players|0381_club_isolation_single|0422_session_moved_unscheduled|0388_club_photos_guest_read|0432_coach_today_club|0452_coach_notify' 0380_club_isolation_players 0381_club_isolation_single 0388_club_photos_guest_read 0432_coach_today_club
preflight_partial "без 0381 и 0382" '0381_club_isolation_single|0382_club_isolation_points|0388_club_photos_guest_read' 0381_club_isolation_single 0382_club_isolation_points 0388_club_photos_guest_read
preflight_partial "без 0382 и 0383" '0382_club_isolation_points|0383_club_isolation_points_check' 0382_club_isolation_points 0383_club_isolation_points_check
preflight_partial "без 0382" '0382_club_isolation_points' 0382_club_isolation_points
preflight_partial "без 0383 и 0384" '0383_club_isolation_points_check|0384_club_isolation_notify' 0383_club_isolation_points_check 0384_club_isolation_notify
preflight_partial "без 0383" '0383_club_isolation_points_check' 0383_club_isolation_points_check
preflight_partial "без 0384" '0384_club_isolation_notify' 0384_club_isolation_notify
preflight_partial "без 0384 и 0387" '0384_club_isolation_notify|0387_second_club_launch' 0384_club_isolation_notify 0387_second_club_launch
preflight_partial "без 0387" '0387_second_club_launch' 0387_second_club_launch
# Откат 0282 (#877): убирает новые функции и таблицу ключей, старые match_pay/event_pay на месте; повторное применение проходит.
echo "== rollback 0282 (db/ops/rollback-0282-fee-pay-request-id.sql)"
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0282_fee_pay_request_id.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0282-fee-pay-request-id.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.match_pay_req(uuid,uuid,uuid[],numeric,date,text,text)') is null and to_regclass('public.fee_pay_requests') is null and to_regprocedure('public.match_pay(uuid,uuid[],numeric,date,text,text)') is not null and to_regprocedure('public.event_pay(uuid,uuid[],numeric,date,text,text)') is not null")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0282_fee_pay_request_id.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0282_fee_pay_request_id.sql >/dev/null 2>&1; then
  echo "ok - rollback 0282 убрал ключи оплат взносов, старые функции на месте, повторное применение проходит"
else echo "not ok - rollback 0282 не отработал"; fail=1; fi
# Откат 0340 (#707): прежний ответ my_children с защитой 0334; итоговый статус снова APPLIED.
echo "== rollback 0340 (db/ops/rollback-0340-player-lifecycle.sql)"
st340() { $PSQL -q -At -d "$rbdb" -f db/ops/preflight.sql | awk -F'|' '$1 == "0340_player_lifecycle" {print $3}'; }
my_children_no_service() {
  [ "$($PSQL -q -At -d "$rbdb" -c "select not has_function_privilege('service_role', 'public.my_children()', 'execute')")" = "t" ]
}
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0340_player_lifecycle.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0340-player-lifecycle.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rbdb" -c "select to_regprocedure('public.player_exit_preview(uuid)') is null and not exists (select 1 from pg_trigger where tgname in ('players_status_guard', 'match_invitations_former_guard')) and pg_get_function_result('public.my_children()'::regprocedure) = 'TABLE(player_id uuid, full_name text, group_id uuid, group_name text)' and (select prosecdef and proconfig = array['search_path=\"\"'] and position('public.parent_access_ok(g.user_id, g.player_id)' in prosrc) > 0 from pg_proc where oid = 'public.my_children()'::regprocedure) and (select prosecdef and proconfig = array['search_path=\"\"'] and position('where id = p and club_id = club' in prosrc) > 0 from pg_proc where oid = 'public.player_set_status(uuid,text,date,date,text)'::regprocedure) and has_function_privilege('authenticated', 'public.my_children()', 'execute') and not has_function_privilege('anon', 'public.my_children()', 'execute')")" = "t" ] \
   && my_children_no_service \
   && [ "$(st340)" = "NOT_APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0340_player_lifecycle.sql >/dev/null 2>&1 \
   && [ "$(st340)" = "APPLIED" ]; then
  echo "ok - rollback 0340 вернул безопасную версию my_children без статуса; повторное применение даёт APPLIED"
else echo "not ok - rollback 0340 не отработал"; fail=1; fi

# Перед 0340 в Supabase может сохраниться обычный EXECUTE service_role от default ACL 0215.
# С GRANT OPTION или на уже обновлённом контракте не принимаем неожиданный доступ.
rapply340() { $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/migrations/0340_player_lifecycle.sql 2>&1; }
racl340() { $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -c "$1"; }
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rbdb" -f db/ops/rollback-0340-player-lifecycle.sql >/dev/null 2>&1 \
   && racl340 "grant execute on function public.my_children() to service_role with grant option" \
   && ! bad340=$(rapply340) && [[ "$bad340" == *'0340 requires the canonical hardened my_children'* ]] \
   && [ "$(st340)" = "NOT_APPLIED" ] \
   && racl340 "revoke grant option for execute on function public.my_children() from service_role" \
   && rapply340 >/dev/null && [ "$(st340)" = "APPLIED" ] && my_children_no_service \
   && racl340 "grant execute on function public.my_children() to service_role" \
   && ! bad340=$(rapply340) && [[ "$bad340" == *'0340 requires the canonical hardened my_children'* ]] \
   && [ "$(st340)" = "NOT_APPLIED" ] \
   && racl340 "revoke execute on function public.my_children() from service_role" \
   && [ "$(st340)" = "APPLIED" ] && my_children_no_service; then
  echo "ok - 0340 принимает только известный ACL 0334 и убирает service_role при обновлении"
else echo "not ok - 0340: не удалось проверить совместимость и безопасный отказ по ACL"; fail=1; fi
# Откат 0247 (#951–#953, пачка 1): конфигурация search_path всех 26 функций до 0247 фиксируется, после отката совпадает точно; повторное применение даёт пустой путь у всех 26.
echo "== rollback 0247 (db/ops/rollback-0247-definer-batch1.sql)"
rb47="${DB}_rb47"
q47="select string_agg(p.oid::regprocedure::text || '=' || coalesce(array_to_string(p.proconfig, ','), '-'), E'\\n' order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible')"
n47="select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=\"\"']"
$PSQL -q -d postgres -c "drop database if exists $rb47" -c "create database $rb47"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb47" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  case "$f" in *0247_definer_batch1.sql|*0410_payment_method_cash_guard.sql) continue;; esac
  club_stack "$f" && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb47" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0247: миграция $f не применилась"; fail=1; }
done
before47=$($PSQL -q -At -d "$rb47" -c "$q47")
if [ "$($PSQL -q -At -d "$rb47" -c "$n47")" = "0" ] && [ "$(printf '%s\n' "$before47" | wc -l)" = "26" ]; then echo "ok - до 0247 ни одна из 26 функций не на пустом search_path (снимок 26 конфигураций)"; else echo "not ok - до 0247 состояние 26 функций неожиданное"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb47" -f db/migrations/0247_definer_batch1.sql >/dev/null 2>&1 || { echo "not ok - 0247 не применилась"; fail=1; }
if [ "$($PSQL -q -At -d "$rb47" -c "$n47")" = "26" ]; then echo "ok - после 0247 у всех 26 функций search_path пустой"; else echo "not ok - после 0247 не у всех 26 пустой search_path"; fail=1; fi
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb47" -f db/ops/rollback-0247-definer-batch1.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb47" -c "$q47")" = "$before47" ]; then
  echo "ok - rollback 0247 вернул точную прежнюю конфигурацию всех 26 функций"
else echo "not ok - rollback 0247 не вернул прежнюю конфигурацию 26 функций"; fail=1; fi
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb47" -f db/migrations/0247_definer_batch1.sql >/dev/null 2>&1 && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb47" -f db/migrations/0247_definer_batch1.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb47" -c "$n47")" = "26" ]; then
  echo "ok - 0247 применяется после отката и повторно; у всех 26 снова пустой search_path"
else echo "not ok - 0247 после отката или повторно не применилась"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb47"
$PSQL -q -d postgres -c "drop database if exists $rbdb"
# TECH-01 (#941): preflight и postcheck сами ловят любую лишнюю привилегию на контуре Owner (схема, таблица, колонки, функции; PUBLIC, anon, authenticated, service_role).
echo "== preflight/postcheck 0240: выдача запрещённой привилегии даёт NOT APPLIED / ok=f"
acldb="${DB}_acl"
$PSQL -q -d postgres -c "drop database if exists $acldb" -c "create database $acldb"
$PSQL -q -v ON_ERROR_STOP=1 -d "$acldb" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$acldb" -f "$f" >/dev/null 2>&1 || { echo "not ok - acl 0240: миграция $f не применилась"; fail=1; }; done
acl_status() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$acldb" -f db/ops/preflight.sql | awk -F'|' '$1 == "0240_owner_foundation" {print $3}'; }
acl_post() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$acldb" -f db/ops/postcheck.sql | awk -F'|' '$1 ~ /^ACL контура owner_private/ || $1 ~ /^owner_me\(\): EXECUTE/ {n++; if ($5 != "t") bad = 1} END {print (n == 2 && !bad) ? "t" : "f"}'; }
[ "$(acl_status)" = "APPLIED" ] && [ "$(acl_post)" = "t" ] && echo "ok - 0240: чистая база: preflight APPLIED, postcheck ACL ok" || { echo "not ok - 0240: чистая база не APPLIED/ok ($(acl_status)/$(acl_post))"; fail=1; }
while IFS='|' read -r bad good; do
  [ -z "$bad" ] && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$acldb" -c "$bad" >/dev/null 2>&1 || { echo "not ok - 0240: не удалось смоделировать: $bad"; fail=1; continue; }
  st=$(acl_status); pc=$(acl_post)
  if [ "$st" = "NOT_APPLIED" ] && { [ "$pc" = "f" ] || [ -z "$pc" ]; }; then echo "ok - 0240: «$bad» даёт NOT_APPLIED и ok=f"; else echo "not ok - 0240: «$bad» не замечено (preflight=$st, postcheck=$pc)"; fail=1; fi
  $PSQL -q -v ON_ERROR_STOP=1 -d "$acldb" -c "$good" >/dev/null 2>&1 || { echo "not ok - 0240: не удалось откатить: $good"; fail=1; }
done <<'ACLCASES'
grant usage on schema owner_private to public|revoke usage on schema owner_private from public
grant create on schema owner_private to anon|revoke create on schema owner_private from anon
grant usage on schema owner_private to authenticated|revoke usage on schema owner_private from authenticated
grant usage on schema owner_private to service_role|revoke usage on schema owner_private from service_role
grant select on owner_private.grants to anon|revoke select on owner_private.grants from anon
grant insert on owner_private.grants to authenticated|revoke insert on owner_private.grants from authenticated
grant update on owner_private.grants to service_role|revoke update on owner_private.grants from service_role
grant delete on owner_private.grants to public|revoke delete on owner_private.grants from public
grant truncate on owner_private.grants to anon|revoke truncate on owner_private.grants from anon
grant references on owner_private.grants to authenticated|revoke references on owner_private.grants from authenticated
grant trigger on owner_private.grants to service_role|revoke trigger on owner_private.grants from service_role
grant select (note) on owner_private.grants to public|revoke select (note) on owner_private.grants from public
grant update (note) on owner_private.grants to public|revoke update (note) on owner_private.grants from public
grant references (note) on owner_private.grants to public|revoke references (note) on owner_private.grants from public
grant select (note) on owner_private.grants to authenticated|revoke select (note) on owner_private.grants from authenticated
grant update (note) on owner_private.grants to anon|revoke update (note) on owner_private.grants from anon
grant execute on function owner_private.is_owner(uuid) to public|revoke execute on function owner_private.is_owner(uuid) from public
grant execute on function owner_private.require_owner(uuid) to authenticated|revoke execute on function owner_private.require_owner(uuid) from authenticated
grant execute on function owner_private.grants_audit() to anon|revoke execute on function owner_private.grants_audit() from anon
grant execute on function owner_private.grants_guard() to service_role|revoke execute on function owner_private.grants_guard() from service_role
grant execute on function public.owner_me() to public|revoke execute on function public.owner_me() from public
grant execute on function public.owner_me() to anon|revoke execute on function public.owner_me() from anon
grant execute on function public.owner_me() to service_role|revoke execute on function public.owner_me() from service_role
revoke execute on function public.owner_me() from authenticated|grant execute on function public.owner_me() to authenticated
ACLCASES
[ "$(acl_status)" = "APPLIED" ] && [ "$(acl_post)" = "t" ] && echo "ok - 0240: после отката всех выдач снова APPLIED / ok" || { echo "not ok - 0240: после отката выдач не APPLIED ($(acl_status)/$(acl_post))"; fail=1; }
$PSQL -q -d postgres -c "drop database if exists $acldb"
# 0398 (домашние видеозадания, #265): без неё строка NOT_APPLIED; откат сохраняет начисленные баллы; повторное применение проходит.
preflight_partial "без 0398, 0413 и 0430" '0398_homework|0413_homework|0430_remote_coach' 0398_homework 0413_homework_pilot_groups 0430_remote_coach
echo "== rollback 0398 (db/ops/rollback-0398-homework.sql)"
rb398="${DB}_rb398"
$PSQL -q -d postgres -c "drop database if exists $rb398" -c "create database $rb398 template $DB"
st398() { $PSQL -q -At -d "$rb398" -f db/ops/preflight.sql | awk -F'|' '$1 == "0398_homework" {print $3}'; }
# 0430 стоит на 0398: сначала откатывается она
if [ "$(st398)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb398" -f db/ops/rollback-0430-remote-coach.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb398" -f db/ops/rollback-0398-homework.sql >/dev/null 2>&1 \
   && [ "$(st398)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb398" -c "select not exists (select 1 from pg_proc where proname like 'homework\_%') and not exists (select 1 from pg_class where relname like 'homework\_%') and exists (select 1 from pg_constraint where conname = 'points_ledger_source_type_check' and pg_get_constraintdef(oid) not like '%homework%')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb398" -f db/migrations/0398_homework.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb398" -f db/migrations/0398_homework.sql >/dev/null 2>&1 \
   && [ "$(st398)" = "APPLIED" ]; then
  echo "ok - rollback 0398 убрал таблицы и функции, повторное применение проходит, preflight APPLIED/NOT_APPLIED/APPLIED"
else echo "not ok - rollback 0398 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb398"
# 0430 (дистанционный тренер, #265): без неё строка NOT_APPLIED; откат возвращает схему и отказывает при оплатах.
preflight_partial "без 0430" '0430_remote_coach' 0430_remote_coach
echo "== rollback 0430 (db/ops/rollback-0430-remote-coach.sql)"
rb430="${DB}_rb430"
$PSQL -q -d postgres -c "drop database if exists $rb430" -c "create database $rb430 template $DB"
st430() { $PSQL -q -At -d "$rb430" -f db/ops/preflight.sql | awk -F'|' '$1 == "0430_remote_coach" {print $3}'; }
if [ "$(st430)" = "APPLIED" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb430" -f db/ops/rollback-0430-remote-coach.sql >/dev/null 2>&1 \
   && [ "$(st430)" = "NOT_APPLIED" ] \
   && [ "$($PSQL -q -At -d "$rb430" -c "select not exists (select 1 from pg_proc where prosrc ~ 'remote_|''remote''' and pronamespace = 'public'::regnamespace) and not exists (select 1 from pg_class where relname like 'remote\_%') and not exists (select 1 from pg_constraint where conname in ('players_status_check', 'service_payments_kind_check') and pg_get_constraintdef(oid) like '%remote%')")" = "t" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb430" -f db/migrations/0430_remote_coach.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb430" -f db/migrations/0430_remote_coach.sql >/dev/null 2>&1 \
   && [ "$(st430)" = "APPLIED" ]; then
  echo "ok - rollback 0430 убрал таблицы, функции и правки, повторное применение проходит, preflight APPLIED/NOT_APPLIED/APPLIED"
else echo "not ok - rollback 0430 не отработал"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb430" >/dev/null <<'SQL' || fail=1
insert into clubs (id, name) values ('00000000-0000-0000-0430-000000000ff1', 'Откат');
insert into players (id, club_id, full_name, status) values ('00000000-0000-0000-0430-000000000ff2', '00000000-0000-0000-0430-000000000ff1', 'Ученик', 'remote');
insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op) values ('remote', gen_random_uuid(), '00000000-0000-0000-0430-000000000ff2', 1, current_date, 'Перевод', 'payment');
SQL
if ! $PSQL -q -v ON_ERROR_STOP=1 -d "$rb430" -f db/ops/rollback-0430-remote-coach.sql >/dev/null 2>&1 && [ "$(st430)" = "APPLIED" ]; then
  echo "ok - rollback 0430 отказывает, если были оплаты"
else echo "not ok - rollback 0430 прошёл при наличии оплат"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb430"
# 0413 (пробный запуск для групп): без неё только её строка NOT_APPLIED; откат выключает раздел и возвращает функции 0398 без изменений.
preflight_partial "без 0413 и 0430" '0413_homework|0430_remote_coach' 0413_homework_pilot_groups 0430_remote_coach
echo "== db/tests/migration_homework_pilot.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/migration_homework_pilot.sh || fail=1
for t in db/tests/*_test.sql; do
  echo "== $t"
  out=$($PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$t" 2>&1) || { echo "$out"; fail=1; continue; }
  echo "$out" | grep -E '^ *(ok|not ok) ' || true
  if echo "$out" | grep -qE 'not ok|Looks like you (failed|planned)'; then echo "$out"; fail=1; fi
done
# 0491: до тестов конкурентности, три из них оставляют в общей базе вымышленные гостевые оплаты, а откат 0491 с ними отказывает.
echo "== db/tests/migration_0491_camp_guest_cash.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0491_camp_guest_cash.sh || fail=1
echo "== db/tests/concurrency_homework_pilot.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_homework_pilot.sh || fail=1
echo "== db/tests/concurrency_homework.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_homework.sh || fail=1
echo "== db/tests/concurrency_remote_coach.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_remote_coach.sh || fail=1
echo "== db/tests/concurrency_match_rsvp.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_match_rsvp.sh || fail=1
echo "== db/tests/concurrency_match_lifecycle_delete_846.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_match_lifecycle_delete_846.sh || fail=1
echo "== db/tests/concurrency_training_confirm_916.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_training_confirm_916.sh || fail=1
echo "== db/tests/concurrency_match_unified_pr2.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_match_unified_pr2.sh || fail=1
echo "== db/tests/concurrency_booking.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_booking.sh || fail=1
echo "== db/tests/concurrency_consent_versions.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_consent_versions.sh || fail=1
echo "== db/tests/concurrency_camp_seats.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_seats.sh || fail=1
echo "== db/tests/concurrency_camp_applications.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_applications.sh || fail=1
echo "== db/tests/concurrency_camp_diary_contract.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_diary_contract.sh || fail=1
echo "== db/tests/concurrency_schedule_holiday.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_schedule_holiday.sh || fail=1
echo "== db/tests/concurrency_price_period.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_price_period.sh || fail=1
echo "== db/tests/concurrency_individual_holiday.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_individual_holiday.sh || fail=1
echo "== db/tests/concurrency_quarter_note.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_quarter_note.sh || fail=1
echo "== db/tests/concurrency_player_transfer_group_1367.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_player_transfer_group_1367.sh || fail=1
echo "== db/tests/concurrency_subscription_month_transfer_1368.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_subscription_month_transfer_1368.sh || fail=1
echo "== db/tests/concurrency_session_move_1020.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_session_move_1020.sh || fail=1
echo "== db/tests/concurrency_own_visit_backfill.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_own_visit_backfill.sh || fail=1
echo "== db/tests/concurrency_pay_mode_return.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_pay_mode_return.sh || fail=1
echo "== db/tests/concurrency_camp_refund.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_refund.sh || fail=1
echo "== db/tests/concurrency_fees_1429.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_fees_1429.sh || fail=1
echo "== db/tests/concurrency_camp_pay_idem.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_pay_idem.sh || fail=1
echo "== db/tests/concurrency_camp_refund_idem.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_refund_idem.sh || fail=1
echo "== db/tests/concurrency_consent_record.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_consent_record.sh || fail=1
echo "== db/tests/concurrency_consent_claim.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_consent_claim.sh || fail=1
echo "== db/tests/concurrency_revoke_consent_889.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_revoke_consent_889.sh || fail=1
echo "== db/tests/concurrency_session_move_expected.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_session_move_expected.sh || fail=1
echo "== db/tests/concurrency_manual_parent_telegram.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_manual_parent_telegram.sh || fail=1
echo "== db/tests/concurrency_link_pending_limit_762.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_link_pending_limit_762.sh || fail=1
# Цикл 2c проверяет откат 0207 «до пересчётов»: идёт до скриптов, создающих заказы (с 0208 их создание оставляет запуски расчёта).
echo "== db/tests/eq_freeze_2c_cycle.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/eq_freeze_2c_cycle.sh || fail=1
echo "== db/tests/concurrency_eq_freeze_late.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_freeze_late.sh || fail=1
echo "== db/tests/concurrency_visit_payments_1429.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_visit_payments_1429.sh || fail=1
echo "== db/tests/concurrency_eq_payments.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_payments.sh || fail=1
echo "== db/tests/concurrency_eq_create_order.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_create_order.sh || fail=1
echo "== db/tests/concurrency_subscription_thanks.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_subscription_thanks.sh || fail=1
echo "== db/tests/concurrency_coach_cabinet.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_coach_cabinet.sh || fail=1
echo "== db/tests/concurrency_eq_sizes_save.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_sizes_save.sh || fail=1
echo "== db/tests/concurrency_eq_parent_order.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_parent_order.sh || fail=1
echo "== db/tests/concurrency_eq_parent_edit_cancel.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_parent_edit_cancel.sh || fail=1
echo "== db/tests/concurrency_parent_event_signup.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_parent_event_signup.sh || fail=1
echo "== db/tests/concurrency_eq_alerts.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_alerts.sh || fail=1
echo "== db/tests/concurrency_eq_admin_edit_journal.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_admin_edit_journal.sh || fail=1
echo "== db/tests/postcheck_acl.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/postcheck_acl.sh || fail=1
echo "== db/tests/concurrency_eq_bundle_recalc.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_bundle_recalc.sh || fail=1
echo "== db/tests/concurrency_eq_auto_recalc.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_eq_auto_recalc.sh || fail=1
echo "== db/tests/atomic_0188.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/atomic_0188.sh || fail=1
echo "== db/tests/concurrency_owner_budget_line.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_owner_budget_line.sh || fail=1
echo "== db/tests/concurrency_owner_other_income.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_owner_other_income.sh || fail=1
echo "== db/tests/concurrency_payment_method_cash_guard_0410.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_payment_method_cash_guard_0410.sh || fail=1
echo "== db/tests/concurrency_cash_handover.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_cash_handover.sh || fail=1
echo "== db/tests/concurrency_link_reminder.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_link_reminder.sh || fail=1
echo "== db/tests/concurrency_cash_refund.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_cash_refund.sh || fail=1
echo "== db/tests/concurrency_cash_settlement.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_cash_settlement.sh || fail=1
echo "== db/tests/concurrency_owner_idempotency.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_owner_idempotency.sh || fail=1
echo "== db/tests/concurrency_payment_method_all.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_payment_method_all.sh || fail=1
echo "== db/tests/concurrency_club_event_seats.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_club_event_seats.sh || fail=1
echo "== db/tests/concurrency_club_event_pay.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_club_event_pay.sh || fail=1
echo "== db/tests/concurrency_event_cancel.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_event_cancel.sh || fail=1
echo "== db/tests/concurrency_camp_chat_link.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_chat_link.sh || fail=1
echo "== db/tests/concurrency_fee_pay.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_fee_pay.sh || fail=1
echo "== db/tests/concurrency_fee_mutations_878.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_fee_mutations_878.sh || fail=1
echo "== db/tests/concurrency_fee_pay_request_id.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_fee_pay_request_id.sh || fail=1
echo "== db/tests/concurrency_training_attendance_batch.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_training_attendance_batch.sh || fail=1
echo "== db/tests/concurrency_match_fee_save.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_match_fee_save.sh || fail=1
echo "== db/tests/concurrency_server_now.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_server_now.sh || fail=1
echo "== db/tests/concurrency_match_fee_set_started.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_match_fee_set_started.sh || fail=1
echo "== db/tests/concurrency_match_fee_sync_pay_1352.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_match_fee_sync_pay_1352.sh || fail=1
echo "== db/tests/concurrency_club_currency.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_club_currency.sh || fail=1
echo "== db/tests/concurrency_club_time_zone.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_club_time_zone.sh || fail=1
echo "== db/tests/concurrency_club_setting_write.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_club_setting_write.sh || fail=1
echo "== db/tests/concurrency_club_owner_setup.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_club_owner_setup.sh || fail=1
echo "== db/tests/concurrency_club_self_create.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_club_self_create.sh || fail=1
echo "== db/tests/concurrency_players_import.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_players_import.sh || fail=1
echo "== db/tests/concurrency_club_export.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/concurrency_club_export.sh || fail=1
echo "== db/tests/concurrency_payment_add.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_payment_add.sh || fail=1
echo "== db/tests/concurrency_player_save.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_player_save.sh || fail=1
echo "== db/tests/concurrency_group_since.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_group_since.sh || fail=1
echo "== db/tests/concurrency_match_rating.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_match_rating.sh || fail=1
echo "== db/tests/migration_match_rating.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_match_rating.sh || fail=1
echo "== db/tests/migration_0351_service_waive.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0351_service_waive.sh || fail=1
if [ -f db/migrations/0463_player_testing.sql ]; then
  echo "== db/tests/concurrency_player_testing.sh"
  DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_player_testing.sh || fail=1
fi
echo "== db/tests/concurrency_equipment_product_photo.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_equipment_product_photo.sh || fail=1
echo "== db/tests/migration_0472_equipment_product_photo.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0472_equipment_product_photo.sh || fail=1
# 0479 (#1228, возврат за мероприятие): обе проверки работают на своей копии базы, в "$DB" возвратов не остается.
echo "== db/tests/concurrency_club_event_refund.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_club_event_refund.sh || fail=1
echo "== db/tests/migration_0479_club_event_refunds.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0479_club_event_refunds.sh || fail=1
# 0484 (#1228, закрытие ключа возврата): тоже на своих копиях.
echo "== db/tests/concurrency_club_event_refund_key.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_club_event_refund_key.sh || fail=1
echo "== db/tests/migration_0484_club_event_refund_key.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0484_club_event_refund_key.sh || fail=1
# 0485 (#1643, цвет клуба из кабинета владельца приложения): тоже на своих копиях.
echo "== db/tests/concurrency_app_club_color.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_app_club_color.sh || fail=1
echo "== db/tests/migration_0485_app_club_color.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0485_app_club_color.sh || fail=1
# 0488 (#1647, цвет чужих клубов закрыт): на своей копии.
echo "== db/tests/migration_0488_app_club_color_off.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0488_app_club_color_off.sh || fail=1
# 0487 (#1108, срок ответа на матч): на своей копии.
echo "== db/tests/concurrency_match_answer_hours.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_match_answer_hours.sh || fail=1
echo "== db/tests/migration_0487_match_answer_hours.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0487_match_answer_hours.sh || fail=1
# 0486 (#1107, месяц начала долгов): на своих копиях.
echo "== db/tests/concurrency_club_debt_start.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_club_debt_start.sh || fail=1
echo "== db/tests/migration_0486_club_debt_start.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0486_club_debt_start.sh || fail=1
echo "== db/tests/concurrency_competition_invitations.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_competition_invitations.sh || fail=1
echo "== db/tests/migration_0478_competition_invitations.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0478_competition_invitations.sh || fail=1
echo "== db/tests/concurrency_camp_guest_web.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_camp_guest_web.sh || fail=1
echo "== db/tests/migration_0480_camp_guest_web.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0480_camp_guest_web.sh || fail=1
# 0481 (#793): обе проверки работают на своей копии базы.
echo "== db/tests/concurrency_leads_history.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_leads_history.sh || fail=1
echo "== db/tests/migration_0481_leads_history.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_0481_leads_history.sh || fail=1
echo "== db/tests/concurrency_debt_notices.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_debt_notices.sh || fail=1
echo "== db/tests/concurrency_service_waive.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_service_waive.sh || fail=1
echo "== db/tests/rollback_0223_match_rating.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/rollback_0223_match_rating.sh || fail=1
echo "== db/tests/concurrency_schedule_day_change.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_schedule_day_change.sh || fail=1
echo "== db/tests/concurrency_notifications_release.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_notifications_release.sh || fail=1
# #914 A2.1: пакет make-apply-bundle.sh из настоящего вывода preflight.sql применяется без правок, равен поочерёдному применению и откатывается целиком при ошибке.
echo "== db/tests/migration_bundle_apply.sh"
DB_NAME="$DB" PSQL="$PSQL" db/tests/migration_bundle_apply.sh || fail=1
# 0332 пересоздаёт notify_points_ledger из 0223, 0333 добавляет функцию рейтинга за турнир: на базе без них preflight не падает, строки дают NOT_APPLIED.
preflight_partial "без 0332 и 0333" '0332_notify_points_rating_letter|0333_player_tournament_ratings' 0332_notify_points_rating_letter 0333_player_tournament_ratings
# Откат 0336 (#1004): функции нет, preflight дает NOT_APPLIED; повторное применение возвращает APPLIED и тест проходит.
# Своя чистая база: к этому месту тесты конкурентности уже оставили в "$DB" свои клубы и уведомления, а тест 0336 считает точные числа.
echo "== rollback 0336 (db/ops/rollback-0336-attention-notify-failed.sql)"
rb331="${DB}_rb331"
$PSQL -q -d postgres -c "drop database if exists $rb331" -c "create database $rb331"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb331" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb331" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0336: миграция $f не применилась"; fail=1; }
done
st331() { $PSQL -q -At -d "$rb331" -f db/ops/preflight.sql | awk -F'|' '$1 == "0336_attention_notify_failed" {print $3}'; }
if $PSQL -q -v ON_ERROR_STOP=1 -d "$rb331" -f db/ops/rollback-0336-attention-notify-failed.sql >/dev/null 2>&1 \
   && [ "$($PSQL -q -At -d "$rb331" -c "select to_regprocedure('public.notifications_failed_recent()') is null")" = t ] \
   && [ "$(st331)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb331" -f db/migrations/0336_attention_notify_failed.sql >/dev/null 2>&1 \
   && [ "$(st331)" = APPLIED ] \
   && out331=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb331" -f db/tests/rls_attention_notify_failed_test.sql 2>&1) \
   && ! printf '%s\n' "$out331" | grep -q '^not ok'; then
  echo "ok - rollback 0336 убрал функцию, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out331:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0336 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb331"
# Откат 0354 (#969): результат рассылки снова в форме 0172 (имя, состояние, причина), preflight NOT_APPLIED;
# повторное применение возвращает APPLIED и тест рассылок проходит.
echo "== rollback 0354 (db/ops/rollback-0354-camp-broadcast-recipient-children.sql)"
rb354="${DB}_rb354"
$PSQL -q -d postgres -c "drop database if exists $rb354" -c "create database $rb354"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb354" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb354" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0354: миграция $f не применилась"; fail=1; }
done
st354() { $PSQL -q -At -d "$rb354" -f db/ops/preflight.sql | awk -F'|' '$1 == "0354_camp_broadcast_recipient_children" {print $3}'; }
st172() { $PSQL -q -At -d "$rb354" -f db/ops/preflight.sql | awk -F'|' '$1 == "0172_camp_broadcast_audience" {print $3}'; }
if [ "$(st354)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb354" -f db/ops/rollback-0354-camp-broadcast-recipient-children.sql >/dev/null 2>&1 \
   && [ "$(st354)" = NOT_APPLIED ] && [ "$(st172)" = APPLIED ] \
   && [ "$($PSQL -q -At -d "$rb354" -c "select p.proargnames = array['bid','name','state','error'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure('public.camp_broadcast_recipients(uuid)')")" = t ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb354" -f db/migrations/0354_camp_broadcast_recipient_children.sql >/dev/null 2>&1 \
   && [ "$(st354)" = APPLIED ] \
   && out354=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb354" -f db/tests/rls_camp_broadcasts_test.sql 2>&1) \
   && ! printf '%s\n' "$out354" | grep '^not ok' >/dev/null && printf '%s\n' "$out354" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0354 вернул результат рассылки из 0172, preflight NOT_APPLIED; повторное применение дает APPLIED и тест рассылок проходит"
else echo "${out354:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0354 не отработал (0354=$(st354))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb354"
# Откат 0359 (#1236, паспорт клуба) на полной базе: preflight NOT_APPLIED, повторное применение APPLIED, тест паспорта проходит.
echo "== rollback 0359 (db/ops/rollback-0359-club-profile.sql)"
st359() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0359_club_profile" {print $3}'; }
st360() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0360_club_profile_short_logo" {print $3}'; }
st362() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0362_club_invite_login" {print $3}'; }
# Откат 0492 (#951, функции триггеров): прежний search_path у каждой функции, строка NOT_APPLIED, остальные строки прежние; повторное применение дважды дает APPLIED
# и тест проходит. Затем 0492 снимается первой, перед остальными откатами.
echo "== rollback 0492 (db/ops/rollback-0492-definer-triggers.sql)"
st492() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0492_definer_triggers" {print $3}'; }
rest492() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | grep -v '^0492_' | md5sum; }
# конфигурация 58 функций триггеров, которую откат обязан вернуть: прежний путь не пустой; payment_history_audit не менялась
cfg492() { $PSQL -q -At -d "$DB" -c "select count(*) filter (where p.proconfig = array['search_path=public']) || ' ' || count(*) filter (where p.proconfig = array['search_path=public, pg_temp']) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prorettype = 'trigger'::regtype and p.proconfig <> array['search_path=\"\"']"; }
out492=; ref492=$(rest492)
if [ "$(st492)" = APPLIED ] && [ "$(cfg492)" = "1 0" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0492-definer-triggers.sql >/dev/null 2>&1 \
   && [ "$(st492)" = NOT_APPLIED ] && [ "$(rest492)" = "$ref492" ] && [ "$(cfg492)" = "43 15" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0492_definer_triggers.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0492_definer_triggers.sql >/dev/null 2>&1 \
   && [ "$(st492)" = APPLIED ] && [ "$(rest492)" = "$ref492" ] \
   && out492=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_definer_triggers_951_test.sql 2>&1) \
   && ! printf '%s\n' "$out492" | grep '^not ok' >/dev/null && printf '%s\n' "$out492" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0492 вернул прежний search_path, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out492:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0492 не отработал ($(st492), $(cfg492))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0492-definer-triggers.sql >/dev/null 2>&1 || { echo "not ok - rollback 0492 перед остальными"; fail=1; }
# 0491 (#1325) правит функции кассы и поступлений и снимается следом за 0492. Гостевые оплаты здесь вымышленные, от тестов конкурентности, поэтому сверка подтверждена явно. Сам откат проверен в migration_0491_camp_guest_cash.sh.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c "set rollback_0491.reviewed = 'guest-payments'" -f db/ops/rollback-0491-camp-guest-cash.sql >/dev/null 2>&1 || { echo "not ok - rollback 0491 перед остальными"; fail=1; }
# 0489 (#1308) снимается следом: откат и повтор проверены здесь же.
st489() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0489_payment_income_branch" {print $3}'; }
if [ "$(st489)" = APPLIED ] && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0489-payment-income-branch.sql >/dev/null 2>&1 && [ "$(st489)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0489_payment_income_branch.sql >/dev/null 2>&1 && [ "$(st489)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0489-payment-income-branch.sql >/dev/null 2>&1; then echo "ok - rollback 0489 и повторное применение"
else echo "not ok - rollback 0489 ($(st489))"; fail=1; fi
# 0488 (#1647) снимается следом: вызов функций 0485 снова открыт.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0488-app-club-color-off.sql >/dev/null 2>&1 || { echo "not ok - rollback 0488 перед остальными"; fail=1; }
# 0487 (#1108) правит функции матчей и настроек и снимается следом. Сам откат проверен в migration_0487_match_answer_hours.sh.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0487-match-answer-hours.sql >/dev/null 2>&1 || { echo "not ok - rollback 0487 перед остальными"; fail=1; }
# 0486 (#1107) правит функции долгов и снимается следом. Сам откат проверен в migration_0486_club_debt_start.sh.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0486-club-debt-start.sql >/dev/null 2>&1 || { echo "not ok - rollback 0486 перед остальными"; fail=1; }
# 0485 (#1643) опирается на 0450 и снимается следом. Сам откат проверен в migration_0485_app_club_color.sh.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0485-app-club-color.sql >/dev/null 2>&1 || { echo "not ok - rollback 0485 перед остальными"; fail=1; }
# Откат 0483 (#951, внутренние функции на языке SQL): прежний search_path, строка NOT_APPLIED, остальные строки прежние; повторное применение дважды дает APPLIED и тест проходит.
# Затем 0483 снимается перед 0482 и остальными откатами.
echo "== rollback 0483 (db/ops/rollback-0483-definer-sql-helpers.sql)"
st483() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0483_definer_sql_helpers" {print $3}'; }
rest483() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | grep -v '^0483_' | md5sum; }
out483=; ref483=$(rest483)
if [ "$(st483)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0483-definer-sql-helpers.sql >/dev/null 2>&1 \
   && [ "$(st483)" = NOT_APPLIED ] && [ "$(rest483)" = "$ref483" ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0483_definer_sql_helpers.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0483_definer_sql_helpers.sql >/dev/null 2>&1 \
   && [ "$(st483)" = APPLIED ] && [ "$(rest483)" = "$ref483" ] \
   && out483=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_definer_sql_helpers_951_test.sql 2>&1) \
   && ! printf '%s\n' "$out483" | grep '^not ok' >/dev/null && printf '%s\n' "$out483" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0483 вернул прежний search_path, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out483:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0483 не отработал ($(st483))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0483-definer-sql-helpers.sql >/dev/null 2>&1 || { echo "not ok - rollback 0483 перед остальными"; fail=1; }
# Откат 0482 (#951, проверки доступа): прежний search_path, строка NOT_APPLIED, 0367 и 0173 на месте; повторное применение дважды дает APPLIED и тест проходит.
# Затем 0482 снимается перед остальными откатами.
echo "== rollback 0482 (db/ops/rollback-0482-definer-access-checks.sql)"
st482() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
out482=
if [ "$(st482 0482_definer_access_checks)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0482-definer-access-checks.sql >/dev/null 2>&1 \
   && [ "$(st482 0482_definer_access_checks)" = NOT_APPLIED ] && [ "$(st482 0367_club_isolation_matches)" = APPLIED ] && [ "$(st482 0173_consent_access)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0482_definer_access_checks.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0482_definer_access_checks.sql >/dev/null 2>&1 \
   && [ "$(st482 0482_definer_access_checks)" = APPLIED ] && [ "$(st482 0367_club_isolation_matches)" = APPLIED ] \
   && out482=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_definer_access_checks_951_test.sql 2>&1) \
   && ! printf '%s\n' "$out482" | grep '^not ok' >/dev/null && printf '%s\n' "$out482" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0482 вернул прежний search_path, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out482:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0482 не отработал ($(st482 0482_definer_access_checks))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0482-definer-access-checks.sql >/dev/null 2>&1 || { echo "not ok - rollback 0482 перед остальными"; fail=1; }
# 0479 (#1228) правит функции из 0349, 0406, 0210 и 0442 и снимается первой, перед их откатами. Сам откат проверен в migration_0479_club_event_refunds.sh.
# 0484 дополняет 0479 и снимается до нее.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0484-club-event-refund-key.sql >/dev/null 2>&1 || { echo "not ok - rollback 0484 перед 0479"; fail=1; }
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0479-club-event-refunds.sql >/dev/null 2>&1 || { echo "not ok - rollback 0479 перед остальными"; fail=1; }
# Откат 0471 (#699, ручной контакт родителя): с сохраненным контактом отказывает и ничего не меняет; пустой снимается, 0173 и 0218 остаются APPLIED;
# повторное применение дважды дает APPLIED и тест проходит. Затем 0471 снимается перед остальными откатами: она ставит триггеры на таблицы согласий и игроков.
echo "== rollback 0471 (db/ops/rollback-0471-manual-parent-telegram.sql)"
st471() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
if [ "$($PSQL -q -At -d "$DB" -c 'select count(*) > 0 from player_manual_telegram')" = t ]; then
  if out471=$($PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0471-manual-parent-telegram.sql 2>&1); then echo "not ok - rollback 0471 удалил сохраненные контакты"; fail=1
  elif [[ "$out471" == *'would erase stored confirmations'* ]] && [ "$(st471 0471_manual_parent_telegram)" = APPLIED ]; then echo "ok - rollback 0471 с сохраненным контактом отказывает, данные на месте"
  else echo "$out471"; echo "not ok - rollback 0471 с контактом: неожиданный ответ"; fail=1; fi
else echo "not ok - rollback 0471: нет контакта от concurrency_manual_parent_telegram.sh, отказ не проверен"; fail=1; fi
# Контакты здесь только от теста одновременных действий.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c "delete from player_manual_telegram" || fail=1
out471=
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0471-manual-parent-telegram.sql >/dev/null 2>&1 \
   && [ "$(st471 0471_manual_parent_telegram)" = NOT_APPLIED ] && [ "$(st471 0173_consent_access)" = APPLIED ] && [ "$(st471 0218_parent_tg_username)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0471_manual_parent_telegram.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0471_manual_parent_telegram.sql >/dev/null 2>&1 \
   && [ "$(st471 0471_manual_parent_telegram)" = APPLIED ] && [ "$(st471 0173_consent_access)" = APPLIED ] \
   && out471=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_manual_parent_telegram_test.sql 2>&1) \
   && ! printf '%s\n' "$out471" | grep '^not ok' >/dev/null && printf '%s\n' "$out471" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0471: NOT_APPLIED, 0173 и 0218 на месте; повторное применение дает APPLIED и тест проходит"
else echo "${out471:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0471 не отработал ($(st471 0471_manual_parent_telegram))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0471-manual-parent-telegram.sql >/dev/null 2>&1 || { echo "not ok - rollback 0471 перед остальными"; fail=1; }
# Откаты 0463, 0462 и 0461: строка NOT_APPLIED, повторное применение дважды дает APPLIED и тест проходит. Затем они снимаются перед остальными откатами.
# 0463 откатывается только пустой: с созданным тестом откат отказывает и данные на месте.
st461() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
for x461 in 0463_player_testing:rollback-0463-player-testing:rls_player_testing 0462_booking_weekend_preview:rollback-0462-booking-weekend-preview:rls_booking_weekend_preview 0461_notification_journal:rollback-0461-notification-journal:rls_notification_journal; do
  IFS=: read -r m461 r461 t461 <<<"$x461"; out461=
  [ -f "db/migrations/$m461.sql" ] || continue # выпускаются по одной
  echo "== rollback ${m461%%_*} (db/ops/$r461.sql)"
  if [ "$m461" = 0463_player_testing ]; then
    if out461=$($PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c "insert into clubs (id, name) values ('04630000-0000-0000-0000-0000000000ff', 'Откат 0463'); insert into testing_definitions (club_id, name, unit) values ('04630000-0000-0000-0000-0000000000ff', 'Тест', 'с')" -f "db/ops/$r461.sql" 2>&1); then echo "not ok - rollback 0463 удалил данные клуба"; fail=1
    elif [[ "$out461" == *'Testing data exists'* ]] && [ "$($PSQL -q -At -d "$DB" -c 'select count(*) from testing_definitions')" = 1 ]; then echo "ok - rollback 0463 с данными отказывает, данные на месте"
    else echo "$out461"; echo "not ok - rollback 0463 с данными: неожиданный ответ"; fail=1; fi
    $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c "delete from testing_definitions; delete from clubs where id = '04630000-0000-0000-0000-0000000000ff'" || fail=1
  fi
  if [ "$(st461 "$m461")" = APPLIED ] \
     && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/ops/$r461.sql" >/dev/null 2>&1 \
     && [ "$(st461 "$m461")" = NOT_APPLIED ] && [ "$(st461 0336_attention_notify_failed)" = APPLIED ] \
     && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/migrations/$m461.sql" >/dev/null 2>&1 \
     && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/migrations/$m461.sql" >/dev/null 2>&1 \
     && [ "$(st461 "$m461")" = APPLIED ] \
     && out461=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "db/tests/${t461}_test.sql" 2>&1) \
     && ! printf '%s\n' "$out461" | grep '^not ok' >/dev/null && printf '%s\n' "$out461" | grep '^ok' >/dev/null; then
    echo "ok - rollback ${m461%%_*}: NOT_APPLIED, 0336 на месте; повторное применение дает APPLIED и тест проходит"
  else echo "${out461:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback ${m461%%_*} не отработал ($(st461 "$m461"))"; fail=1; fi
  $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/ops/$r461.sql" >/dev/null 2>&1 || { echo "not ok - rollback ${m461%%_*} перед остальными"; fail=1; }
done
# Откат 0477 (#1008, участие группы в матчах): при заданном признаке отказывает и ничего не меняет; без признаков удаляет колонку;
# повторное применение (дважды) дает APPLIED и тест проходит. Затем 0477 снимается перед остальными откатами.
st477() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0477 (db/ops/rollback-0477-group-plays-matches.sql)"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c "insert into clubs (id, name) values ('04770000-0000-0000-0000-0000000000ff', 'Откат 0477')" \
  -c "insert into groups (id, club_id, name, plays_matches) values ('04770000-0000-0000-0000-0000000000fe', '04770000-0000-0000-0000-0000000000ff', 'U9-A', true)" || fail=1
if err477=$($PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0477-group-plays-matches.sql 2>&1); then echo "not ok - rollback 0477 удалил заданные признаки"; fail=1
elif [[ "$err477" == *"признак задан у"* ]] \
  && [ "$($PSQL -q -At -d "$DB" -c "select plays_matches from groups where id = '04770000-0000-0000-0000-0000000000fe'")" = t ]; then echo "ok - rollback 0477 отказывает, пока признаки заданы"
else echo "$err477"; echo "not ok - rollback 0477: неожиданный отказ"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -c "delete from groups where id = '04770000-0000-0000-0000-0000000000fe'" -c "delete from clubs where id = '04770000-0000-0000-0000-0000000000ff'" || fail=1
if [ "$(st477 0477_group_plays_matches)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0477-group-plays-matches.sql >/dev/null 2>&1 \
   && [ "$(st477 0477_group_plays_matches)" = NOT_APPLIED ] && [ "$(st477 0349_group_has_subscription)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0477_group_plays_matches.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0477_group_plays_matches.sql >/dev/null 2>&1 \
   && [ "$(st477 0477_group_plays_matches)" = APPLIED ] \
   && out477=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_group_plays_matches_test.sql 2>&1) \
   && ! printf '%s\n' "$out477" | grep -q '^not ok' && printf '%s\n' "$out477" | grep -q '^ok'; then
  echo "ok - rollback 0477 удалил признак, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out477:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0477 не отработал (0477=$(st477 0477_group_plays_matches))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0477-group-plays-matches.sql >/dev/null 2>&1 || { echo "not ok - rollback 0477 перед остальными"; fail=1; }
# Откаты 0476 (#915), 0475 (#1020) и 0474 (#1019), от новых к старым: функции прежние, строка NOT_APPLIED; повторное применение дважды дает APPLIED и тест проходит. Затем они снимаются перед остальными.
st474() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
for x474 in 0476_tl_edit_session_identity:rollback-0476-tl-edit-session-identity:rls_tl_edit_session_identity 0475_child_calendar_moved_session:rollback-0475-child-calendar-moved-session:rls_child_calendar_moved_session 0474_calendar_same_day_sessions:rollback-0474-calendar-same-day-sessions:rls_calendar_same_day_sessions; do
  IFS=: read -r m474 r474 t474 <<<"$x474"; out474=
  echo "== rollback ${m474%%_*} (db/ops/$r474.sql)"
  if [ "$(st474 "$m474")" = APPLIED ] \
     && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/ops/$r474.sql" >/dev/null 2>&1 && [ "$(st474 "$m474")" = NOT_APPLIED ] \
     && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/migrations/$m474.sql" >/dev/null 2>&1 \
     && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/migrations/$m474.sql" >/dev/null 2>&1 && [ "$(st474 "$m474")" = APPLIED ] \
     && out474=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "db/tests/${t474}_test.sql" 2>&1) \
     && ! printf '%s\n' "$out474" | grep -q '^not ok' && printf '%s\n' "$out474" | grep -q '^ok'; then
    echo "ok - rollback ${m474%%_*}: preflight NOT_APPLIED, повторное применение дает APPLIED и тест проходит"
  else echo "${out474:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback ${m474%%_*} не отработал ($(st474 "$m474"))"; fail=1; fi
  $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "db/ops/$r474.sql" >/dev/null 2>&1 || { echo "not ok - rollback ${m474%%_*} перед остальными"; fail=1; }
done
# Откат 0473 (#1308, снимок филиала у разовых посещений): триггеры сняты, разрезы как в 0469; 0469 остается APPLIED; повторное применение и тест проходят. Затем 0473 снимается перед остальными откатами.
st473() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0473 (db/ops/rollback-0473-visit-branch-snapshot.sql)"
if [ "$(st473 0473_visit_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0473-visit-branch-snapshot.sql >/dev/null 2>&1 \
   && [ "$(st473 0473_visit_branch_snapshot)" = NOT_APPLIED ] && [ "$(st473 0469_tournament_fee_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0473_visit_branch_snapshot.sql >/dev/null 2>&1 \
   && [ "$(st473 0473_visit_branch_snapshot)" = APPLIED ] && [ "$(st473 0469_tournament_fee_branch_snapshot)" = APPLIED ] \
   && out473=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_visit_branch_snapshot_test.sql 2>&1) \
   && ! printf '%s\n' "$out473" | grep -q '^not ok' && printf '%s\n' "$out473" | grep -q '^ok'; then
  echo "ok - rollback 0473 снял триггеры снимка и вернул разрезы 0469, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out473:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0473 не отработал (0473=$(st473 0473_visit_branch_snapshot))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0473-visit-branch-snapshot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0473 перед остальными"; fail=1; }
# Откат 0433 (#1362, доступ ребенка в отчете о привязках): снимается только новая функция, 0365 остается APPLIED; повторное применение и тест проходят.
st433() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0433 (db/ops/rollback-0433-player-access-coverage.sql)"
if [ "$(st433 0433_player_access_coverage)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0433-player-access-coverage.sql >/dev/null 2>&1 \
   && [ "$(st433 0433_player_access_coverage)" = NOT_APPLIED ] && [ "$(st433 0365_guardian_coverage)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0433_player_access_coverage.sql >/dev/null 2>&1 \
   && [ "$(st433 0433_player_access_coverage)" = APPLIED ] \
   && out433=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/player_access_coverage_test.sql 2>&1) \
   && ! printf '%s\n' "$out433" | grep -q '^not ok' && printf '%s\n' "$out433" | grep -q '^ok'; then
  echo "ok - rollback 0433 снял player_access_coverage, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out433:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0433 не отработал (0433=$(st433 0433_player_access_coverage))"; fail=1; fi
# Откат 0470 (копия состава турнира): event_create как в 0377; 0469 остается APPLIED; повторное применение и тест проходят. Затем 0470 снимается перед остальными откатами.
st470() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0470 (db/ops/rollback-0470-event-create-copy-roster.sql)"
if [ "$(st470 0470_event_create_copy_roster)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0470-event-create-copy-roster.sql >/dev/null 2>&1 \
   && [ "$(st470 0470_event_create_copy_roster)" = NOT_APPLIED ] && [ "$(st470 0469_tournament_fee_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0470_event_create_copy_roster.sql >/dev/null 2>&1 \
   && [ "$(st470 0470_event_create_copy_roster)" = APPLIED ] && [ "$(st470 0469_tournament_fee_branch_snapshot)" = APPLIED ] \
   && out470=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_event_create_copy_roster_test.sql 2>&1) \
   && ! printf '%s\n' "$out470" | grep -q '^not ok' && printf '%s\n' "$out470" | grep -q '^ok'; then
  echo "ok - rollback 0470 вернул прежнюю event_create, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out470:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0470 не отработал (0470=$(st470 0470_event_create_copy_roster))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0470-event-create-copy-roster.sql >/dev/null 2>&1 || { echo "not ok - rollback 0470 перед остальными"; fail=1; }
# Откат 0469 (#1308, снимок филиала у взноса за турнир): триггер снят, разрезы как в 0468; 0468 остается APPLIED; повторное применение и тест проходят. Затем 0469 снимается перед остальными откатами.
st469() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0469 (db/ops/rollback-0469-tournament-fee-branch-snapshot.sql)"
if [ "$(st469 0469_tournament_fee_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0469-tournament-fee-branch-snapshot.sql >/dev/null 2>&1 \
   && [ "$(st469 0469_tournament_fee_branch_snapshot)" = NOT_APPLIED ] && [ "$(st469 0468_training_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0469_tournament_fee_branch_snapshot.sql >/dev/null 2>&1 \
   && [ "$(st469 0469_tournament_fee_branch_snapshot)" = APPLIED ] && [ "$(st469 0468_training_branch_snapshot)" = APPLIED ] \
   && out469=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_tournament_fee_branch_snapshot_test.sql 2>&1) \
   && ! printf '%s\n' "$out469" | grep -q '^not ok' && printf '%s\n' "$out469" | grep -q '^ok'; then
  echo "ok - rollback 0469 снял триггер снимка и вернул разрезы 0468, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out469:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0469 не отработал (0469=$(st469 0469_tournament_fee_branch_snapshot))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0469-tournament-fee-branch-snapshot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0469 перед остальными"; fail=1; }
# Откат 0468 (#1308, снимок филиала у тренировок): триггеры сняты, разрезы как в 0467; 0467 остается APPLIED; повторное применение и тест проходят. Затем 0468 снимается перед остальными откатами.
st468() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0468 (db/ops/rollback-0468-training-branch-snapshot.sql)"
if [ "$(st468 0468_training_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0468-training-branch-snapshot.sql >/dev/null 2>&1 \
   && [ "$(st468 0468_training_branch_snapshot)" = NOT_APPLIED ] && [ "$(st468 0467_order_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0468_training_branch_snapshot.sql >/dev/null 2>&1 \
   && [ "$(st468 0468_training_branch_snapshot)" = APPLIED ] && [ "$(st468 0467_order_branch_snapshot)" = APPLIED ] \
   && out468=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_training_branch_snapshot_test.sql 2>&1) \
   && ! printf '%s\n' "$out468" | grep -q '^not ok' && printf '%s\n' "$out468" | grep -q '^ok'; then
  echo "ok - rollback 0468 снял триггеры снимка и вернул разрезы 0467, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out468:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0468 не отработал (0468=$(st468 0468_training_branch_snapshot))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0468-training-branch-snapshot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0468 перед остальными"; fail=1; }
# Откат 0467 (#1308, снимок филиала у заказа экипировки): триггер снят, разрезы как в 0466; 0466 остается APPLIED; повторное применение и тест проходят. Затем 0467 снимается перед остальными откатами.
st467() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0467 (db/ops/rollback-0467-order-branch-snapshot.sql)"
if [ "$(st467 0467_order_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0467-order-branch-snapshot.sql >/dev/null 2>&1 \
   && [ "$(st467 0467_order_branch_snapshot)" = NOT_APPLIED ] && [ "$(st467 0466_event_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0467_order_branch_snapshot.sql >/dev/null 2>&1 \
   && [ "$(st467 0467_order_branch_snapshot)" = APPLIED ] && [ "$(st467 0466_event_branch_snapshot)" = APPLIED ] \
   && out467=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_order_branch_snapshot_test.sql 2>&1) \
   && ! printf '%s\n' "$out467" | grep -q '^not ok' && printf '%s\n' "$out467" | grep -q '^ok'; then
  echo "ok - rollback 0467 снял триггер снимка и вернул разрезы 0466, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out467:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0467 не отработал (0467=$(st467 0467_order_branch_snapshot))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0467-order-branch-snapshot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0467 перед остальными"; fail=1; }
# Откат 0466 (#1308, снимок филиала у мероприятия): триггер снят, разрезы как в 0465; 0465 остается APPLIED; повторное применение и тест проходят. Затем 0466 снимается перед остальными откатами.
st466() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0466 (db/ops/rollback-0466-event-branch-snapshot.sql)"
if [ "$(st466 0466_event_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0466-event-branch-snapshot.sql >/dev/null 2>&1 \
   && [ "$(st466 0466_event_branch_snapshot)" = NOT_APPLIED ] && [ "$(st466 0465_match_fee_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0466_event_branch_snapshot.sql >/dev/null 2>&1 \
   && [ "$(st466 0466_event_branch_snapshot)" = APPLIED ] && [ "$(st466 0465_match_fee_branch_snapshot)" = APPLIED ] \
   && out466=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_event_branch_snapshot_test.sql 2>&1) \
   && ! printf '%s\n' "$out466" | grep -q '^not ok' && printf '%s\n' "$out466" | grep -q '^ok'; then
  echo "ok - rollback 0466 снял триггер снимка и вернул разрезы 0465, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out466:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0466 не отработал (0466=$(st466 0466_event_branch_snapshot))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0466-event-branch-snapshot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0466 перед остальными"; fail=1; }
# Откат 0465 (#1308, снимок филиала у взноса за матч): триггер снят, разрезы как в 0460; 0460 остается APPLIED; повторное применение и тест проходят. Затем 0465 снимается перед остальными откатами.
st465() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0465 (db/ops/rollback-0465-match-fee-branch-snapshot.sql)"
if [ "$(st465 0465_match_fee_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0465-match-fee-branch-snapshot.sql >/dev/null 2>&1 \
   && [ "$(st465 0465_match_fee_branch_snapshot)" = NOT_APPLIED ] && [ "$(st465 0460_camp_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0465_match_fee_branch_snapshot.sql >/dev/null 2>&1 \
   && [ "$(st465 0465_match_fee_branch_snapshot)" = APPLIED ] && [ "$(st465 0460_camp_branch_snapshot)" = APPLIED ] \
   && out465=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_match_fee_branch_snapshot_test.sql 2>&1) \
   && ! printf '%s\n' "$out465" | grep -q '^not ok' && printf '%s\n' "$out465" | grep -q '^ok'; then
  echo "ok - rollback 0465 снял триггер снимка и вернул разрезы 0460, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out465:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0465 не отработал (0465=$(st465 0465_match_fee_branch_snapshot))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0465-match-fee-branch-snapshot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0465 перед остальными"; fail=1; }
# Откат 0460 (#1308, снимок филиала у сбора): триггер снят, разрезы как в 0456; 0456 остается APPLIED; повторное применение и тест проходят. Затем 0460 снимается перед остальными откатами.
st460() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0460 (db/ops/rollback-0460-camp-branch-snapshot.sql)"
if [ "$(st460 0460_camp_branch_snapshot)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0460-camp-branch-snapshot.sql >/dev/null 2>&1 \
   && [ "$(st460 0460_camp_branch_snapshot)" = NOT_APPLIED ] && [ "$(st460 0456_income_sub_month_group)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0460_camp_branch_snapshot.sql >/dev/null 2>&1 \
   && [ "$(st460 0460_camp_branch_snapshot)" = APPLIED ] && [ "$(st460 0456_income_sub_month_group)" = APPLIED ] \
   && out460=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_camp_branch_snapshot_test.sql 2>&1) \
   && ! printf '%s\n' "$out460" | grep -q '^not ok' && printf '%s\n' "$out460" | grep -q '^ok'; then
  echo "ok - rollback 0460 снял триггер снимка и вернул разрезы 0456, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out460:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0460 не отработал (0460=$(st460 0460_camp_branch_snapshot))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0460-camp-branch-snapshot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0460 перед остальными"; fail=1; }
# Откат 0457 (гость Kickstart создает свой клуб): 0446 остается APPLIED; повторное применение и тест проходят. Затем 0457 снимается перед остальными откатами.
st457() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0457 (db/ops/rollback-0457-guest-to-own-club.sql)"
if [ "$(st457 0457_guest_to_own_club)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0457-guest-to-own-club.sql >/dev/null 2>&1 \
   && [ "$(st457 0457_guest_to_own_club)" = NOT_APPLIED ] && [ "$(st457 0446_club_self_create)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0457_guest_to_own_club.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0457_guest_to_own_club.sql >/dev/null 2>&1 \
   && [ "$(st457 0457_guest_to_own_club)" = APPLIED ] \
   && out457=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_guest_to_own_club_test.sql 2>&1) \
   && ! printf '%s\n' "$out457" | grep '^not ok' >/dev/null && printf '%s\n' "$out457" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0457 вернул тело 0446, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out457:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0457 не отработал (0457=$(st457 0457_guest_to_own_club))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0457-guest-to-own-club.sql >/dev/null 2>&1 || { echo "not ok - rollback 0457 перед остальными"; fail=1; }
# Откат 0456 (#1308): разрезы владельца снова по текущей группе (тело 0243); 0243 остается APPLIED; повторное применение и тест проходят.
st456() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0456 (db/ops/rollback-0456-income-sub-month-group.sql)"
if [ "$(st456 0456_income_sub_month_group)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0456-income-sub-month-group.sql >/dev/null 2>&1 \
   && [ "$(st456 0456_income_sub_month_group)" = NOT_APPLIED ] && [ "$(st456 0243_owner_income_breakdown)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0456_income_sub_month_group.sql >/dev/null 2>&1 \
   && [ "$(st456 0456_income_sub_month_group)" = APPLIED ] && [ "$(st456 0243_owner_income_breakdown)" = APPLIED ] \
   && out456=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_owner_income_sub_month_group_test.sql 2>&1) \
   && ! printf '%s\n' "$out456" | grep -q '^not ok' && printf '%s\n' "$out456" | grep -q '^ok'; then
  echo "ok - rollback 0456 вернул тело 0243, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out456:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0456 не отработал (0456=$(st456 0456_income_sub_month_group))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0456-income-sub-month-group.sql >/dev/null 2>&1 || { echo "not ok - rollback 0456 перед остальными"; fail=1; }
# Откат 0455 (напоминания по всем видам долгов): 0288 остается APPLIED; повторное применение и тест проходят. Затем 0455 снимается перед остальными откатами.
st455() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0455 (db/ops/rollback-0455-debt-notices.sql)"
if [ "$(st455 0455_debt_notices)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0455-debt-notices.sql >/dev/null 2>&1 \
   && [ "$(st455 0455_debt_notices)" = NOT_APPLIED ] && [ "$(st455 0288_debt_reminders)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0455_debt_notices.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0455_debt_notices.sql >/dev/null 2>&1 \
   && [ "$(st455 0455_debt_notices)" = APPLIED ] \
   && out455=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_debt_notices_test.sql 2>&1) \
   && ! printf '%s\n' "$out455" | grep -q '^not ok' && printf '%s\n' "$out455" | grep -q '^ok'; then
  echo "ok - rollback 0455 убрал напоминания по всем долгам, 0288 на месте; повторное применение дает APPLIED и тест проходит"
else echo "${out455:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0455 не отработал (0455=$(st455 0455_debt_notices))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0455-debt-notices.sql >/dev/null 2>&1 || { echo "not ok - rollback 0455 перед остальными"; fail=1; }
# Откат 0454 (запрос на привязку только в своем клубе): 0342 остается APPLIED; повторное применение и тест проходят. Затем 0454 снимается перед остальными откатами.
st454() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0454 (db/ops/rollback-0454-request-link-club.sql)"
if [ "$(st454 0454_request_link_club)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0454-request-link-club.sql >/dev/null 2>&1 \
   && [ "$(st454 0454_request_link_club)" = NOT_APPLIED ] && [ "$(st454 0342_link_pending_limit_lock)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0454_request_link_club.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0454_request_link_club.sql >/dev/null 2>&1 \
   && [ "$(st454 0454_request_link_club)" = APPLIED ] && [ "$(st454 0342_link_pending_limit_lock)" = APPLIED ] \
   && out454=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_request_link_club_test.sql 2>&1) \
   && ! printf '%s\n' "$out454" | grep -q '^not ok' && printf '%s\n' "$out454" | grep -q '^ok'; then
  echo "ok - rollback 0454 вернул тело 0342, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out454:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0454 не отработал (0454=$(st454 0454_request_link_club))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0454-request-link-club.sql >/dev/null 2>&1 || { echo "not ok - rollback 0454 перед остальными"; fail=1; }
# 0452 (сообщения тренерам) опирается на 0422, 0425 и 0429 и снимается первой; сам откат проверен выше.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0452-coach-notify.sql >/dev/null 2>&1 || { echo "not ok - rollback 0452 перед остальными"; fail=1; }
# Откат 0451 (тексты уведомлений и цена визита): preflight NOT_APPLIED; повторное применение и тест проходят. Затем 0451 снимается перед остальными откатами.
st451() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0451_new_club_fixes" {print $3}'; }
echo "== rollback 0451 (db/ops/rollback-0451-new-club-fixes.sql)"
if [ "$(st451)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0451-new-club-fixes.sql >/dev/null 2>&1 \
   && [ "$(st451)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0451_new_club_fixes.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0451_new_club_fixes.sql >/dev/null 2>&1 \
   && [ "$(st451)" = APPLIED ] \
   && out451=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_new_club_fixes_test.sql 2>&1) \
   && ! printf '%s\n' "$out451" | grep -q '^not ok' && printf '%s\n' "$out451" | grep -q '^ok'; then
  echo "ok - rollback 0451 вернул прежние тексты и цены, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out451:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0451 не отработал (0451=$(st451))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0451-new-club-fixes.sql >/dev/null 2>&1 || { echo "not ok - rollback 0451 перед остальными"; fail=1; }
# Откат 0450 (админка владельца приложения): 0446 остается APPLIED; повторное применение и тест проходят. Затем 0450 снимается перед откатом 0446.
st450() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0450_app_owner_admin" {print $3}'; }
echo "== rollback 0450 (db/ops/rollback-0450-app-owner-admin.sql)"
if [ "$(st450)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0450-app-owner-admin.sql >/dev/null 2>&1 \
   && [ "$(st450)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0450_app_owner_admin.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0450_app_owner_admin.sql >/dev/null 2>&1 \
   && [ "$(st450)" = APPLIED ] \
   && out450=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_app_owner_admin_test.sql 2>&1) \
   && ! printf '%s\n' "$out450" | grep '^not ok' >/dev/null && printf '%s\n' "$out450" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0450 вернул приглашения владельцу Kickstart, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out450:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0450 не отработал (0450=$(st450))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0450-app-owner-admin.sql >/dev/null 2>&1 || { echo "not ok - rollback 0450 перед 0446"; fail=1; }
# Откат 0446 (клуб по ссылке): preflight NOT_APPLIED; повторное применение и тест проходят. Затем 0446 снимается перед остальными откатами.
st446() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0446_club_self_create" {print $3}'; }
echo "== rollback 0446 (db/ops/rollback-0446-club-self-create.sql)"
if [ "$(st446)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0446-club-self-create.sql >/dev/null 2>&1 \
   && [ "$(st446)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0446_club_self_create.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0446_club_self_create.sql >/dev/null 2>&1 \
   && [ "$(st446)" = APPLIED ] \
   && out446=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_self_create_test.sql 2>&1) \
   && ! printf '%s\n' "$out446" | grep -q '^not ok' && printf '%s\n' "$out446" | grep -q '^ok'; then
  echo "ok - rollback 0446 убрал создание клуба, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out446:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0446 не отработал (0446=$(st446))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0446-club-self-create.sql >/dev/null 2>&1 || { echo "not ok - rollback 0446 перед остальными"; fail=1; }
# Откат 0425 (исправления #1435): остальные строки не меняются; повторное применение и тест проходят. Затем 0425 снимается перед откатом 0429.
st425() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0425_owner_access_fixes" {print $3}'; }
echo "== rollback 0425 (db/ops/rollback-0425-owner-access-fixes.sql)"
if [ "$(st425)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0425-owner-access-fixes.sql >/dev/null 2>&1 \
   && [ "$(st425)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0425_owner_access_fixes.sql >/dev/null 2>&1 \
   && [ "$(st425)" = APPLIED ] \
   && out425=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_owner_access_fixes_test.sql 2>&1) \
   && ! printf '%s\n' "$out425" | grep -q '^not ok' && printf '%s\n' "$out425" | grep -q '^ok'; then
  echo "ok - rollback 0425 вернул прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out425:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0425 не отработал (0425=$(st425))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0425-owner-access-fixes.sql >/dev/null 2>&1 || { echo "not ok - rollback 0425 перед откатом 0429"; fail=1; }
# Откат 0429 (часовой пояс): остальные строки не меняются; повторное применение и тест проходят. Затем 0429 снимается перед откатом 0423.
st429() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0429_club_time_zone" {print $3}'; }
echo "== rollback 0429 (db/ops/rollback-0429-club-time-zone.sql)"
$PSQL -q -d "$DB" -c "update public.club_profile set time_zone = 'Asia/Tbilisi' where time_zone <> 'Asia/Tbilisi'" >/dev/null
if [ "$(st429)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0429-club-time-zone.sql >/dev/null 2>&1 \
   && [ "$(st429)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0429_club_time_zone.sql >/dev/null 2>&1 \
   && [ "$(st429)" = APPLIED ] \
   && out429=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_time_zone_test.sql 2>&1) \
   && ! printf '%s\n' "$out429" | grep -q '^not ok' && printf '%s\n' "$out429" | grep -q '^ok'; then
  echo "ok - rollback 0429 вернул прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out429:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0429 не отработал (0429=$(st429))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0429-club-time-zone.sql >/dev/null 2>&1 || { echo "not ok - rollback 0429 перед откатом 0423"; fail=1; }
# Откат 0423 (валюта клуба): остальные строки не меняются; повторное применение и тест проходят. Затем 0423 снимается перед откатом 0421.
# Валюта клуба из concurrency_club_currency.sh возвращается в GEL: откат отказывает, пока есть клуб с другой валютой.
st423() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0423_club_currency" {print $3}'; }
echo "== rollback 0423 (db/ops/rollback-0423-club-currency.sql)"
$PSQL -q -d "$DB" -c "update public.club_profile set currency = 'GEL' where currency <> 'GEL'" >/dev/null
if [ "$(st423)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0423-club-currency.sql >/dev/null 2>&1 \
   && [ "$(st423)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0423_club_currency.sql >/dev/null 2>&1 \
   && [ "$(st423)" = APPLIED ] \
   && out423=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_currency_test.sql 2>&1) \
   && ! printf '%s\n' "$out423" | grep -q '^not ok' && printf '%s\n' "$out423" | grep -q '^ok'; then
  echo "ok - rollback 0423 вернул прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out423:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0423 не отработал (0423=$(st423))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0423-club-currency.sql >/dev/null 2>&1 || { echo "not ok - rollback 0423 перед откатом 0421"; fail=1; }
# Откат 0422 (#1020): функции снова из 0353, 0379 и 0380 (их строки APPLIED); повторное применение APPLIED, тест проходит.
# Своя чистая база: к этому месту тесты конкурентности уже оставили в "$DB" клубы с теми же id, что в фикстурах теста 0422.
# Затем 0422 снимается в "$DB" перед откатами пакета: она пересоздаёт функции 0379 и 0380.
st422() { $PSQL -q -At -d "$rb422" -f db/ops/preflight.sql | awk -F'|' -v m="${1:-0422_session_moved_unscheduled}" '$1 == m {print $3}'; }
echo "== rollback 0422 (db/ops/rollback-0422-session-moved-unscheduled.sql)"
rb422="${DB}_rb422"
$PSQL -q -d postgres -c "drop database if exists $rb422" -c "create database $rb422"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb422" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  [[ "$f" == */0429_* || "$f" == */0430_* || "$f" == */046[123]_* || "$f" == */0439_* || "$f" == */0440_* || "$f" == */0491_* || "$f" == */0452_* || "$f" == */047[45]_* ]] && continue # 0430, 0439 и 0440 требуют 0429, 0452, 0474 и 0475 требуют 0422; откат 0422 сверяет точные тела, а 0429 меняет в них пояс
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb422" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0422: миграция $f не применилась"; fail=1; }
done
if [ "$(st422)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb422" -f db/ops/rollback-0422-session-moved-unscheduled.sql >/dev/null 2>&1 \
   && [ "$(st422)" = NOT_APPLIED ] \
   && [ "$(st422 0353_parent_calendar_invited_matches)$(st422 0379_club_isolation_payments)$(st422 0380_club_isolation_players)" = APPLIEDAPPLIEDAPPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb422" -f db/migrations/0422_session_moved_unscheduled.sql >/dev/null 2>&1 \
   && [ "$(st422)" = APPLIED ] \
   && out422=$($PSQL -q -v ON_ERROR_STOP=1 -d "$rb422" -f db/tests/rls_session_special_1020_test.sql 2>&1) \
   && ! echo "$out422" | grep -qE 'not ok|Looks like you (failed|planned)'; then
  echo "ok - rollback 0422 вернул функции 0353, 0379 и 0380; повторное применение дает APPLIED и тест проходит"
else echo "${out422:-}" | grep -E '^ *not ok|ERROR' || true; echo "not ok - rollback 0422 не отработал (0422=$(st422))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb422"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0432-coach-today-club.sql -f db/ops/rollback-0431-guest-visit-zero-amount.sql >/dev/null 2>&1 || { echo "not ok - rollback 0432 и 0431 перед 0422"; fail=1; }
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0422-session-moved-unscheduled.sql >/dev/null 2>&1 || { echo "not ok - rollback 0422 перед откатом 0387"; fail=1; }
# Откат 0447 (выгрузка данных клуба): повторное применение и тест проходят. Затем 0447 снимается перед откатами пакета.
st447() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0447_club_export" {print $3}'; }
echo "== rollback 0447 (db/ops/rollback-0447-club-export.sql)"
if [ "$(st447)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0447-club-export.sql >/dev/null 2>&1 && [ "$(st447)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0447_club_export.sql >/dev/null 2>&1 && [ "$(st447)" = APPLIED ] \
   && out447=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_export_test.sql 2>&1) \
   && ! printf '%s\n' "$out447" | grep '^not ok' >/dev/null && printf '%s\n' "$out447" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0447 убрал выгрузку, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out447:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0447 не отработал (0447=$(st447))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0447-club-export.sql >/dev/null 2>&1 || { echo "not ok - rollback 0447 перед откатом 0426"; fail=1; }
# Откат 0426 (загрузка игроков из таблицы): 0421 остается APPLIED; повторное применение и тест проходят. Затем 0426 снимается перед откатами пакета.
st426() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0426 (db/ops/rollback-0426-players-import.sql)"
if [ "$(st426 0426_players_import)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0426-players-import.sql >/dev/null 2>&1 \
   && [ "$(st426 0426_players_import)" = NOT_APPLIED ] && [ "$(st426 0421_club_owner_setup)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0426_players_import.sql >/dev/null 2>&1 \
   && [ "$(st426 0426_players_import)" = APPLIED ] \
   && out426=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_players_import_test.sql 2>&1) \
   && ! printf '%s\n' "$out426" | grep '^not ok' >/dev/null && printf '%s\n' "$out426" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0426 убрал загрузку игроков, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out426:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0426 не отработал (0426=$(st426 0426_players_import))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0426-players-import.sql >/dev/null 2>&1 || { echo "not ok - rollback 0426 перед откатом 0388"; fail=1; }
# Откат 0388 (#828): гость не читает фото клуба, 0381 остается APPLIED; повторное применение снова APPLIED, тест проходит.
# Затем 0388 снимается: ее политика держит колонку club_photos.club_id, которую убирает откат 0381.
st388() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
echo "== rollback 0388 (db/ops/rollback-0388-club-photos-guest-read.sql)"
if [ "$(st388 0388_club_photos_guest_read)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0388-club-photos-guest-read.sql >/dev/null 2>&1 \
   && [ "$(st388 0388_club_photos_guest_read)" = NOT_APPLIED ] && [ "$(st388 0381_club_isolation_single)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0388_club_photos_guest_read.sql >/dev/null 2>&1 \
   && [ "$(st388 0388_club_photos_guest_read)" = APPLIED ] \
   && out388=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_photos_guest_test.sql 2>&1) \
   && ! printf '%s\n' "$out388" | grep '^not ok' >/dev/null && printf '%s\n' "$out388" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0388 закрыл фото клуба гостю, повторное применение дает APPLIED и тест проходит"
else echo "${out388:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0388 не отработал (0388=$(st388 0388_club_photos_guest_read))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0388-club-photos-guest-read.sql >/dev/null 2>&1 || { echo "not ok - rollback 0388 перед откатом пакета"; fail=1; }
# Откат 0421 (группы и доступ из приложения): 0387 остается APPLIED; повторное применение и тест проходят. Затем 0421 снимается перед откатом 0387.
st421() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0421_club_owner_setup" {print $3}'; }
echo "== rollback 0421 (db/ops/rollback-0421-club-owner-setup.sql)"
if [ "$(st421)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0421-club-owner-setup.sql >/dev/null 2>&1 \
   && [ "$(st421)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0387_second_club_launch" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0421_club_owner_setup.sql >/dev/null 2>&1 \
   && [ "$(st421)" = APPLIED ] \
   && out421=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_owner_setup_test.sql 2>&1) \
   && ! printf '%s\n' "$out421" | grep -q '^not ok' && printf '%s\n' "$out421" | grep -q '^ok'; then
  echo "ok - rollback 0421 вернул прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out421:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0421 не отработал (0421=$(st421))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0421-club-owner-setup.sql >/dev/null 2>&1 || { echo "not ok - rollback 0421 перед откатом 0387"; fail=1; }
# Откат 0387 (#1236 этап 4): без создания клуба и правил общего бота; 0384 остается APPLIED, 0387 NOT_APPLIED;
# повторное применение снова APPLIED, тест проходит. Затем 0387 снимается перед откатом 0384.
st387() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0387_second_club_launch" {print $3}'; }
echo "== rollback 0387 (db/ops/rollback-0387-second-club-launch.sql)"
if [ "$(st387)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0387-second-club-launch.sql >/dev/null 2>&1 \
   && [ "$(st387)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0384_club_isolation_notify" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0387_second_club_launch.sql >/dev/null 2>&1 \
   && [ "$(st387)" = APPLIED ] \
   && out387=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_second_club_launch_test.sql 2>&1) \
   && ! printf '%s\n' "$out387" | grep -q '^not ok' && printf '%s\n' "$out387" | grep -q '^ok'; then
  echo "ok - rollback 0387 вернул прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out387:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0387 не отработал (0387=$(st387))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0387-second-club-launch.sql >/dev/null 2>&1 || { echo "not ok - rollback 0387 перед откатом 0384"; fail=1; }
# Откат 0384 (#1236 этап 3м): сообщения снова всем админам базы; 0383 остается APPLIED, 0384 NOT_APPLIED;
# повторное применение снова APPLIED, тест проходит. Затем 0384 снимается перед откатом 0383.
st384() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0384_club_isolation_notify" {print $3}'; }
echo "== rollback 0384 (db/ops/rollback-0384-club-isolation-notify.sql)"
if [ "$(st384)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0384-club-isolation-notify.sql >/dev/null 2>&1 \
   && [ "$(st384)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0383_club_isolation_points_check" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0384_club_isolation_notify.sql >/dev/null 2>&1 \
   && [ "$(st384)" = APPLIED ] \
   && out384=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_notify_test.sql 2>&1) \
   && ! printf '%s\n' "$out384" | grep -q '^not ok' && printf '%s\n' "$out384" | grep -q '^ok'; then
  echo "ok - rollback 0384 вернул прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out384:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0384 не отработал (0384=$(st384))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0384-club-isolation-notify.sql >/dev/null 2>&1 || { echo "not ok - rollback 0384 перед откатом 0383"; fail=1; }
# Откат 0383 (#1236 этап 3л): «Проверка баллов» и extra_set_paid снова без клуба; 0382 остается APPLIED, 0383 NOT_APPLIED;
# повторное применение снова APPLIED, тест проходит. Затем 0383 снимается перед откатом 0382.
st383() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0383_club_isolation_points_check" {print $3}'; }
echo "== rollback 0383 (db/ops/rollback-0383-club-isolation-points-check.sql)"
if [ "$(st383)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0383-club-isolation-points-check.sql >/dev/null 2>&1 \
   && [ "$(st383)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0382_club_isolation_points" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0383_club_isolation_points_check.sql >/dev/null 2>&1 \
   && [ "$(st383)" = APPLIED ] \
   && out383=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_points_check_test.sql 2>&1) \
   && ! printf '%s\n' "$out383" | grep -q '^not ok' && printf '%s\n' "$out383" | grep -q '^ok'; then
  echo "ok - rollback 0383 вернул прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out383:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0383 не отработал (0383=$(st383))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0383-club-isolation-points-check.sql >/dev/null 2>&1 || { echo "not ok - rollback 0383 перед откатом 0382"; fail=1; }
# Откат 0382 (#1236 этап 3к): дата и правила баллов снова без клуба; 0381 остается APPLIED, 0382 NOT_APPLIED;
# повторное применение снова APPLIED, тест баллов по клубам проходит. Затем 0382 снимается перед откатом 0381.
st382() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0382_club_isolation_points" {print $3}'; }
echo "== rollback 0382 (db/ops/rollback-0382-club-isolation-points.sql)"
if [ "$(st382)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0382-club-isolation-points.sql >/dev/null 2>&1 \
   && [ "$(st382)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0381_club_isolation_single" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0382_club_isolation_points.sql >/dev/null 2>&1 \
   && [ "$(st382)" = APPLIED ] \
   && out382=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_points_test.sql 2>&1) \
   && ! printf '%s\n' "$out382" | grep -q '^not ok' && printf '%s\n' "$out382" | grep -q '^ok'; then
  echo "ok - rollback 0382 вернул прежние функции баллов, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out382:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0382 не отработал (0382=$(st382))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0382-club-isolation-points.sql >/dev/null 2>&1 || { echo "not ok - rollback 0382 перед откатом 0381"; fail=1; }
# Откат 0381 (#1236 этап 3и): фото клуба снова общие, прежние функции; 0380 остается APPLIED, 0381 NOT_APPLIED;
# повторное применение снова APPLIED, тест проходит. Затем 0381 снимается перед откатом 0380.
st381() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0381_club_isolation_single" {print $3}'; }
echo "== rollback 0381 (db/ops/rollback-0381-club-isolation-single.sql)"
if [ "$(st381)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0381-club-isolation-single.sql >/dev/null 2>&1 \
   && [ "$(st381)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0380_club_isolation_players" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0381_club_isolation_single.sql >/dev/null 2>&1 \
   && [ "$(st381)" = APPLIED ] \
   && out381=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_single_test.sql 2>&1) \
   && ! printf '%s\n' "$out381" | grep -q '^not ok' && printf '%s\n' "$out381" | grep -q '^ok'; then
  echo "ok - rollback 0381 вернул общие фото и прежние функции, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out381:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0381 не отработал (0381=$(st381))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0381-club-isolation-single.sql >/dev/null 2>&1 || { echo "not ok - rollback 0381 перед откатом 0380"; fail=1; }
# Откат 0380 (#1236 этап 3з): прежние тела функций игроков, групп и отметок, 0379 остается APPLIED, 0380 NOT_APPLIED;
# повторное применение снова APPLIED, тест игроков проходит. Затем 0380 снимается перед откатом 0379.
st380() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0380_club_isolation_players" {print $3}'; }
echo "== rollback 0380 (db/ops/rollback-0380-club-isolation-players.sql)"
if [ "$(st380)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0380-club-isolation-players.sql >/dev/null 2>&1 \
   && [ "$(st380)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0379_club_isolation_payments" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0380_club_isolation_players.sql >/dev/null 2>&1 \
   && [ "$(st380)" = APPLIED ] \
   && out380=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_players_test.sql 2>&1) \
   && ! printf '%s\n' "$out380" | grep -q '^not ok' && printf '%s\n' "$out380" | grep -q '^ok'; then
  echo "ok - rollback 0380 вернул прежние функции игроков, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out380:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0380 не отработал (0380=$(st380))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0380-club-isolation-players.sql >/dev/null 2>&1 || { echo "not ok - rollback 0380 перед откатом 0379"; fail=1; }
# Откат 0379 (#1236 этап 3ж): прежние тела функций оплат и кассы, 0378 остается APPLIED, 0379 NOT_APPLIED;
# повторное применение снова APPLIED, тест оплат проходит. Затем 0379 снимается перед откатом 0378.
st379() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0379_club_isolation_payments" {print $3}'; }
echo "== rollback 0379 (db/ops/rollback-0379-club-isolation-payments.sql)"
if [ "$(st379)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0379-club-isolation-payments.sql >/dev/null 2>&1 \
   && [ "$(st379)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0378_club_isolation_sessions" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0379_club_isolation_payments.sql >/dev/null 2>&1 \
   && [ "$(st379)" = APPLIED ] \
   && out379=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_payments_test.sql 2>&1) \
   && ! printf '%s\n' "$out379" | grep -q '^not ok' && printf '%s\n' "$out379" | grep -q '^ok'; then
  echo "ok - rollback 0379 вернул прежние функции оплат, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out379:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0379 не отработал (0379=$(st379))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0379-club-isolation-payments.sql >/dev/null 2>&1 || { echo "not ok - rollback 0379 перед откатом 0378"; fail=1; }
# Откат 0378 (#1236 этап 3е): прежние тела функций занятий, 0377 остается APPLIED, 0378 NOT_APPLIED;
# повторное применение снова APPLIED, тест функций занятий проходит. Затем 0378 снимается перед откатом 0377.
st378() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0378_club_isolation_sessions" {print $3}'; }
echo "== rollback 0378 (db/ops/rollback-0378-club-isolation-sessions.sql)"
if [ "$(st378)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0378-club-isolation-sessions.sql >/dev/null 2>&1 \
   && [ "$(st378)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0377_club_isolation_events" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0378_club_isolation_sessions.sql >/dev/null 2>&1 \
   && [ "$(st378)" = APPLIED ] \
   && out378=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_sessions_test.sql 2>&1) \
   && ! printf '%s\n' "$out378" | grep -q '^not ok' && printf '%s\n' "$out378" | grep -q '^ok'; then
  echo "ok - rollback 0378 вернул прежние функции занятий, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out378:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0378 не отработал (0378=$(st378))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0378-club-isolation-sessions.sql >/dev/null 2>&1 || { echo "not ok - rollback 0378 перед откатом 0377"; fail=1; }
# Откат 0377 (#1236 этап 3д): прежние тела функций турниров, 0376 остается APPLIED, 0377 NOT_APPLIED;
# повторное применение снова APPLIED, тест функций турниров проходит. Затем 0377 снимается перед откатом 0376.
st377() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0377_club_isolation_events" {print $3}'; }
echo "== rollback 0377 (db/ops/rollback-0377-club-isolation-events.sql)"
if [ "$(st377)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0377-club-isolation-events.sql >/dev/null 2>&1 \
   && [ "$(st377)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0376_club_isolation_equipment" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0377_club_isolation_events.sql >/dev/null 2>&1 \
   && [ "$(st377)" = APPLIED ] \
   && out377=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_events_test.sql 2>&1) \
   && ! printf '%s\n' "$out377" | grep -q '^not ok' && printf '%s\n' "$out377" | grep -q '^ok'; then
  echo "ok - rollback 0377 вернул прежние функции турниров, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out377:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0377 не отработал (0377=$(st377))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0377-club-isolation-events.sql >/dev/null 2>&1 || { echo "not ok - rollback 0377 перед откатом 0376"; fail=1; }
# Откат 0376 (#1236 этап 3г): прежние тела функций экипировки, 0368 остается APPLIED, 0376 NOT_APPLIED;
# повторное применение снова APPLIED, тест функций экипировки проходит. Затем 0376 снимается перед откатом 0368.
st376() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0376_club_isolation_equipment" {print $3}'; }
echo "== rollback 0376 (db/ops/rollback-0376-club-isolation-equipment.sql)"
if [ "$(st376)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0376-club-isolation-equipment.sql >/dev/null 2>&1 \
   && [ "$(st376)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0368_club_isolation_camps" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0376_club_isolation_equipment.sql >/dev/null 2>&1 \
   && [ "$(st376)" = APPLIED ] \
   && out376=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_equipment_test.sql 2>&1) \
   && ! printf '%s\n' "$out376" | grep -q '^not ok' && printf '%s\n' "$out376" | grep -q '^ok'; then
  echo "ok - rollback 0376 вернул прежние функции экипировки, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out376:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0376 не отработал (0376=$(st376))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0376-club-isolation-equipment.sql >/dev/null 2>&1 || { echo "not ok - rollback 0376 перед откатом 0368"; fail=1; }
# Откат 0368 (#1236 этап 3в): прежние тела функций сборов, 0367 остается APPLIED, 0368 NOT_APPLIED;
# повторное применение снова APPLIED, тест функций сборов проходит. Затем 0368 снимается перед откатом 0367.
st368() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0368_club_isolation_camps" {print $3}'; }
echo "== rollback 0368 (db/ops/rollback-0368-club-isolation-camps.sql)"
if [ "$(st368)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0368-club-isolation-camps.sql >/dev/null 2>&1 \
   && [ "$(st368)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0367_club_isolation_matches" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0368_club_isolation_camps.sql >/dev/null 2>&1 \
   && [ "$(st368)" = APPLIED ] \
   && out368=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_camps_test.sql 2>&1) \
   && ! printf '%s\n' "$out368" | grep -q '^not ok' && printf '%s\n' "$out368" | grep -q '^ok'; then
  echo "ok - rollback 0368 вернул прежние функции сборов, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out368:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0368 не отработал (0368=$(st368))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0368-club-isolation-camps.sql >/dev/null 2>&1 || { echo "not ok - rollback 0368 перед откатом 0367"; fail=1; }
# Откат 0367 (#1236 этап 3б): прежние тела функций матчей, 0363 остается APPLIED, 0367 NOT_APPLIED;
# повторное применение снова APPLIED, тест функций матчей проходит. Затем 0367 снимается перед откатом 0363.
st367() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0367_club_isolation_matches" {print $3}'; }
echo "== rollback 0367 (db/ops/rollback-0367-club-isolation-matches.sql)"
if [ "$(st367)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0367-club-isolation-matches.sql >/dev/null 2>&1 \
   && [ "$(st367)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0363_club_isolation_base" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0367_club_isolation_matches.sql >/dev/null 2>&1 \
   && [ "$(st367)" = APPLIED ] \
   && out367=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_matches_test.sql 2>&1) \
   && ! printf '%s\n' "$out367" | grep -q '^not ok' && printf '%s\n' "$out367" | grep -q '^ok'; then
  echo "ok - rollback 0367 вернул прежние функции матчей, preflight NOT_APPLIED; повторное применение дает APPLIED и тест проходит"
else echo "${out367:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0367 не отработал (0367=$(st367))"; fail=1; fi
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0367-club-isolation-matches.sql >/dev/null 2>&1 || { echo "not ok - rollback 0367 перед откатом 0363"; fail=1; }
# Откат 0363 (#1236 этап 3а): политики club_isolation и помощники сняты, 0362 остается APPLIED, 0363 NOT_APPLIED;
# повторное применение снова APPLIED, тест основы изоляции проходит.
st363() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0363_club_isolation_base" {print $3}'; }
echo "== rollback 0363 (db/ops/rollback-0363-club-isolation-base.sql)"
if [ "$(st363)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0363-club-isolation-base.sql >/dev/null 2>&1 \
   && [ "$(st363)" = NOT_APPLIED ] && [ "$(st362)" = APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -c "select count(*) from pg_policies where policyname = 'club_isolation'")" = 0 ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0363_club_isolation_base.sql >/dev/null 2>&1 \
   && [ "$(st363)" = APPLIED ] \
   && out363=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_isolation_base_test.sql 2>&1) \
   && ! printf '%s\n' "$out363" | grep -q '^not ok' && printf '%s\n' "$out363" | grep -q '^ok'; then
  echo "ok - rollback 0363 снял политики club_isolation, preflight NOT_APPLIED; повторное применение дает APPLIED и тест основы проходит"
else echo "${out363:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0363 не отработал (0363=$(st363))"; fail=1; fi
# Откат 0362 (#1236 этап 2): функции 0361 возвращаются (0361 APPLIED), 0362 NOT_APPLIED; повторное применение снова APPLIED, тест этапа 2 проходит.
echo "== rollback 0362 (db/ops/rollback-0362-club-invite-login.sql)"
if [ "$(st362)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0362-club-invite-login.sql >/dev/null 2>&1 \
   && [ "$(st362)" = NOT_APPLIED ] && [ "$($PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0361_club_profile_bot" {print $3}')" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0362_club_invite_login.sql >/dev/null 2>&1 \
   && [ "$(st362)" = APPLIED ] \
   && out362=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_invite_login_test.sql 2>&1) \
   && ! printf '%s\n' "$out362" | grep -q '^not ok' && printf '%s\n' "$out362" | grep -q '^ok'; then
  echo "ok - rollback 0362 вернул паспорт 0361, preflight NOT_APPLIED; повторное применение дает APPLIED и тест этапа 2 проходит"
else echo "${out362:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0362 не отработал (0362=$(st362))"; fail=1; fi
# Откат 0361 идёт после отката 0362.
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0362-club-invite-login.sql >/dev/null 2>&1 || { echo "not ok - rollback 0362 перед откатом 0361"; fail=1; }
st361() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0361_club_profile_bot" {print $3}'; }
# Откат 0361 (#1236 1д): функции 0360 возвращаются (0360 APPLIED), 0361 NOT_APPLIED; повторное применение снова APPLIED, тест 1д проходит.
echo "== rollback 0361 (db/ops/rollback-0361-club-profile-bot.sql)"
if [ "$(st361)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0361-club-profile-bot.sql >/dev/null 2>&1 \
   && [ "$(st361)" = NOT_APPLIED ] && [ "$(st360)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0361_club_profile_bot.sql >/dev/null 2>&1 \
   && [ "$(st361)" = APPLIED ] \
   && out361=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_profile_bot_test.sql 2>&1) \
   && ! printf '%s\n' "$out361" | grep -q '^not ok' && printf '%s\n' "$out361" | grep -q '^ok'; then
  echo "ok - rollback 0361 вернул паспорт 0360, preflight NOT_APPLIED; повторное применение дает APPLIED и тест 1д проходит"
else echo "${out361:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0361 не отработал (0361=$(st361))"; fail=1; fi
# Откат 0360 идёт после отката 0361 (порядок отката обратный применению).
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0361-club-profile-bot.sql >/dev/null 2>&1 || { echo "not ok - rollback 0361 перед откатом 0360"; fail=1; }
# Откат 0360 (#1236 1б): функции 0359 возвращаются (0359 APPLIED), 0360 NOT_APPLIED; повторное применение снова APPLIED, тест 1б проходит.
echo "== rollback 0360 (db/ops/rollback-0360-club-profile-short-logo.sql)"
if [ "$(st360)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0360-club-profile-short-logo.sql >/dev/null 2>&1 \
   && [ "$(st360)" = NOT_APPLIED ] && [ "$(st359)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0360_club_profile_short_logo.sql >/dev/null 2>&1 \
   && [ "$(st360)" = APPLIED ] \
   && out360=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_profile_short_logo_test.sql 2>&1) \
   && ! printf '%s\n' "$out360" | grep -q '^not ok' && printf '%s\n' "$out360" | grep -q '^ok'; then
  echo "ok - rollback 0360 вернул паспорт 0359, preflight NOT_APPLIED; повторное применение дает APPLIED и тест 1б проходит"
else echo "${out360:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0360 не отработал (0360=$(st360))"; fail=1; fi
# Откат 0359 после отката 0360 (порядок отката обратный применению).
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0360-club-profile-short-logo.sql >/dev/null 2>&1 || { echo "not ok - rollback 0360 перед откатом 0359"; fail=1; }
if [ "$(st359)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0359-club-profile.sql >/dev/null 2>&1 \
   && [ "$(st359)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$DB" -c "select to_regclass('public.club_profile') is null and to_regprocedure('public.club_profile()') is null")" = t ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0359_club_profile.sql >/dev/null 2>&1 \
   && [ "$(st359)" = APPLIED ] \
   && out359=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/rls_club_profile_test.sql 2>&1) \
   && ! printf '%s\n' "$out359" | grep -q '^not ok' && printf '%s\n' "$out359" | grep -q '^ok'; then
  echo "ok - rollback 0359 убрал паспорт клуба, preflight NOT_APPLIED; повторное применение дает APPLIED и тест паспорта проходит"
else echo "${out359:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0359 не отработал (0359=$(st359))"; fail=1; fi
# Откат 0369 (#893): match_stats снова как в 0082 (без условия lifecycle_status), preflight NOT_APPLIED;
# повторное применение возвращает APPLIED и тест 0369 проходит.
echo "== rollback 0369 (db/ops/rollback-0369-match-stats-not-cancelled.sql)"
rb369="${DB}_rb369"
$PSQL -q -d postgres -c "drop database if exists $rb369" -c "create database $rb369"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb369" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb369" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0369: миграция $f не применилась"; fail=1; }
done
st369() { $PSQL -q -At -d "$rb369" -f db/ops/preflight.sql | awk -F'|' '$1 == "0369_match_stats_not_cancelled" {print $3}'; }
if [ "$(st369)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb369" -f db/ops/rollback-0369-match-stats-not-cancelled.sql >/dev/null 2>&1 \
   && [ "$(st369)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$rb369" -c "select prosrc not like '%lifecycle_status%' from pg_proc where oid = to_regprocedure('public.match_stats(date,date,text)')")" = t ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb369" -f db/migrations/0369_match_stats_not_cancelled.sql >/dev/null 2>&1 \
   && [ "$(st369)" = APPLIED ] \
   && out369=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb369" -f db/tests/rls_match_stats_not_cancelled_test.sql 2>&1) \
   && ! printf '%s\n' "$out369" | grep -q '^not ok' && printf '%s\n' "$out369" | grep -q '^ok'; then
  echo "ok - rollback 0369 вернул match_stats из 0082, preflight NOT_APPLIED; повторное применение дает APPLIED и тест 0369 проходит"
else echo "${out369:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0369 не отработал (0369=$(st369))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb369"
# Откат 0358 (#887): функции server_now() нет, preflight NOT_APPLIED;
# повторное применение возвращает APPLIED и тест 0358 проходит.
echo "== rollback 0358 (db/ops/rollback-0358-server-now.sql)"
rb358="${DB}_rb358"
$PSQL -q -d postgres -c "drop database if exists $rb358" -c "create database $rb358"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb358" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb358" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0358: миграция $f не применилась"; fail=1; }
done
st358() { $PSQL -q -At -d "$rb358" -f db/ops/preflight.sql | awk -F'|' '$1 == "0358_server_now" {print $3}'; }
st358_drift() {
  { printf 'begin;\n%s;\n' "$1"; cat db/ops/preflight.sql; printf '\nrollback;\n'; } |
    $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$rb358" | awk -F'|' '$1 == "0358_server_now" { print $3 }'
}

if [ "$(st358)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb358" -f db/ops/rollback-0358-server-now.sql >/dev/null 2>&1 \
   && [ "$(st358)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$rb358" -c "select to_regprocedure('public.server_now()') is null")" = t ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb358" -f db/migrations/0358_server_now.sql >/dev/null 2>&1 \
   && [ "$(st358)" = APPLIED ] \
   && out358=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb358" -f db/tests/rls_server_now_test.sql 2>&1) \
   && ! printf '%s\n' "$out358" | grep -q '^not ok' && printf '%s\n' "$out358" | grep -q '^ok'; then
  echo "ok - rollback 0358 убрал server_now(), preflight NOT_APPLIED; повторное применение дает APPLIED и тест 0358 проходит"
else echo "${out358:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0358 не отработал (0358=$(st358))"; fail=1; fi
for drift in \
  'grant execute on function public.server_now() to service_role' \
  'grant execute on function public.server_now() to authenticated with grant option' \
  'grant execute on function public.server_now() to public' \
  'alter function public.server_now() stable' \
  "create function public.server_now(integer) returns timestamptz language sql as 'select now()'"; do
  if [ "$(st358_drift "$drift")" = UNKNOWN ] && [ "$(st358)" = APPLIED ]; then
    echo "ok - 0358 preflight rejects drift and rollback preserves exact state"
  else echo "not ok - 0358 preflight accepted drift"; fail=1; fi
done
$PSQL -q -d postgres -c "drop database if exists $rb358"
# Откат 0385 (цвет клуба): сохраненный цвет удален, 0321 остается APPLIED; повторное применение возвращает APPLIED и тест проходит.
# 0428 и 0420 (Б8, Д9): бэкап, откат и возобновление 0324 узнают все версии camp_diary_write; откаты по очереди возвращают тела 0420 и 0324.
echo "== rollback 0428, 0420 (db/ops/rollback-0428-camp-diary-score-all.sql, db/ops/rollback-0420-camp-diary-parallel.sql)"
rb420="${DB}_rb420"
$PSQL -q -d postgres -c "drop database if exists $rb420" -c "create database $rb420 template $DB"
q420() { $PSQL -Xq -v ON_ERROR_STOP=1 -d "$rb420" "$@"; }
s420() { q420 -At -f db/ops/backup-diary-state.sql 2>&1 | sed -n 1p; }
p420() { q420 -At -f db/ops/preflight.sql | awk -F'|' '$1=="0324_camp_diary"||$1=="0420_camp_diary_parallel"||$1=="0428_camp_diary_score_all"{printf "%s ",$3}'; }
if a420=$(s420) && [[ "$a420" == PRESENT* ]] && [ "$(p420)" = "APPLIED APPLIED APPLIED " ] \
   && ! q420 -f db/ops/rollback-0420-camp-diary-parallel.sql 2>/dev/null \
   && q420 -f db/ops/rollback-0428-camp-diary-score-all.sql && [ "$(s420)" = "$a420" ] && [ "$(p420)" = "APPLIED APPLIED NOT_APPLIED " ] \
   && q420 -f db/ops/rollback-0420-camp-diary-parallel.sql && [ "$(s420)" = "$a420" ] && [ "$(p420)" = "APPLIED NOT_APPLIED NOT_APPLIED " ] \
   && q420 -f db/migrations/0420_camp_diary_parallel.sql && q420 -f db/migrations/0420_camp_diary_parallel.sql && [ "$(s420)" = "$a420" ] \
   && q420 -f db/migrations/0428_camp_diary_score_all.sql && q420 -f db/migrations/0428_camp_diary_score_all.sql && [ "$(s420)" = "$a420" ] \
   && q420 -f db/ops/rollback-0324-camp-diary.sql && [[ "$(s420)" == DISABLED* ]] \
   && q420 -f db/ops/resume-0324-camp-diary.sql && [ "$(s420)" = "$a420" ] && [ "$(p420)" = "APPLIED APPLIED APPLIED " ]; then
  echo "ok - 0428, 0420: откат, повторное применение, контракт бэкапа и пауза дневника"
else
  echo "not ok - 0428, 0420: откат или контракт дневника (state=$(s420), preflight=$(p420))"; fail=1
fi
$PSQL -q -d postgres -c "drop database if exists $rb420"
echo "== rollback 0385 (db/ops/rollback-0385-club-brand-color.sql)"
rb385="${DB}_rb385"
$PSQL -q -d postgres -c "drop database if exists $rb385" -c "create database $rb385"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0385: миграция $f не применилась"; fail=1; }
done
st385() { $PSQL -q -At -d "$rb385" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
if [ "$(st385 0385_club_brand_color)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -c "with c as (insert into clubs(name) values ('rb385') returning id) insert into club_settings(club_id,key,scope,value) select id,'brand.color','','#c8102e' from c" >/dev/null \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/ops/rollback-0385-club-brand-color.sql >/dev/null 2>&1 \
   && [ "$(st385 0385_club_brand_color)" = NOT_APPLIED ] && [ "$(st385 0321_club_settings_audit)" = APPLIED ] \
   && [ "$($PSQL -q -At -d "$rb385" -c "select count(*) from club_settings where key='brand.color'")" = 0 ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0385_club_brand_color.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0385_club_brand_color.sql >/dev/null 2>&1 \
   && [ "$(st385 0385_club_brand_color)" = APPLIED ] \
   && out385=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb385" -f db/tests/club_brand_color_test.sql 2>&1) \
   && ! printf '%s\n' "$out385" | grep '^not ok' >/dev/null && printf '%s\n' "$out385" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0385 убрал цвет и функцию, повторное применение дает APPLIED и тест проходит"
else echo "${out385:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0385 не отработал"; fail=1; fi
# Откат 0394 (цвет публичной карточки) на той же базе: функции нет, выдача карточки и цвет клуба (0385) на месте; применение повторяется.
echo "== rollback 0394 (db/ops/rollback-0394-public-card-color.sql)"
if [ "$(st385 0394_public_card_color)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/ops/rollback-0394-public-card-color.sql >/dev/null 2>&1 \
   && [ "$(st385 0394_public_card_color)" = NOT_APPLIED ] && [ "$(st385 0385_club_brand_color)" = APPLIED ] \
   && [ "$(st385 0283_player_card_link_theme)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0394_public_card_color.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0394_public_card_color.sql >/dev/null 2>&1 \
   && [ "$(st385 0394_public_card_color)" = APPLIED ] \
   && out394=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb385" -f db/tests/public_card_color_test.sql 2>&1) \
   && ! printf '%s\n' "$out394" | grep '^not ok' >/dev/null && printf '%s\n' "$out394" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0394 убрал функцию, повторное применение дает APPLIED и тест проходит"
else echo "${out394:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0394 не отработал"; fail=1; fi
# Откат 0389 (фото в публичной ссылке) на той же базе: колонки и функции нет, ссылка (0283) и цвет (0394) на месте; применение повторяется.
echo "== rollback 0389 (db/ops/rollback-0389-player-card-link-photo.sql)"
if [ "$(st385 0389_player_card_link_photo)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/ops/rollback-0389-player-card-link-photo.sql >/dev/null 2>&1 \
   && [ "$(st385 0389_player_card_link_photo)" = NOT_APPLIED ] && [ "$(st385 0283_player_card_link_theme)" = APPLIED ] \
   && [ "$(st385 0394_public_card_color)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0389_player_card_link_photo.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0389_player_card_link_photo.sql >/dev/null 2>&1 \
   && [ "$(st385 0389_player_card_link_photo)" = APPLIED ] \
   && out389=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb385" -f db/tests/rls_player_card_link_photo_test.sql 2>&1) \
   && ! printf '%s\n' "$out389" | grep '^not ok' >/dev/null && printf '%s\n' "$out389" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0389 убрал фото из ссылки, повторное применение дает APPLIED и тест проходит"
else echo "${out389:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0389 не отработал"; fail=1; fi
# 0449 (контур игрока на фото): без нее строка NOT_APPLIED; откат убирает таблицу, триггер и функции, фото на месте; повторное применение проходит.
preflight_partial "без 0449" '0449_player_photo_mask' 0449_player_photo_mask
echo "== rollback 0449 (db/ops/rollback-0449-player-photo-mask.sql)"
if [ "$(st385 0449_player_photo_mask)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/ops/rollback-0449-player-photo-mask.sql >/dev/null 2>&1 \
   && [ "$(st385 0449_player_photo_mask)" = NOT_APPLIED ] && [ "$(st385 0271_player_photo)" = APPLIED ] && [ "$(st385 0389_player_card_link_photo)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0449_player_photo_mask.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0449_player_photo_mask.sql >/dev/null 2>&1 \
   && [ "$(st385 0449_player_photo_mask)" = APPLIED ] \
   && out449=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb385" -f db/tests/rls_player_photo_mask_test.sql 2>&1) \
   && ! printf '%s\n' "$out449" | grep '^not ok' >/dev/null && printf '%s\n' "$out449" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0449 убрал контуры, фото на месте, повторное применение дает APPLIED и тест проходит"
else echo "${out449:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0449 не отработал"; fail=1; fi
# 0453 — откат только подсказки, затем повторное применение.
echo "== rollback 0453 (db/ops/rollback-0453-parent-debt-status.sql)"
if [ "$(st385 0453_parent_debt_status)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/ops/rollback-0453-parent-debt-status.sql >/dev/null 2>&1 \
   && [ "$(st385 0453_parent_debt_status)" = NOT_APPLIED ] \
   && [ "$(st385 0406_guest_visit_waived_debt)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0453_parent_debt_status.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb385" -f db/migrations/0453_parent_debt_status.sql >/dev/null 2>&1 \
   && [ "$(st385 0453_parent_debt_status)" = APPLIED ] \
   && out451=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$rb385" -f db/tests/rls_parent_debt_status_test.sql 2>&1) \
   && ! printf '%s\n' "$out451" | grep '^not ok' >/dev/null && printf '%s\n' "$out451" | grep '^ok' >/dev/null; then
  echo "ok - rollback 0453 убрал только подсказку, повторное применение дает APPLIED и тест проходит"
else echo "${out451:-}" | grep -E '^not ok|ERROR' || true; echo "not ok - rollback 0453 не отработал"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb385"
# 0390 («Не придем»): на базе без неё строка NOT_APPLIED; откат убирает функции, но оставляет предупреждения; повторное применение дает APPLIED.
preflight_partial "без 0412" '0412_parent_history_opening_balance' 0412_parent_history_opening_balance
preflight_partial "без 0390, 0391 и 0392" '0390_training_absences|0391_missed_trainings|0392_child_month' 0390_training_absences 0391_missed_trainings 0392_child_month
preflight_partial "без 0390, 0391, 0392 и 0397" '0390_training_absences|0391_missed_trainings|0392_child_month|0397_quarter_summary' 0390_training_absences 0391_missed_trainings 0392_child_month 0397_quarter_summary
echo "== rollback 0390 (db/ops/rollback-0390-training-absences.sql)"
rb390="${DB}_rb390"
$PSQL -q -d postgres -c "drop database if exists $rb390" -c "create database $rb390"
$PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/tests/setup_local.sql
for f in db/migrations/*.sql; do
  $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f "$f" >/dev/null 2>&1 || { echo "not ok - rollback 0390: миграция $f не применилась"; fail=1; }
done
# 0397 (итоги за 3 месяца): 0392 помечена SUPERSEDED; откат убирает функции периода, 0390 остается APPLIED; 0397 и 0392 применяются повторно.
# После блока 0397 откачена, а 0392 применена заново: дальше проверяются откаты 0390–0392.
st397() { $PSQL -q -At -d "$rb390" -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
f397=db/migrations/0397_quarter_summary.sql
if [ "$(st397 0397_quarter_summary)" = APPLIED ] && [ "$(st397 0392_child_month)" = SUPERSEDED ] && [ "$(st397 0390_training_absences)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/ops/rollback-0397-quarter-summary.sql >/dev/null 2>&1 \
   && [ "$(st397 0397_quarter_summary)" = NOT_APPLIED ] && [ "$(st397 0392_child_month)" = NOT_APPLIED ] && [ "$(st397 0390_training_absences)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f "$f397" >/dev/null 2>&1 && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f "$f397" >/dev/null 2>&1 \
   && [ "$(st397 0397_quarter_summary)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/ops/rollback-0397-quarter-summary.sql >/dev/null 2>&1 \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/migrations/0392_child_month.sql >/dev/null 2>&1 \
   && [ "$(st397 0392_child_month)" = APPLIED ] && [ "$(st397 0397_quarter_summary)" = NOT_APPLIED ]; then
  echo "ok - rollback 0397 убрал функции периода, повторное применение дает APPLIED, 0392 возвращается"
else echo "not ok - rollback 0397 не отработал ($(st397 0397_quarter_summary), 0392: $(st397 0392_child_month))"; fail=1; fi
st390() { $PSQL -q -At -d "$rb390" -f db/ops/preflight.sql | awk -F'|' '$1 == "0390_training_absences" {print $3}'; }
if [ "$(st390)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -c "insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c390', 'К'); insert into players (id, club_id, full_name, status) values ('00000000-0000-0000-0000-00000000d390', '00000000-0000-0000-0000-00000000c390', 'Т', 'active'); insert into training_absences (player_id, day) values ('00000000-0000-0000-0000-00000000d390', date '2027-01-01')" \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/ops/rollback-0390-training-absences.sql >/dev/null 2>&1 \
   && [ "$(st390)" = NOT_APPLIED ] \
   && [ "$($PSQL -q -At -d "$rb390" -c "select count(*) from training_absences")" = 1 ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/migrations/0390_training_absences.sql >/dev/null 2>&1 \
   && [ "$(st390)" = APPLIED ] && [ "$($PSQL -q -At -d "$rb390" -c "select count(*) from training_absences")" = 1 ]; then
  echo "ok - rollback 0390 убрал функции и сохранил предупреждения, повторное применение дает APPLIED"
else echo "not ok - rollback 0390 не отработал ($(st390))"; fail=1; fi
# 0391 («Давно не были»): откат убирает функцию, повторное применение возвращает APPLIED.
st391() { $PSQL -q -At -d "$rb390" -f db/ops/preflight.sql | awk -F'|' '$1 == "0391_missed_trainings" {print $3}'; }
if [ "$(st391)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/ops/rollback-0391-missed-trainings.sql >/dev/null 2>&1 \
   && [ "$(st391)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/migrations/0391_missed_trainings.sql >/dev/null 2>&1 \
   && [ "$(st391)" = APPLIED ]; then
  echo "ok - rollback 0391 убрал функцию, повторное применение дает APPLIED"
else echo "not ok - rollback 0391 не отработал ($(st391))"; fail=1; fi
# 0392 («Месяц ребенка»): откат убирает функции и сохраняет слова тренеров.
st392() { $PSQL -q -At -d "$rb390" -f db/ops/preflight.sql | awk -F'|' '$1 == "0392_child_month" {print $3}'; }
if [ "$(st392)" = APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -c "insert into player_month_notes (player_id, month, note) values ('00000000-0000-0000-0000-00000000d390', date '2027-01-01', 'Слово')" \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/ops/rollback-0392-child-month.sql >/dev/null 2>&1 \
   && [ "$(st392)" = NOT_APPLIED ] \
   && $PSQL -q -v ON_ERROR_STOP=1 -d "$rb390" -f db/migrations/0392_child_month.sql >/dev/null 2>&1 \
   && [ "$(st392)" = APPLIED ] && [ "$($PSQL -q -At -d "$rb390" -c "select count(*) from player_month_notes")" = 1 ]; then
  echo "ok - rollback 0392 убрал функции и сохранил слова тренеров, повторное применение дает APPLIED"
else echo "not ok - rollback 0392 не отработал ($(st392))"; fail=1; fi
$PSQL -q -d postgres -c "drop database if exists $rb390"
echo "== db/tests/migration_0405_equipment_product_identity.sh"
DB_NAME="$DB" PSQL="$PSQL" bash db/tests/migration_0405_equipment_product_identity.sh || fail=1
$PSQL -q -d postgres -c "drop database if exists $DB"
[ "$fail" = 0 ] && echo "Все тесты доступа прошли" || { echo "ЕСТЬ ПАДЕНИЯ"; exit 1; }
