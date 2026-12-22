#!/usr/bin/env bash
# Домашние задания (0396), В1/В4/В6: одновременные решения, отправки и предел баллов на настоящих параллельных сеансах.
# Данные создаются со своими id и удаляются в конце. Журнал баллов неизменен, поэтому его триггер на время уборки отключается.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"; fail=0
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
P=00000000-0000-0000-0391-0000000000
ids() { echo "begin; select set_config('role','authenticated',true), set_config('request.jwt.claims','{\"sub\":\"${P}$1\",\"role\":\"authenticated\"}',true);"; }
clean() {
  q >/dev/null <<SQL
begin;
alter table points_ledger disable trigger points_ledger_no_change; alter table points_ledger_audit disable trigger points_ledger_audit_no_change;
delete from points_ledger_audit where ledger_id in (select id from points_ledger where player_id = '${P}f1');
delete from points_ledger where player_id = '${P}f1';
alter table points_ledger enable trigger points_ledger_no_change; alter table points_ledger_audit enable trigger points_ledger_audit_no_change;
delete from homework_submissions where player_id = '${P}f1'; delete from homework_tasks where club_id = '${P}c1';
delete from homework_video_consents where player_id = '${P}f1'; delete from notifications where user_id in ('${P}a1', '${P}d1');
delete from player_guardians where player_id = '${P}f1'; delete from players where id = '${P}f1';
alter table points_rule_versions disable trigger user; delete from points_rule_versions where club_id = '${P}c1'; alter table points_rule_versions enable trigger user;
delete from club_settings where club_id = '${P}c1'; delete from audit_log where entity_id in ('${P}c1', '${P}f1');
delete from users where id in ('${P}a1', '${P}d1'); delete from clubs where id = '${P}c1'; delete from consent_versions where version = 'hw-conc';
commit;
SQL
}
clean
q >/dev/null <<SQL || { echo "not ok - homework: подготовка"; exit 1; }
begin;
insert into clubs (id, name) values ('${P}c1', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('${P}a1', 391001, 'Админ', true, '${P}c1'), ('${P}d1', 391002, 'Мама', false, '${P}c1');
insert into players (id, club_id, full_name) values ('${P}f1', '${P}c1', 'Игрок');
insert into consent_versions (version, coach_contacts) values ('hw-conc', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('${P}f1', '${P}d1', 'hw-conc', now());
insert into homework_video_consents (player_id, parent_id, granted) values ('${P}f1', '${P}d1', true);
insert into club_settings (club_id, key, scope, value, updated_at) values ('${P}c1', 'homework.enabled', '', 'on', current_date);
insert into points_rule_versions (club_id, effective_from, params) values ('${P}c1', '2020-01-01', '{}');
insert into homework_tasks (id, club_id, skill, level, title, points, status)
  select ('${P}1' || g)::uuid, '${P}c1', 'passing', 1, 'Задание ' || g, 5, 'published' from generate_series(1, 5) g;
insert into homework_submissions (id, club_id, task_id, player_id, status, storage_path, mime, size_bytes, submitted_at, purge_after)
  select ('${P}2' || g)::uuid, '${P}c1', ('${P}1' || g)::uuid, '${P}f1', 'pending', 'conc/' || g, 'video/mp4', 1, now(), now() + interval '1 day' from generate_series(1, 3) g;
commit;
SQL
out=$(mktemp -d)
# В4: оба решения ждут друг друга на строке отправки
for n in 1 2; do (ids a1; echo "select homework_review('${P}21', true, 3, null); select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/r$n" 2>&1 & done; wait
if [ "$(grep -l 'already reviewed' "$out"/r* | wc -l)" = 1 ] && [ "$(q -c "select count(*) from points_ledger where player_id='${P}f1' and status='active'")" = 1 ]; then
  echo "ok - homework: из двух одновременных решений действует одно, баллы начислены один раз"
else echo "not ok - homework: одновременные решения"; cat "$out"/r*; fail=1; fi
# В6: после 5 баллов два одновременных решения по 5 дают вместе не больше 10
for n in 2 3; do (ids a1; echo "select homework_review('${P}2$n', true, 3, null); select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/c$n" 2>&1 & done; wait
s=$(q -c "select sum(points) from points_ledger where player_id='${P}f1' and status='active'")
[ "$s" = 10 ] && echo "ok - homework: месячный предел 10 держится при одновременных решениях" || { echo "not ok - homework: предел месяца, получено $s"; cat "$out"/c*; fail=1; }
# В1: две одновременные отправки одного задания оставляют одну загрузку
for n in 1 2; do (ids d1; echo "select homework_submit_begin('${P}f1', '${P}14', 10, 'video/mp4'); select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/b$n" 2>&1 & done; wait
s=$(q -c "select string_agg(status, ',' order by status) from homework_submissions where task_id='${P}14'")
[ "$s" = "failed,uploading" ] && echo "ok - homework: из двух одновременных отправок остаётся одна загрузка" || { echo "not ok - homework: одновременные отправки, получено $s"; cat "$out"/b*; fail=1; }
rm -rf "$out"; clean
exit $fail
