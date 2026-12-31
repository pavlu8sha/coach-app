#!/usr/bin/env bash
# Домашние задания (0398): одновременные решения, отправки, предел баллов (В1/В4/В6) и повтор каждой пишущей функции
# из двух настоящих параллельных сеансов.
# Данные создаются со своими id и удаляются в конце. Журнал баллов неизменен, поэтому его триггер на время уборки отключается.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"; fail=0
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
P=00000000-0000-0000-0391-0000000000
ids() { echo "begin; select set_config('role','authenticated',true), set_config('request.jwt.claims','{\"sub\":\"${P}$1\",\"role\":\"authenticated\"}',true);"; }
srv() { echo "begin; select set_config('role','service_role',true), set_config('request.jwt.claims','{\"role\":\"service_role\"}',true);"; }
clean() {
  q >/dev/null <<SQL
begin;
alter table points_ledger disable trigger points_ledger_no_change; alter table points_ledger_audit disable trigger points_ledger_audit_no_change;
delete from points_ledger_audit where ledger_id in (select id from points_ledger where player_id = '${P}f1');
delete from points_ledger where player_id = '${P}f1';
alter table points_ledger enable trigger points_ledger_no_change; alter table points_ledger_audit enable trigger points_ledger_audit_no_change;
delete from homework_submissions where player_id in ('${P}f1', '${P}f2');
delete from homework_assignments where task_id in (select id from homework_tasks where club_id = '${P}c1'); delete from homework_tasks where club_id = '${P}c1';
delete from homework_video_consents where player_id in ('${P}f1', '${P}f2'); delete from notifications where user_id in ('${P}a1', '${P}b1', '${P}d1');
delete from player_guardians where player_id in ('${P}f1', '${P}f2'); delete from players where id in ('${P}f1', '${P}f2');
delete from coach_groups where user_id = '${P}b1'; delete from groups where id = '${P}91';
alter table points_rule_versions disable trigger user; delete from points_rule_versions where club_id = '${P}c1'; alter table points_rule_versions enable trigger user;
delete from club_settings where club_id = '${P}c1'; delete from club_settings_private.audit_actor where event_id in (select id from audit_log where entity_id in ('${P}c1', '${P}f1'));
delete from audit_log where entity_id in ('${P}c1', '${P}f1');
delete from users where id in ('${P}a1', '${P}b1', '${P}d1'); delete from clubs where id = '${P}c1'; delete from consent_versions where version = 'hw-conc';
commit;
SQL
}
clean
q >/dev/null <<SQL || { echo "not ok - homework: подготовка"; exit 1; }
begin;
insert into clubs (id, name) values ('${P}c1', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('${P}a1', 391001, 'Админ', true, '${P}c1'), ('${P}d1', 391002, 'Мама', false, '${P}c1');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('${P}b1', 391003, 'Тренер', false, '${P}c1');
insert into groups (id, club_id, name) values ('${P}91', '${P}c1', 'U9');
insert into coach_groups (user_id, group_id) values ('${P}b1', '${P}91');
insert into players (id, club_id, group_id, full_name) values ('${P}f1', '${P}c1', '${P}91', 'Игрок');
insert into consent_versions (version, coach_contacts) values ('hw-conc', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('${P}f1', '${P}d1', 'hw-conc', now());
insert into homework_video_consents (player_id, parent_id, granted, text_version) values ('${P}f1', '${P}d1', true, 'v1');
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
[ "$s" = "uploading" ] && echo "ok - homework: из двух одновременных отправок остаётся одна загрузка" || { echo "not ok - homework: одновременные отправки, получено $s"; cat "$out"/b*; fail=1; }
# Повтор одной операции из двух сеансов: twice <кто> <вызов>; ответы обоих в $out/t1 и $out/t2
twice() {
  for n in 1 2; do ( { [ "$1" = srv ] && srv || ids "$1"; }; echo "select 'r=' || coalesce(($2)::text, ''); select pg_sleep(0.4); commit;") | $PSQL -At -d "$DB" >"$out/t$n" 2>&1 & done; wait
}
# check <описание> <ожидаемо> <запрос>
check() { local got; got=$(q -c "$3"); [ "$got" = "$2" ] && echo "ok - homework: $1" || { echo "not ok - homework: $1, получено $got"; cat "$out"/t*; fail=1; }; }
errors() { cat "$out"/t1 "$out"/t2 | grep -c "ERROR.*$1"; }
none() { [ "$(errors '')" = 0 ] || { echo "not ok - homework: $1, лишняя ошибка"; cat "$out"/t*; fail=1; }; }
up="select id from homework_submissions where task_id='${P}14' and status='uploading'"; sid=$(q -c "$up")
twice srv "homework_submit_finish('$sid', true, 10)"; none "повтор итога загрузки"
check "повтор итога загрузки: одно видео в очереди, одно сообщение тренеру" "pending 1" "select (select status from homework_submissions where id='$sid') || ' ' || (select count(*) from notifications where user_id='${P}b1' and kind='homework_submitted')"
twice d1 "homework_withdraw('$sid')"; none "повтор отзыва видео"
check "повтор отзыва видео" withdrawn "select status from homework_submissions where id='$sid'"
twice srv "(select count(*) from homework_purge_list(100) where id='$sid')"; none "повтор списка на удаление"
check "повтор списка на удаление строку не меняет" "withdrawn t" "select status || ' ' || (file_deleted_at is null)::text::char from homework_submissions where id='$sid'"
twice srv "homework_purge_done(array['$sid']::uuid[])"; none "повтор отметки об удалении"
[ "$(cat "$out"/t1 "$out"/t2 | grep '^r=' | sort | tr '\n' ' ')" = "r=0 r=1 " ] && echo "ok - homework: файл отмечен удалённым один раз" || { echo "not ok - homework: повтор отметки об удалении"; cat "$out"/t*; fail=1; }
twice a1 "homework_review_cancel('${P}21')"
[ "$(errors 'not reviewed')" = 1 ] && check "двойная отмена решения снимает баллы один раз" "pending 5" "select (select status from homework_submissions where id='${P}21') || ' ' || (select sum(points) from points_ledger where player_id='${P}f1' and status='active')" \
  || { echo "not ok - homework: двойная отмена решения"; cat "$out"/t*; fail=1; }
twice a1 "homework_assign('${P}15', array['${P}91']::uuid[], null, null)"; none "двойное назначение"
check "двойное назначение оставляет одну строку" 1 "select count(*) from homework_assignments where task_id='${P}15'"
aid=$(q -c "select id from homework_assignments where task_id='${P}15'")
twice a1 "homework_unassign('$aid')"; none "двойное снятие назначения"
check "двойное снятие назначения" 1 "select count(*) from homework_assignments where id='$aid' and cancelled_at is not null"
twice a1 "homework_task_save('${P}15', '{\"title\":\"Правка\",\"skill\":\"passing\",\"level\":1,\"points\":3,\"difficulty\":1}')"; none "одновременная правка задания"
check "одновременная правка задания не создаёт второе" "1 5" "select count(*) filter (where title='Правка') || ' ' || count(*) from homework_tasks where club_id='${P}c1'"
twice a1 "homework_task_status('${P}15', 'archived')"; none "двойная архивация"
check "двойная архивация" archived "select status from homework_tasks where id='${P}15'"
# Д5/В10: отзыв общего согласия и завершение отправки одновременно, в обоих порядках: видео у тренера не остаётся, разрешение не оживает
race() { # $1 что идёт первым, $2 номер строки
  q -c "insert into homework_video_consents (player_id, parent_id, granted, text_version) values ('${P}f1','${P}d1',true,'v1') on conflict (player_id, parent_id) do update set granted = true;
        insert into homework_submissions (id, club_id, task_id, player_id, storage_path, mime, size_bytes, submitted_by, purge_after) values ('${P}$2','${P}c1','${P}14','${P}f1','conc/$2','video/mp4',10,'${P}d1',now() + interval '3 hours')" >/dev/null
  local revoke="begin; delete from player_guardians where player_id='${P}f1' and user_id='${P}d1'; select pg_sleep(0.6); commit;" finish; finish="$(srv) select homework_submit_finish('${P}$2', true, 10); select pg_sleep(0.6); commit;"
  if [ "$1" = revoke ]; then (echo "$revoke" | $PSQL -At -d "$DB" >"$out/t1" 2>&1) & sleep 0.2; (echo "$finish" | $PSQL -At -d "$DB" >"$out/t2" 2>&1) &
  else (echo "$finish" | $PSQL -At -d "$DB" >"$out/t1" 2>&1) & sleep 0.2; (echo "$revoke" | $PSQL -At -d "$DB" >"$out/t2" 2>&1) & fi; wait
  q -c "insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('${P}f1','${P}d1','hw-conc',now())" >/dev/null
  check "отзыв доступа и завершение отправки, первым $1" "withdrawn false" "select status || ' ' || homework_consent_ok('${P}f1') from homework_submissions where id='${P}$2'"
}
race revoke 31; race finish 32
q -c "insert into homework_video_consents (player_id, parent_id, granted, text_version) values ('${P}f1','${P}d1',true,'v1') on conflict do nothing" >/dev/null
twice a1 "homework_set_enabled(false)"; none "двойное выключение раздела"
check "двойное выключение раздела" "1 off" "select count(*) || ' ' || min(value) from club_settings where club_id='${P}c1' and key='homework.enabled'"
twice d1 "homework_consent_set('${P}f1', false, 'v1')"; none "двойной отзыв согласия"
check "двойной отзыв согласия: одна строка, видео забрано" "1 false 0" "select (select count(*) || ' ' || bool_or(granted) from homework_video_consents where player_id='${P}f1') || ' ' || (select count(*) from homework_submissions where player_id='${P}f1' and status in ('pending','uploading'))"
# В12: место на одно видео, две семьи начинают одновременно: проходит одна. Остаток задаём строками загрузок другого игрока
q >/dev/null <<SQL
insert into players (id, club_id, group_id, full_name) values ('${P}f2', '${P}c1', '${P}91', 'Брат');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('${P}f2', '${P}d1', 'hw-conc', now());
insert into homework_video_consents (player_id, parent_id, granted, text_version) values ('${P}f2', '${P}d1', true, 'v1');
update homework_video_consents set granted = true where player_id = '${P}f1';
update club_settings set value = 'on' where club_id = '${P}c1' and key = 'homework.enabled';
delete from homework_submissions where player_id = '${P}f1';
insert into homework_submissions (club_id, task_id, player_id, status, storage_path, mime, size_bytes, created_at, purge_after)
  select '${P}c1', '${P}15', '${P}f2', 'retry', 'conc/full' || g, 'video/mp4', 52428800, now() - interval '2 days', now() + interval '1 day' from generate_series(1, 12) g;
SQL
for n in 1 2; do (ids d1; echo "select homework_submit_begin('${P}f$n', '${P}14', 52428800, 'video/mp4'); select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/t$n" 2>&1 & done; wait
[ "$(errors 'storage full')" = 1 ] && check "последнее место в хранилище получает одна из двух отправок" 1 "select count(*) from homework_submissions where task_id='${P}14' and status='uploading'" \
  || { echo "not ok - homework: последнее место в хранилище"; cat "$out"/t*; fail=1; }
# В13: два видео ждут, одно место. Отмена решения и новая отправка одновременно, в обоих порядках: проходит одна, вместе не больше трёх
slot() { # $1 что идёт первым
  q >/dev/null <<SQL2
delete from homework_submissions where player_id = '${P}f1';
insert into homework_submissions (id, club_id, task_id, player_id, status, storage_path, mime, size_bytes, submitted_at, reviewed_at, link_at, purge_after)
  select ('${P}4' || g)::uuid, '${P}c1', ('${P}1' || g)::uuid, '${P}f1', case g when 1 then 'retry' else 'pending' end, 'conc/slot' || g, 'video/mp4', 1, now(), case g when 1 then now() end,
         now() - interval '1 day', now() + interval '1 day' from generate_series(1, 3) g;
delete from homework_submissions where player_id = '${P}f2';
SQL2
  local c="$(ids a1) select homework_review_cancel('${P}41'); select pg_sleep(0.6); commit;" b="$(ids d1) select homework_submit_begin('${P}f1', '${P}14', 10, 'video/mp4'); select pg_sleep(0.6); commit;" x y
  if [ "$1" = cancel ]; then x=$c; y=$b; else x=$b; y=$c; fi
  (echo "$x" | $PSQL -At -d "$DB" >"$out/t1" 2>&1) & sleep 0.2; (echo "$y" | $PSQL -At -d "$DB" >"$out/t2" 2>&1) & wait
  [ "$(errors '\(too many videos\|three videos already\)')" = 1 ] && check "последнее из трёх мест, первым $1" 3 "select count(*) from homework_submissions where player_id='${P}f1' and status in ('pending','uploading')" \
    || { echo "not ok - homework: последнее из трёх мест, первым $1"; cat "$out"/t*; fail=1; }
}
slot cancel; slot begin
# Д5: родитель даёт разрешение, пока его связь или общее согласие отзывают, в обоих порядках. Разрешения раньше не было.
# Отозвали первым: отказ без разрешения и записи в журнале. Разрешили первым: отзыв снимает разрешение. Возврат доступа его не оживляет.
grant_race() { # $1 что идёт первым, $2 название, $3 отзыв, $4 возврат доступа
  q -c "delete from homework_submissions where player_id='${P}f1'" -c "delete from homework_video_consents where player_id='${P}f1'" -c "delete from audit_log where entity_id='${P}f1'" >/dev/null
  local lose="begin; $3; select pg_sleep(0.6); commit;" give; give="$(ids d1) select homework_consent_set('${P}f1', true, 'v1'); select pg_sleep(0.6); commit;" log=0
  if [ "$1" = lose ]; then (echo "$lose" | $PSQL -At -d "$DB" >"$out/t1" 2>&1) & sleep 0.2; (echo "$give" | $PSQL -At -d "$DB" >"$out/t2" 2>&1) &
  else log=1; (echo "$give" | $PSQL -At -d "$DB" >"$out/t1" 2>&1) & sleep 0.2; (echo "$lose" | $PSQL -At -d "$DB" >"$out/t2" 2>&1) & fi; wait
  [ "$(errors forbidden)" = $((1-log)) ] || { echo "not ok - homework: $2, первым $1: отказов $(errors forbidden)"; cat "$out"/t*; fail=1; }
  q -c "$4" >/dev/null
  check "$2 и разрешение на видео, первым $1" "0 $log false" "select (select count(*) from homework_video_consents where player_id='${P}f1') || ' ' || (select count(*) from audit_log where entity_id='${P}f1' and action='homework_consent_grant') || ' ' || homework_consent_ok('${P}f1')"
}
G="player_id='${P}f1' and user_id='${P}d1'"
for o in lose give; do
  grant_race $o "удаление связи" "delete from player_guardians where $G" "insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('${P}f1','${P}d1','hw-conc',now())"
  grant_race $o "отзыв общего согласия" "update player_guardians set consent_revoked_at = now() where $G" "update player_guardians set consent_revoked_at = null where $G"
done
rm -rf "$out"; clean
exit $fail
