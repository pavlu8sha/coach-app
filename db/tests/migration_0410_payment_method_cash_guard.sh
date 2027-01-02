#!/usr/bin/env bash
# 0410 exact predecessor, CRLF, ACL drift, and atomic rollback on a private clone.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
clone="${DB}_0410_${BASHPID}_${RANDOM}"
$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database \"$clone\" template \"$DB\""
trap '$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "drop database \"$clone\""' EXIT
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$clone" "$@"; }
st() { q -f db/ops/preflight.sql | awk -F'|' '$1=="0410_payment_method_cash_guard" {print $3}'; }
migration=db/migrations/0410_payment_method_cash_guard.sql
rollback=db/ops/rollback-0410-payment-method-cash-guard.sql
pair() { q -c "select md5(replace(p.prosrc,chr(13)||chr(10),chr(10))) from pg_proc p where p.oid in ('public.payment_set_method(uuid,text,text)'::regprocedure,'public.payments_check_cancel()'::regprocedure) order by proname" | paste -sd'|' -; }
expect() { [[ "$1" == "$2" ]] || { echo "not ok - $3: wanted $2, got $1"; exit 1; }; echo "ok - $3"; }
refuse() { local out before after; before=$(pair); if out=$(q -f "$1" 2>&1); then echo "not ok - $2 unexpectedly succeeded"; exit 1; fi; [[ "$out" == *'55000:'* ]] || { echo "$out"; exit 1; }; after=$(pair); expect "$after" "$before" "$2 atomic refusal"; }
old='ff4c5f375fe8d417e2f06db6008c4d74|0053caa5ac45202b237f888661b31d2a'
new='2df96570f62785f4ce3f4ac959301536|9efa6eba6b485fa0396aee9e350a7c87'
expect "$(st)" APPLIED 'full candidate applied'
expect "$(pair)" "$new" 'exact new body pair'
# 0491 (#1325) changes cash_settlement_overview, which 0410 pins: roll back newer migrations first.
if [ "$(q -c "select to_regprocedure('owner_private.camp_guest_name(uuid)') is not null")" = t ]; then q -f db/ops/rollback-0491-camp-guest-cash.sql; expect "$(st)" APPLIED '0410 stays applied after rollback 0491'; fi
q -f "$rollback"; expect "$(st)" NOT_APPLIED 'rollback returns NOT_APPLIED'; expect "$(pair)" "$old" 'exact old pair restored'
old_cancel=$(q -c "select pg_get_functiondef('public.payments_check_cancel()'::regprocedure)")
# Unknown grants are rejected, without mutating either body.
q -c 'grant execute on function public.payment_set_method(uuid,text,text) to pg_read_all_stats'
expect "$(st)" UNKNOWN 'arbitrary role grant marked UNKNOWN'
refuse "$migration" 'arbitrary role'
q -c 'revoke execute on function public.payment_set_method(uuid,text,text) from pg_read_all_stats'
q -c 'grant execute on function public.payment_set_method(uuid,text,text) to authenticated with grant option'
expect "$(st)" UNKNOWN 'grant option marked UNKNOWN'
refuse "$migration" 'grant option'
q -c 'revoke grant option for execute on function public.payment_set_method(uuid,text,text) from authenticated'
q -c 'alter table public.payments disable trigger payments_check_cancel'
expect "$(st)" UNKNOWN 'disabled predecessor trigger marked UNKNOWN'
refuse "$migration" 'disabled predecessor trigger'
q -c 'alter table public.payments enable trigger payments_check_cancel'
audit_def=$(q -c "select pg_get_functiondef('public.payment_history_audit()'::regprocedure)")
q -c "do \$\$ declare p record; begin select oid,prosrc into p from pg_proc where oid='public.payment_history_audit()'::regprocedure; execute replace(pg_get_functiondef(p.oid),p.prosrc,p.prosrc||chr(10)||'-- synthetic drift'); end \$\$;"
expect "$(st)" UNKNOWN 'audit body drift marked UNKNOWN'
refuse "$migration" 'audit body drift'
q -c "$audit_def"
# Convert known predecessor bodies to CRLF pairs exactly, as in existing SQL-editor installations.
q <<'SQL'
do $crlf$
declare p record;
begin
 for p in select oid,prosrc from pg_proc where oid in (
   'public.payment_set_method(uuid,text,text)'::regprocedure,'public.payments_check_cancel()'::regprocedure,
   'public.cash_refund_issue(text,uuid,numeric,text,uuid)'::regprocedure,
   'public.cash_handover_create(jsonb,text,uuid)'::regprocedure,
   'public.cash_handover_cancel(uuid,uuid)'::regprocedure,
   'public.cash_handover_decide(uuid,boolean,jsonb,text,uuid)'::regprocedure,
   'public.cash_handover_assign(text,uuid,uuid,text)'::regprocedure,
   'public.cash_refund_void(uuid,text,uuid)'::regprocedure,
   'public.cash_settlement_overview()'::regprocedure,
   'public.club_event_current_club()'::regprocedure,
   'public.payment_history_audit()'::regprocedure)
 loop
   execute replace(pg_get_functiondef(p.oid),p.prosrc,replace(p.prosrc,chr(10),chr(13)||chr(10)));
 end loop;
end $crlf$;
SQL
expect "$(pair)" "$old" 'CRLF preserves exact predecessor fingerprint'
expect "$(q -c "select count(*) from pg_proc where oid in ('public.payment_set_method(uuid,text,text)'::regprocedure,'public.payments_check_cancel()'::regprocedure) and position(chr(13)||chr(10) in prosrc)>0")" 2 'raw predecessor body contains CRLF'
# Simulate only legitimate older direct service_role default grant; never restore it on rollback.
q -c 'grant execute on function public.payment_set_method(uuid,text,text) to service_role'
expect "$(st)" NOT_APPLIED 'known legacy direct service_role grant still installable'
q -f "$migration"; expect "$(st)" APPLIED 'CRLF and old known grant accepted'
expect "$(q -c "select has_function_privilege('service_role','public.payment_set_method(uuid,text,text)','execute')")" f 'service_role execute revoked without broadening other rights'
q -f "$migration"; expect "$(st)" APPLIED 'safe reapply'
new_cancel=$(q -c "select pg_get_functiondef('public.payments_check_cancel()'::regprocedure)")
q -c "$old_cancel"; expect "$(st)" UNKNOWN 'mixed old/new pair marked UNKNOWN'
refuse "$migration" 'mixed pair install'; refuse "$rollback" 'mixed pair rollback'
q -c "$new_cancel"; expect "$(st)" APPLIED 'exact pair restored'
q -c 'alter function public.payment_set_method(uuid,text,text) set search_path=public,pg_temp'
expect "$(st)" UNKNOWN 'changed function metadata detected'
refuse "$rollback" 'metadata drift rollback'
q -c "alter function public.payment_set_method(uuid,text,text) set search_path=''"
q -f "$rollback"; expect "$(st)" NOT_APPLIED 'rollback leaves guarded old pair'
expect "$(q -c "select has_function_privilege('service_role','public.payment_set_method(uuid,text,text)','execute')")" f 'rollback never widens service_role'
q -f "$migration"; expect "$(st)" APPLIED 'exact reapply succeeds'
