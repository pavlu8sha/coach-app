#!/usr/bin/env bash
# 0351 (#723, закрытие без оплаты): права на базе с привилегиями по умолчанию Supabase, preflight до и после, откат и повторное применение.
# Запуск из scripts/run-db-tests.sh (своя база ${DB_NAME}_w723, основная база не трогается).
set -euo pipefail
DB="${DB_NAME:-kickstart_test}_w723"
PSQL="${PSQL:-psql}"
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
st() { $PSQL -q -At -d "$DB" -f db/ops/preflight.sql | awk -F'|' '$1 == "0351_service_waive" {print $3}'; }

$PSQL -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/tests/setup_local.sql
# как в Supabase: новые функции и таблицы схемы public сразу получают права anon, authenticated, service_role
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role" \
  -c "alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role"
for f in db/migrations/*.sql; do
  [ "$f" = db/migrations/0351_service_waive.sql ] && continue
  $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f" >/dev/null 2>&1 || bad "миграция $f не применилась"
done
[ "$(st)" = "NOT_APPLIED" ] && ok "preflight без 0351: NOT_APPLIED" || bad "preflight без 0351: '$(st)'"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0351_service_waive.sql >/dev/null 2>&1 || bad "0351 не применилась"
[ "$(st)" = "APPLIED" ] && ok "preflight с 0351: APPLIED" || bad "preflight с 0351: '$(st)'"

acl=$(q -c "select string_agg(r || ':' || f || ':' || has_function_privilege(r, f::regprocedure, 'execute'), ' ' order by f, r)
  from unnest(array['public.extra_waive(uuid,uuid,text,text)', 'public.own_visit_waive(uuid,uuid,text,text)', 'public.service_waive_args_ok(text,text)',
                    'public.parent_dues_with_payment_status()', 'public.extra_set_paid(uuid,uuid,boolean,text,numeric,date)',
                    'public.own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)', 'public.booking_board()', 'public.player_visit_month(uuid,date)']) f,
       unnest(array['anon', 'authenticated']) r")
for f in extra_waive own_visit_waive service_waive_args_ok parent_dues_with_payment_status extra_set_paid own_visit_set_paid booking_board player_visit_month; do
  echo "$acl" | tr ' ' '\n' | grep -q "^anon:public.$f(.*:false$" && ok "Supabase: anon не вызывает $f" || bad "Supabase: anon вызывает $f"
done
for f in extra_waive own_visit_waive parent_dues_with_payment_status extra_set_paid own_visit_set_paid; do
  echo "$acl" | tr ' ' '\n' | grep -q "^authenticated:public.$f(.*:true$" && ok "Supabase: authenticated вызывает $f" || bad "Supabase: authenticated не вызывает $f"
done
echo "$acl" | tr ' ' '\n' | grep -q "^authenticated:public.service_waive_args_ok(.*:false$" && ok "Supabase: служебная service_waive_args_ok недоступна authenticated" || bad "Supabase: service_waive_args_ok доступна authenticated"

# Откат: с закрытой записью отказывается, без неё возвращает прежнее; повторное применение проходит
q <<'SQL' >/dev/null
insert into clubs (id, name) values ('00000000-0000-0000-0000-00007231c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('00000000-0000-0000-0000-00007231a001', 972311, 'Админ', true, '00000000-0000-0000-0000-00007231c001');
insert into players (id, club_id, full_name, status) values ('00000000-0000-0000-0000-00007231d001', '00000000-0000-0000-0000-00007231c001', 'Игрок', 'active');
insert into extra_sessions (id, club_id, starts_on, amount, place) values ('00000000-0000-0000-0000-00007231f001', '00000000-0000-0000-0000-00007231c001', '2026-11-10', 30, 'Исани');
insert into extra_bookings (session_id, player_id) values ('00000000-0000-0000-0000-00007231f001', '00000000-0000-0000-0000-00007231d001');
select set_config('role', 'authenticated', false), set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00007231a001","role":"authenticated"}', false);
select extra_waive('00000000-0000-0000-0000-00007231f001', '00000000-0000-0000-0000-00007231d001', 'club_free');
SQL
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0351-service-waive.sql >/dev/null 2>&1; then bad "откат 0351 прошёл при закрытой записи"
else ok "откат 0351 отказывается, пока есть закрытые без оплаты записи"; fi
[ "$(st)" = "APPLIED" ] && ok "после отказа отката 0351 на месте" || bad "после отказа отката: '$(st)'"
q -c "update extra_bookings set paid = false, paid_amount = null, waived_reason = null, waived_comment = null, waived_by = null, waived_at = null" >/dev/null
if $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/ops/rollback-0351-service-waive.sql >/dev/null 2>&1; then ok "откат 0351 без закрытых записей прошёл"; else bad "откат 0351 не прошёл"; fi
[ "$(st)" = "NOT_APPLIED" ] && ok "после отката preflight: NOT_APPLIED" || bad "после отката preflight: '$(st)'"
left=$(q -c "select count(*) from information_schema.columns where table_schema = 'public' and column_name like 'waived_%' and table_name in ('extra_bookings', 'own_visits')")
[ "$left" = 0 ] && ok "после отката полей закрытия нет" || bad "после отката осталось полей: $left"
body=$(q -c "select count(*) from pg_proc where proname in ('extra_set_paid', 'own_visit_set_paid', 'parent_dues', 'parent_dues_with_payment_status', 'player_visit_month', 'booking_cancel', 'extra_cancel_session', 'booking_board') and pronamespace = 'public'::regnamespace and prosrc like '%waived%'")
[ "$body" = 0 ] && ok "после отката тела функций прежние" || bad "после отката в $body функциях осталось waived"
[ "$(q -c "select has_function_privilege('anon', 'public.parent_dues_with_payment_status()', 'execute')")" = f ] && ok "после отката parent_dues_with_payment_status недоступна anon" || bad "после отката parent_dues_with_payment_status доступна anon"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0351_service_waive.sql >/dev/null 2>&1 && ok "0351 применяется повторно после отката" || bad "0351 не применилась после отката"
[ "$(st)" = "APPLIED" ] && ok "после повторного применения APPLIED" || bad "после повторного применения: '$(st)'"

$PSQL -q -d postgres -c "drop database if exists $DB"
exit $fail
