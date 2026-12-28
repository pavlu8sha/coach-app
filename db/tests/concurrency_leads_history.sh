#!/usr/bin/env bash
# #793 (0481): одновременные отказы, контакты и повторные открытия дают одну запись истории. Работает на своей копии базы.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
W="${DB}_c481"
$PSQL -q -d postgres -c "drop database if exists $W" -c "create database $W template $DB"
trap '$PSQL -q -d postgres -c "drop database if exists $W"' EXIT
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$W" "$@"; }
c=79310000-0000-0000-0000-000000000c01; a=79310000-0000-0000-0000-000000000a01; t=79310000-0000-0000-0000-000000000e0
q <<SQL
insert into clubs(id,name) values ('$c','Конкурентные заявки 793');
insert into users(id,telegram_id,display_name,club_id,is_admin) values ('$a',7931001,'Админ теста','$c',true);
insert into trials(id,club_id,full_name,status,stage,telegram_id,birth_year,consent_at) values
 ('${t}1','$c','Race Kid','new','initial',7931002,2017,now()),
 ('${t}2','$c','Same Kid','declined','initial',7931003,2017,now()),
 ('${t}3','$c','Same Kid','declined','initial',7931003,2017,now());
SQL
call() { { printf "set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}'; set request.jwt.claim.sub='%s';\n" "$a" "$a"; echo "select $1;"; } | q >/dev/null 2>&1 || true; }
fail=0; is() { [ "$1" = "$2" ] && echo "ok - $3" || { echo "not ok - $3: $1 вместо $2"; fail=1; }; }
for _ in 1 2 3 4 5 6; do call "lead_set_status('${t}1','contacted','')" & done; wait
is "$(q -c "select count(*) from trial_events where trial_id='${t}1'")" 1 "шесть отметок контакта, одна запись истории"
for _ in 1 2 3 4 5 6; do call "trial_move('${t}1',0,'reject','{\"reason\":\"Причина\"}')" & done; wait
is "$(q -c "select count(*)||'/'||(select revision from trials where id='${t}1') from trial_events where trial_id='${t}1' and action='reject'")" 1/1 "шесть отказов, одна запись и одна версия"
for _ in 1 2 3 4 5 6; do call "trial_move('${t}1',1,'reopen')" & done; wait
is "$(q -c "select count(*)||'/'||(select status from trials where id='${t}1') from trial_events where trial_id='${t}1' and action='reopen'")" 1/contacted "шесть повторных открытий, одна запись"
for n in 2 3 2 3; do call "trial_move('${t}$n',0,'reopen')" & done; wait
is "$(q -c "select count(*) from trials where telegram_id=7931003 and status='contacted'")" 1 "две старые заявки одного ребенка: открыта только одна"
exit $fail
