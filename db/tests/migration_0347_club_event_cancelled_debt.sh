#!/usr/bin/env bash
# 0347 (#1234): откат, повтор, отказ при чужой правке, любой порядок с заменой часового пояса (0429). Работает на одноразовой копии базы.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
clone="${DB}_0347_${BASHPID}"
$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database \"$clone\" template \"$DB\""
trap '$PSQL -Xq -d postgres -c "drop database \"$clone\""' EXIT
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$clone" "$@"; }
st() { q -f db/ops/preflight.sql | awk -F'|' '$1=="0347_club_event_cancelled_debt" {print $3}'; }
mig=db/migrations/0347_club_event_cancelled_debt.sql
rollback=db/ops/rollback-0347-club-event-cancelled-debt.sql
fns="'public.club_event_get(uuid)'::regprocedure,'public.club_event_participants_list(uuid,text)'::regprocedure,'public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,'public.service_payments_event_guard()'::regprocedure"
snap() { q -c "select p.proname, md5(p.prosrc), p.proconfig, p.proacl, p.proowner from pg_proc p where p.oid in ($fns) order by 1"; }
expect() { [[ "$1" == "$2" ]] || { echo "not ok - 0347: $3: ожидалось $2, получено $1"; exit 1; }; echo "ok - 0347: $3"; }
# Та же замена, что делает 0429 (#1440): время по часам клуба вместо Тбилиси.
zone() { q -c "do \$\$ declare r record; begin for r in select oid from pg_proc where oid in ($fns) loop
  execute regexp_replace(pg_get_functiondef(r.oid), '\mtbilisi_day\((?!\(select )', 'tbilisi_day((select now()) + 0 * ', 'g'); end loop; end \$\$" >/dev/null; }

expect "$(st)" APPLIED 'полная база'
# 0479 (#1228) правит те же функции поверх 0347: на копии она снимается первой, как и при настоящем откате.
if [ -n "$(q -c "select to_regprocedure('public.club_event_refund_sources(uuid,uuid)')")" ]; then q -f db/ops/rollback-0484-club-event-refund-key.sql; q -f db/ops/rollback-0479-club-event-refunds.sql; fi
expect "$(st)" APPLIED 'после снятия 0479'
final=$(snap)
q -f "$mig"; expect "$(snap)" "$final" 'повторное применение ничего не меняет'
q -f "$rollback"; expect "$(st)" NOT_APPLIED 'после отката NOT_APPLIED'
back=$(snap)
expect "$(q -c "select count(*) from pg_proc where oid in ($fns) and (prosrc like '%obligation_cancelled%' or prosrc like '%participant_status%' or proconfig <> array['search_path=\"\"'])")" 0 'откат убрал расчет и оставил безопасный search_path'
q -f "$rollback"; expect "$(snap)" "$back" 'повторный откат ничего не меняет'
q -f "$mig"; expect "$(snap)" "$final" 'применение после отката дает то же состояние'

# Порядок: пояс после 0347 и пояс до 0347 дают один текст функций.
zone; expect "$(st)" APPLIED 'замена часового пояса после 0347 не сбивает preflight'
zoned=$(snap)
q -f "$rollback"; q -f "$mig"; expect "$(snap)" "$zoned" 'порядок с заменой часового пояса любой'

# Чужая правка места расчета: отказ целиком.
q -f "$rollback"
q -c "do \$\$ begin execute replace(pg_get_functiondef('public.club_event_get(uuid)'::regprocedure), 'coalesce(sum(greatest(b.price - b.counted, 0)), 0)', 'coalesce(sum(b.price), 0)'); end \$\$"
changed=$(snap)
if out=$(q -f "$mig" 2>&1); then echo 'not ok - 0347: применилась поверх чужой правки'; exit 1; fi
[[ "$out" == *'место расчета долга найдено 0 раз'* ]] || { echo "$out"; echo 'not ok - 0347: неожиданная причина отказа'; exit 1; }
expect "$(snap)" "$changed" 'отказ при чужой правке не меняет ни одной функции'
