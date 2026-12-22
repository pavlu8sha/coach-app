#!/usr/bin/env bash
# Exact 0347 predecessor, ACL/path drift, rollback/reapply on a disposable clone.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
clone="${DB}_0347_${BASHPID}_${RANDOM}"
$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database \"$clone\" template \"$DB\""
trap '$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "drop database \"$clone\""' EXIT
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$clone" "$@"; }
st() { q -f db/ops/preflight.sql | awk -F'|' '$1=="0347_club_event_cancelled_debt" {print $3}'; }
mig=db/migrations/0347_club_event_cancelled_debt.sql
rollback=db/ops/rollback-0347-club-event-cancelled-debt.sql
snapshot() { q -c "select p.oid::regprocedure, md5(replace(p.prosrc,chr(13)||chr(10),chr(10))),p.proconfig,p.proacl,p.proowner from pg_proc p where p.oid in ('public.club_event_get(uuid)'::regprocedure,'public.club_event_participants_list(uuid,text)'::regprocedure,'public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,'public.service_payments_event_guard()'::regprocedure) order by p.proname"; }
expect() { [[ "$1" == "$2" ]] || { echo "not ok - $3: expected $2, got $1"; exit 1; }; echo "ok - $3"; }
refuse() { local before after out; before=$(snapshot); if out=$(q -f "$1" 2>&1); then echo "not ok - $2 unexpectedly succeeded"; exit 1; fi; [[ "$out" == *'55000:'* ]] || { echo "$out"; exit 1; }; after=$(snapshot); expect "$after" "$before" "$2 atomic refusal"; }
expect "$(st)" APPLIED 'full exact candidate'
final=$(snapshot)
q -f "$rollback"; expect "$(st)" NOT_APPLIED 'rollback exact predecessor'
original=$(snapshot)
q -c 'grant execute on function public.club_event_get(uuid) to pg_read_all_stats'
expect "$(st)" UNKNOWN 'unknown EXECUTE role is not accepted'
refuse "$mig" 'unknown direct role';
q -c 'revoke execute on function public.club_event_get(uuid) from pg_read_all_stats'
q -c 'grant execute on function public.club_event_pay(uuid,uuid,numeric,text,date,uuid) to authenticated with grant option'
expect "$(st)" UNKNOWN 'grant option drift'
refuse "$mig" 'grant option';
q -c 'revoke grant option for execute on function public.club_event_pay(uuid,uuid,numeric,text,date,uuid) from authenticated'
q -c 'alter table public.service_payments disable trigger service_payments_event_guard'
expect "$(st)" UNKNOWN 'disabled trigger is not accepted'
refuse "$mig" 'disabled trigger';
q -c 'alter table public.service_payments enable trigger service_payments_event_guard'
expect "$(snapshot)" "$original" 'original bodies metadata ACL restored'
# SQL editor CRLF transport preserves exact normalized fingerprints.
q <<'SQL'
do $crlf$
declare p record;
begin
  for p in select oid,prosrc from pg_proc where oid in ('public.club_event_get(uuid)'::regprocedure,
    'public.club_event_participants_list(uuid,text)'::regprocedure,'public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,
    'public.service_payments_event_guard()'::regprocedure)
  loop execute replace(pg_get_functiondef(p.oid),p.prosrc,replace(p.prosrc,chr(10),chr(13)||chr(10))); end loop;
end $crlf$;
SQL
expect "$(st)" NOT_APPLIED 'CRLF old exact bodies'
q -f "$mig"; expect "$(st)" APPLIED 'exact apply from CRLF predecessor'
expect "$(snapshot)" "$final" 'four new exact bodies metadata ACL preserved'
q -c 'alter function public.club_event_get(uuid) set search_path=public'
expect "$(st)" UNKNOWN 'path drift marked UNKNOWN'
refuse "$rollback" 'changed path rollback'
q -c "alter function public.club_event_get(uuid) set search_path=''"
q -f "$rollback"; expect "$(st)" NOT_APPLIED 'second rollback'
q -f "$mig"; expect "$(st)" APPLIED 'second apply'
expect "$(snapshot)" "$final" 'exact final snapshot'
