#!/usr/bin/env bash
# 0480 (Г1, Г12, Г13): preflight на частичной установке, откат пустой и после использования, повторное применение, повтор 0429. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig480"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "$T"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
M=0480_camp_guest_web
RB=db/ops/rollback-0480-camp-guest-web.sql
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$M" '$1 == m {print $3}'; }
# Все прежние функции, данные сборов и права на таблицы сборов
legacy() { q -c "select md5(jsonb_build_array(
  (select jsonb_agg(jsonb_build_array(p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), p.proacl) order by p.oid::regprocedure::text) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname not like 'camp\_guest\_%' and p.proname <> 'camp_my_applications' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
  (select jsonb_agg(jsonb_build_array(c.relname, c.relacl, c.relrowsecurity) order by c.relname) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname not like 'camp\_guest\_%'),
  (select jsonb_agg(to_jsonb(t) order by t.id) from camps t), (select jsonb_agg(to_jsonb(t) order by t.id) from camp_applications t), (select jsonb_agg(to_jsonb(t) order by t.id) from camp_participants t))::text)"; }
# На копии остались данные concurrency_camp_guest_web.sh: сначала убрать их
q -c "delete from camp_guest_requests" -c "delete from camp_guest_intake"
[ "$(st)" = APPLIED ] && ok "0480 на полной базе APPLIED" || bad "0480 на полной базе: $(st)"
before=$(legacy)
q -f $RB && [ "$(st)" = NOT_APPLIED ] && [ "$(legacy)" = "$before" ] && ok "пустой откат: NOT_APPLIED, прежние функции, строки и права на месте" || bad "пустой откат"
q -f $RB && ok "повторный откат проходит" || bad "повторный откат"
q -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role" -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f db/migrations/$M.sql && q -f db/migrations/$M.sql && [ "$(st)" = APPLIED ] && [ "$(legacy)" = "$before" ] && [ "$(q -c "select count(*) from camp_guest_intake")" = 0 ] \
  && ok "двойное применение с правами Supabase: APPLIED, прием закрыт у всех сборов, прежнее не изменилось" || bad "применение с правами Supabase: $(st)"
own() { q -c "select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'camp\_guest\_%' or p.proname = 'camp_my_applications')"; }
o=$(own); q -f db/migrations/0429_club_time_zone.sql && [ "$(own)" = "$o" ] && [ "$(st)" = APPLIED ] && ok "повтор 0429 функции 0480 не меняет" || bad "повтор 0429"
broken() { # $1 что сломано, $2 сломать, $3 вернуть
  q -c "$2"; local a; a=$(st); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"
}
broken "выключенный триггер" "alter table camp_applications disable trigger camp_guest_decision_guard" "alter table camp_applications enable trigger camp_guest_decision_guard"
broken "выключенный RLS" "alter table camp_guest_requests disable row level security" "alter table camp_guest_requests enable row level security"
broken "право на таблицу" "grant select on camp_guest_requests to service_role" "revoke select on camp_guest_requests from service_role"
broken "подтверждение, открытое anon" "grant execute on function camp_guest_confirm_by_telegram(text, bigint, uuid, uuid, text) to anon" "revoke execute on function camp_guest_confirm_by_telegram(text, bigint, uuid, uuid, text) from anon"
broken "форма, закрытая для anon" "revoke execute on function camp_guest_form(text) from anon" "grant execute on function camp_guest_form(text) to anon"
broken "нет статуса" "alter function camp_my_applications() rename to camp_my_applications_off" "alter function camp_my_applications_off() rename to camp_my_applications"
camp=$(q -c "select id from camps where slug = 'race-480'")
[ -n "$camp" ] && ok "данные для отказа отката есть" || bad "нет сбора race-480 от concurrency_camp_guest_web.sh"
q -c "insert into camp_guest_intake (camp_id) values ('$camp')"
if q -f $RB; then bad "откат прошел при открытом приеме"; else grep -q '0480 rollback blocked' "$T/err" && [ "$(st)" = APPLIED ] && ok "откат при открытом приеме отказывает" || bad "откат при открытом приеме: другая причина"; fi
q -c "delete from camp_guest_intake" -c "insert into camp_guest_requests (code_hash, camp_id, consent_version, application_id, confirmed_at) select '\x01', a.camp_id, 'camp-guest-1', a.id, now() from camp_applications a where a.camp_id = '$camp' limit 1"
if q -f $RB; then bad "откат удалил согласие"; else grep -q '0480 rollback blocked' "$T/err" && [ "$(q -c "select count(*) from camp_guest_requests")" = 1 ] && ok "откат после использования отказывает, согласие на месте" || bad "откат после использования: другая причина"; fi
q -f db/migrations/$M.sql && [ "$(q -c "select count(*) from camp_guest_requests")" = 1 ] && [ "$(st)" = APPLIED ] && ok "повторное применение сохраняет записи" || bad "повторное применение с записями"
exit $fail
