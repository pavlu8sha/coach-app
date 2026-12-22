#!/usr/bin/env bash
# #1352 (остаток #672): синхронизация взносов «только с игравших» (0197/0233) рядом с оплатой (0232/0282/0303)
# и штатное исключение фестиваля. Только вымышленные записи в локальной тестовой базе, финансовые правила не меняются.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
C=13520000-0000-0000-0000-000000000001
A=13520000-0000-0000-0000-000000000011
M=13520000-0000-0000-0000-000000000021
F=13520000-0000-0000-0000-000000000022
T=13520000-0000-0000-0000-000000000031
player() { printf '13520000-0000-0000-0000-00000000004%d' "$1"; }
req() { printf '13520000-0000-0000-0000-00000000%04d' "$1"; }
P1=$(player 1); P2=$(player 2); P3=$(player 3); P4=$(player 4)
q <<SQL
insert into clubs (id,name) values ('$C','Fee sync fixture 1352');
insert into users (id,telegram_id,display_name,is_admin,club_id) values ('$A',991352,'Fixture administrator',true,'$C');
insert into players (id,club_id,full_name,status) values
  ('$P1','$C','Fixture played','active'), ('$P2','$C','Fixture benched, pays','active'),
  ('$P3','$C','Fixture benched, synced first','active'), ('$P4','$C','Fixture festival benched','active');
insert into matches (id,club_id,team,played_on,kind,fee) values ('$M','$C','Fixture','2026-12-01','friendly',30);
insert into match_fees (match_id,player_id,amount) values ('$M','$P1',30), ('$M','$P2',30), ('$M','$P3',30);
insert into match_players (match_id,player_id,played) values ('$M','$P1',true), ('$M','$P2',false), ('$M','$P3',false);
insert into tournaments (id,club_id,team,kind,name,fee) values ('$T','$C','Fixture','festival','Fixture festival',0);
insert into matches (id,club_id,team,played_on,kind,tournament_id,fee) values ('$F','$C','Fixture','2026-12-02','game','$T',30);
insert into match_fees (match_id,player_id,amount) values ('$F','$P4',30);
insert into match_players (match_id,player_id,played) values ('$F','$P1',true), ('$F','$P4',false);
SQL
admin() { { printf "set role authenticated;\nset request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}';\n" "$A"; printf '%s\n' "$1"; } | q; }
barrier=13520300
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

# 1. Фестиваль: взнос неигравшего не снимается ни синхронизацией, ни повтором.
test "$(admin "select match_fees_sync_played('$F');" | tail -1)" = 0
test "$(admin "select match_fees_sync_played('$F');" | tail -1)" = 0
test "$(q -c "select count(*)||'|'||min(amount) from match_fees where match_id='$F' and player_id='$P4'")" = '1|30.00'
echo 'ok - festival match keeps the unpaid fee of a benched player on sync and repeat'

# 2. Оплата держит строку взноса, синхронизация ждёт её и видит свежую оплату: строка и оплата на месте.
race "match_pay_req('$(req 2)','$M',array['$P2']::uuid[],30,'2026-12-01','cash',null)" "match_fees_sync_played('$M')"
test "$(q -c "select amount||'|'||paid from match_fees where match_id='$M' and player_id='$P2'")" = '30.00|true'
test "$(q -c "select coalesce(sum(amount),0) from match_payments where match_id='$M' and player_id='$P2'")" = '30.00'
echo 'ok - payment first: concurrent sync keeps the paid fee and its payment'

# 3. Синхронизация первой снимает неоплаченный взнос неигравшего: оплата после неё отказывает, висячей оплаты нет.
race "match_fees_sync_played('$M')" "match_pay_req('$(req 3)','$M',array['$P3']::uuid[],30,'2026-12-01','cash',null)" 'player not in match fees'
test "$(q -c "select count(*) from match_fees where match_id='$M' and player_id='$P3'")" = 0
test "$(q -c "select count(*) from match_payments where match_id='$M' and player_id='$P3'")" = 0
echo 'ok - sync first: concurrent payment is refused and leaves no orphan payment'

test "$(q -c "select count(*)||'|'||bool_and(paid) from match_fees where match_id='$M' and player_id='$P1'")" = '1|false'
echo 'ok - played player fee untouched by both races'
