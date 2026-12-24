#!/usr/bin/env bash
# #1322 partial safety: actual two-client races on disposable fixture DB only.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" "$@"; }
i() { printf '0410-race:%s' "$1" | md5sum | cut -d' ' -f1; }
tmp=$(mktemp -d); A=''; B=''
cleanup() {
  if [[ -n "$A" ]]; then kill "$A" 2>/dev/null || true; wait "$A" 2>/dev/null || true; fi
  if [[ -n "$B" ]]; then kill "$B" 2>/dev/null || true; wait "$B" 2>/dev/null || true; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
C=$(i club); U=$(i admin); O=$(i owner); R1=$(i r1); R2=$(i r2); P=$(i player)
q <<SQL
insert into clubs(id,name) values('$C','Synthetic cash guard race');
insert into users(id,telegram_id,is_admin,club_id) values('$U',402101,true,'$C'),('$O',402102,false,'$C'),('$R1',402103,true,'$C'),('$R2',402104,true,'$C');
insert into owner_private.grants(id,user_id,role,club_id,note) values('$(i grant)','$O','owner','$C','synthetic');
insert into owner_private.cash_receivers(club_id,user_id) values('$C','$O');
insert into players(id,club_id,full_name) values('$P','$C','Synthetic player');
set session_replication_role=replica;
insert into payments(id,player_id,amount,paid_on,for_month,method,recorded_by)
select md5('0410-race:'||k)::uuid,'$P',50,'2026-11-02','2026-11-01','Наличные',
 case when k like 'assign%' then null when k like 'refund1%' then '$R1'::uuid when k like 'refund2%' then '$R2'::uuid else '$U'::uuid end
 from unnest(array['handover1','handover2','assign1','assign2','cancel1','cancel2','refund1_origin','refund1_source','refund2_origin','refund2_source','rr']) k;
set session_replication_role=origin;
SQL
as() { printf "set role authenticated;\nset request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}';\n" "$1"; }
actor() { { as "$1"; printf '%s\n' "$2"; } | q; }
edit() { printf "select payment_set_method('%s','Перевод','Наличные');" "$(i "$1")"; }
hand() { printf "select cash_handover_create(jsonb_build_array(jsonb_build_object('type','payments','id','%s','amount',50)),null,'%s');" "$(i "$1")" "$(i "hkey_$1")"; }
assign() { printf "select cash_handover_assign('payments','%s','%s','synthetic holder');" "$(i "$1")" "$U"; }
cancel() { printf "insert into payments(id,player_id,amount,paid_on,method,cancels) values('%s','%s',-50,'2026-11-03','%s','%s');" "$(i "negative_$1")" "$P" "${2:-Наличные}" "$(i "$1")"; }
refund() { printf "select cash_refund_issue('payments','%s',50,null,'%s');" "$(i "negative_$1")" "$(i "refundkey_$1")"; }
for pair in "refund1_origin:$R1" "refund2_origin:$R2"; do
  k=${pair%%:*}; u=${pair#*:}
  h=$(actor "$u" "$(hand "$k")" | tail -1)
  # Extract identifier via SQL, no fragile JSON text slicing.
  hid=$(q -c "select ('$h'::jsonb->>'id')::uuid")
  actor "$O" "select cash_handover_decide('$hid',true,null,null,'$(i "decide_$k")');" >/dev/null
  actor "$u" "$(cancel "$k")" >/dev/null
done
race() {
  local label=$1 first_user=$2 first_sql=$3 second_user=$4 second_sql=$5 expected=$6
  local fifo="$tmp/fifo" fd ready=false blocked=false rc
  rm -f "$fifo"; mkfifo "$fifo"
  # #1540: очистить до запуска. Фоновый psql обнуляет файл не сразу, и FIRST_READY прошлой гонки принимался за готовность этой.
  : >"$tmp/first"; : >"$tmp/second"
  exec {fd}<>"$fifo"
  PGAPPNAME="0410_first_$label" q <"$fifo" >"$tmp/first" 2>&1 & A=$!
  { as "$first_user"; printf 'begin;\n%s\n\\echo FIRST_READY\n' "$first_sql"; } >&"$fd"
  for _ in {1..300}; do
    if grep -qx FIRST_READY "$tmp/first"; then ready=true; break; fi
    kill -0 "$A" 2>/dev/null || break
    sleep .02
  done
  [[ "$ready" = true ]] || { cat "$tmp/first"; echo "not ok - $label first statement did not complete"; exit 1; }
  { as "$second_user"; printf '%s\n' "$second_sql"; } | PGAPPNAME="0410_second_$label" q >"$tmp/second" 2>&1 & B=$!
  for _ in {1..300}; do
    if [[ "$(q -c "select exists (select 1 from pg_stat_activity s join pg_stat_activity f on f.application_name='0410_first_$label' where s.datname=current_database() and s.application_name='0410_second_$label' and f.pid=any(pg_blocking_pids(s.pid)))")" = t ]]; then blocked=true; break; fi
    kill -0 "$B" 2>/dev/null || break
    sleep .02
  done
  [[ "$blocked" = true ]] || { cat "$tmp/second"; echo "not ok - $label second session did not wait on first"; exit 1; }
  printf 'commit;\n\\q\n' >&"$fd"; exec {fd}>&-
  wait "$A" || { cat "$tmp/first"; exit 1; }; A=''
  set +e; wait "$B"; rc=$?; set -e; B=''
  [[ "$rc" != 0 ]] && grep -q "$expected" "$tmp/second" || { cat "$tmp/second"; echo "not ok - $label wanted $expected"; exit 1; }
  echo "ok - $label observed blocker and rejected stale second operation ($expected)"
}
assert() { [[ "$(q -c "$1")" = "$2" ]] || { echo "not ok - $3"; exit 1; }; echo "ok - $3"; }
race handover_first "$U" "$(hand handover1)" "$U" "$(edit handover1)" '55000: payment cash handover'
assert "select method||'|'||(select count(*) from owner_private.cash_handover_items where source_id=p.id) from payments p where id='$(i handover1)'" 'Наличные|1' 'handover first receipt and reservation preserved'
race edit_first_handover "$U" "$(edit handover2)" "$U" "$(hand handover2)" '42501: not your payment'
assert "select method||'|'||(select count(*) from owner_private.cash_handover_items where source_id=p.id) from payments p where id='$(i handover2)'" 'Перевод|0' 'edit first no cash reservation'
race assignment_first "$O" "$(assign assign1)" "$U" "$(edit assign1)" '55000: payment cash holder assigned'
assert "select method||'|'||(select count(*) from owner_private.cash_holder_assignments where source_id=p.id) from payments p where id='$(i assign1)'" 'Наличные|1' 'assigned receipt keeps cash'
race edit_first_assignment "$U" "$(edit assign2)" "$O" "$(assign assign2)" '22023: not found'
assert "select method||'|'||(select count(*) from owner_private.cash_holder_assignments where source_id=p.id) from payments p where id='$(i assign2)'" 'Перевод|0' 'edited receipt cannot be assigned to a cash holder'
race cancellation_first "$U" "$(cancel cancel1)" "$U" "$(edit cancel1)" '22023: payment cancelled'
assert "select method||'|'||(select count(*) from payments r where r.cancels=p.id and r.method=p.method) from payments p where id='$(i cancel1)'" 'Наличные|1' 'linked cancellation keeps matching method'
race edit_first_cancellation "$U" "$(edit cancel2)" "$U" "$(cancel cancel2)" '40001: payment changed'
assert "select method||'|'||(select count(*) from payments r where r.cancels=p.id) from payments p where id='$(i cancel2)'" 'Перевод|0' 'stale cancel leaves no row'
actor "$U" "$(cancel cancel2 'Перевод')" >/dev/null
assert "select count(*) from payments r where r.cancels='$(i cancel2)' and method='Перевод'" 1 'fresh cancellation retries once'
race refund_first "$R1" "$(refund refund1_origin)" "$R1" "$(edit refund1_source)" '55000: payment cash refund allocation'
assert "select method||'|'||(select coalesce(sum(amount),0) from owner_private.cash_refund_allocations where source_id=p.id and source_type='payments') from payments p where id='$(i refund1_source)'" 'Наличные|50.00' 'funded receipt cash and allocation unchanged'
race edit_first_refund "$R2" "$(edit refund2_source)" "$R2" "$(refund refund2_origin)" '22023: insufficient free balance'
assert "select method||'|'||(select count(*) from owner_private.cash_refund_allocations where source_id=p.id) from payments p where id='$(i refund2_source)'" 'Перевод|0' 'edited source cannot be used to fund refund'
for pair in "correction:$(edit rr)" "linked_cancel:$(cancel rr)"; do
  label=${pair%%:*}
  set +e; out=$(actor "$U" "begin isolation level repeatable read; ${pair#*:}" 2>&1); rc=$?; set -e
  [[ "$rc" != 0 && "$out" == *'0A000:'* ]] || { echo "not ok - $label repeatable read was not refused"; exit 1; }
  echo "ok - $label higher isolation refused"
done
