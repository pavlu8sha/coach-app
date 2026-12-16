#!/usr/bin/env bash
# #878: deterministic concurrency on disposable local fixtures only.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
C=87800000-0000-0000-0000-000000000001
A=87800000-0000-0000-0000-000000000011
M=87800000-0000-0000-0000-000000000021
E=87800000-0000-0000-0000-000000000022
player() { printf '87800000-0000-0000-0000-00000000003%d' "$1"; }
req() { printf '87800000-0000-0000-0000-00000000%04d' "$1"; }
q <<SQL
insert into clubs (id,name) values ('$C','Fee serialization fixture');
insert into users (id,telegram_id,display_name,is_admin,club_id) values ('$A',990878,'Fixture administrator',true,'$C');
insert into matches (id,club_id,team,played_on,kind) values ('$M','$C','Fixture','2026-10-01','friendly');
insert into tournaments (id,club_id,team,kind,name,fee) values ('$E','$C','Fixture','championship','Fixture event',100);
SQL
for i in {1..5}; do
  p=$(player "$i")
  q <<SQL
insert into players (id,club_id,full_name,status) values ('$p','$C','Fixture player $i','active');
insert into match_fees (match_id,player_id,amount) values ('$M','$p',100);
insert into tournament_fees (tournament_id,player_id,amount) values ('$E','$p',100);
SQL
done
admin() { { printf "set role authenticated;\nset request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}';\n" "$A"; printf '%s\n' "$1"; } | q; }
barrier=87803000
race() {
  local first="$1" second="$2" expected="${3:-}" ready=0 a b
  barrier=$((barrier + 1))
  admin "begin; select $first; select pg_advisory_xact_lock($barrier); select pg_sleep(0.85); commit;" >"$tmp/a" 2>&1 & a=$!
  for _ in {1..24}; do
    if [[ "$(q -c "select not pg_try_advisory_xact_lock($barrier)")" = t ]]; then ready=1; break; fi
    sleep .02
  done
  if [[ "$ready" != 1 ]]; then cat "$tmp/a"; wait "$a" || true; return 1; fi
  admin "select $second;" >"$tmp/b" 2>&1 & b=$!
  wait "$a" || { cat "$tmp/a"; return 1; }
  if [[ -n "$expected" ]]; then
    if wait "$b"; then echo "expected refusal: $expected" >&2; return 1; fi
    grep -q "$expected" "$tmp/b" || { cat "$tmp/b"; return 1; }
  else
    wait "$b" || { cat "$tmp/b"; return 1; }
  fi
}
for k in match event; do
  if [[ "$k" == match ]]; then target=$M; fees=match_fees; pay=match_payments; fk=match_id; remove=match_fee_remove; offset=10
  else target=$E; fees=tournament_fees; pay=tournament_payments; fk=tournament_id; remove=event_roster_remove; offset=20
  fi
  p=$(player 1)
  race "${k}_discount('$target','$p',70,'fixture first')" "${k}_discount('$target','$p',60,'fixture second')"
  test "$(q -c "select old_amount||'>'||new_amount from fee_discount_log where kind='$k' and ref_id='$target' and player_id='$p' and reason='fixture second'")" = '70.00>60.00'
  echo "ok - $k discount audit reads actual predecessor after lock"
  p=$(player 2); u=$(req $((offset+2)))
  race "${k}_pay_req('$u','$target',array['$p']::uuid[],60,'2026-10-01','cash',null)" "${k}_discount('$target','$p',60,'fixture paid')"
  test "$(q -c "select amount||'|'||paid from $fees where $fk='$target' and player_id='$p'")" = '60.00|true'
  echo "ok - $k payment versus discount preserves correct paid cache"
  p=$(player 3); u=$(req $((offset+3))); v=$(req $((offset+103)))
  admin "select ${k}_pay_req('$v','$target',array['$p']::uuid[],20,'2026-10-01','cash',null);" >/dev/null
  payid=$(q -c "select id from $pay where $fk='$target' and player_id='$p'")
  race "${k}_pay_req('$u','$target',array['$p']::uuid[],80,'2026-10-01','cash',null)" "${k}_cancel_payment('$payid')"
  test "$(q -c "select paid||'|'||(select sum(amount) from $pay where $fk='$target' and player_id='$p') from $fees where $fk='$target' and player_id='$p'")" = 'false|80.00'
  echo "ok - $k payment versus cancellation keeps ledger and cache aligned"
  p=$(player 4); u=$(req $((offset+4)))
  race "${k}_pay_req('$u','$target',array['$p']::uuid[],20,'2026-10-01','cash',null)" "$remove('$target','$p')" 'fee already paid'
  test "$(q -c "select count(*) from $fees where $fk='$target' and player_id='$p'")" = 1
  echo "ok - $k payment prevents concurrent removal"
  p=$(player 5); u=$(req $((offset+5)))
  race "${k}_pay_req('$u','$target',array['$p']::uuid[],30,'2026-10-01','cash',null)" "${k}_set_fee('$target',75)"
  test "$(q -c "select amount||'|'||paid||'|'||(select sum(amount) from $pay where $fk='$target' and player_id='$p') from $fees where $fk='$target' and player_id='$p'")" = '100.00|false|30.00'
  echo "ok - $k concurrent amount change respects partial payment"
done
