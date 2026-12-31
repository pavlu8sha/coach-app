#!/usr/bin/env bash
# Дистанционный тренер (0430), О2/В1/З1: одновременные подтверждения оплаты, отправки на последнее место и повтор заявки.
# Настоящие параллельные сеансы. Данные создаются со своими id и удаляются в конце; журнал платежей неизменен, его триггеры на время уборки отключаются.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"; fail=0
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
P=00000000-0000-0000-0424-0000000000
ids() { echo "begin; select set_config('role','authenticated',true), set_config('request.jwt.claims','{\"sub\":\"${P}$1\",\"role\":\"authenticated\"}',true);"; }
clean() {
  q >/dev/null <<SQL
begin;
alter table service_payments disable trigger user;
create temp table gone on commit drop as select id from players where club_id = '${P}c1';
delete from homework_submissions where player_id in (select id from gone); delete from homework_tasks where club_id = '${P}c1';
delete from remote_periods where member_id in (select id from remote_members where club_id = '${P}c1');
delete from remote_members where club_id = '${P}c1'; delete from remote_settings where club_id = '${P}c1';
delete from service_payments where player_id in (select id from gone);
delete from homework_video_consents where player_id in (select id from gone);
delete from players where id in (select id from gone);
alter table service_payments enable trigger user;
delete from notifications where user_id in ('${P}a1', '${P}a2', '${P}d1');
delete from audit_log where actor_id in ('${P}a1', '${P}a2', '${P}d1') or entity_id in (select id from gone) or entity_id = '${P}c1';
delete from data_requests where user_id = '${P}d1'; delete from coach_groups where user_id = '${P}a2'; delete from groups where club_id = '${P}c1';
delete from users where id in ('${P}a1', '${P}a2', '${P}d1'); delete from clubs where id = '${P}c1'; delete from consent_versions where version = 'rc-conc';
commit;
SQL
}
clean
q >/dev/null <<SQL || { echo "not ok - remote: подготовка"; exit 1; }
begin;
insert into clubs (id, name) values ('${P}c1', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('${P}a1', 424001, 'Админ', true, '${P}c1'), ('${P}a2', 424002, 'Админ 2', true, '${P}c1'), ('${P}d1', 424003, 'Мама', false, '${P}c1');
insert into consent_versions (version, coach_contacts) values ('rc-conc', true);
insert into remote_settings (club_id, enabled, price, video_limit, reply_hours) values ('${P}c1', true, 90, 1, 48);
insert into homework_tasks (id, club_id, skill, level, title, points, status)
  select ('${P}1' || g)::uuid, '${P}c1', 'passing', 1, 'Задание ' || g, 5, 'published' from generate_series(1, 2) g;
commit;
SQL
out=$(mktemp -d)
# З1: один ключ заявки из двух сеансов
for n in 1 2; do (ids d1; echo "select remote_apply('${P}21', 'Ученик Внешний', extract(year from now())::int - 9, '', 'rc-conc'); select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/a$n" 2>&1 & done; wait
[ "$(q -c "select count(*) from remote_members where club_id = '${P}c1'")" = 1 ] && [ "$(q -c "select count(*) from players where club_id = '${P}c1'")" = 1 ] \
  && echo "ok - remote: повтор заявки в двух сеансах даёт одного ученика" || { echo "not ok - remote: повтор заявки"; cat "$out"/a*; fail=1; }
M=$(q -c "select id from remote_members where club_id = '${P}c1'"); PL=$(q -c "select player_id from remote_members where club_id = '${P}c1'")
# О2: два администратора подтверждают один перевод
for n in 1 2; do (ids a$n; echo "select remote_confirm_payment('$M', 90, null, 'Перевод', tbilisi_day(now()), '${P}3$n'); select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/p$n" 2>&1 & done; wait
if [ "$(grep -l 'subscription changed' "$out"/p* | wc -l)" = 1 ] && [ "$(q -c "select count(*) || '/' || sum(amount) from service_payments where player_id = '$PL'")" = "1/90.00" ]; then
  echo "ok - remote: из двух одновременных подтверждений записано одно"
else echo "not ok - remote: одновременные подтверждения"; cat "$out"/p*; fail=1; fi
# В1: два разных задания на одно оставшееся место
q -c "insert into homework_video_consents (player_id, parent_id, granted, text_version) values ('$PL', '${P}d1', true, 'remote-v1')"
for n in 1 2; do (ids d1; echo "select homework_submit_begin('$PL', '${P}1$n', 10, 'video/mp4'); select pg_sleep(0.6); commit;") | $PSQL -At -d "$DB" >"$out/v$n" 2>&1 & done; wait
if [ "$(grep -l 'video limit reached' "$out"/v* | wc -l)" = 1 ] && [ "$(q -c "select count(*) from homework_submissions where player_id = '$PL'")" = 1 ]; then
  echo "ok - remote: две одновременные отправки не превышают лимит видео"
else echo "not ok - remote: лимит при одновременных отправках"; cat "$out"/v*; fail=1; fi
# Повтор одной операции из двух сеансов: twice <кто|srv> <вызов>
twice() {
  for n in 1 2; do ( { [ "$1" = srv ] && echo "begin; select set_config('role','service_role',true), set_config('request.jwt.claims','{\"role\":\"service_role\"}',true);" || ids "$1"; }
    echo "select 'r=' || coalesce(($2)::text, ''); select pg_sleep(0.4); commit;") | $PSQL -At -d "$DB" >"$out/t$n" 2>&1 & done; wait
}
# check <описание> <сколько ошибок допустимо> <ожидаемо> <запрос>
check() {
  local got err; got=$(q -c "$4"); err=$(cat "$out"/t1 "$out"/t2 | grep -c ERROR)
  [ "$got" = "$3" ] && [ "$err" = "$2" ] && echo "ok - remote: $1" || { echo "not ok - remote: $1, получено $got, ошибок $err"; cat "$out"/t*; fail=1; }
}
q -c "insert into groups (id, club_id, name) values ('${P}91', '${P}c1', 'U9'); insert into coach_groups (user_id, group_id) values ('${P}a2', '${P}91')"
twice a1 "remote_set_coach('$M', '${P}a2')"
check "двойное назначение тренера: одно сообщение" 0 1 "select count(*) from notifications where user_id = '${P}a2' and kind = 'remote_coach'"
twice a1 "remote_settings_save(true, 95, 2, 24)"
check "двойное сохранение условий: одна запись в журнале" 0 "95.00 1" "select (select price from remote_settings where club_id = '${P}c1') || ' ' || (select count(*) from audit_log where entity_id = '${P}c1' and action = 'remote_settings')"
q -c "update remote_periods set ends_at = now() + interval '1 day' where member_id = '$M'"
twice srv "remote_remind_ending()"
check "двойное напоминание: одно сообщение" 0 1 "select count(*) from notifications where user_id = '${P}d1' and kind = 'remote_ending'"
R=$(q -c "select id from remote_periods where member_id = '$M'")
# 0442: способ оплаты исправляют, пока записывается отмена. Кто бы ни успел первым, способ у оплаты и сторно один
PAY=$(q -c "select payment_id from remote_periods where id = '$R'")
(ids a1; echo "select remote_void_payment('$R', 'Ошибка'); select pg_sleep(0.8); commit;") | $PSQL -At -d "$DB" >"$out/t1" 2>&1 & sleep 0.3
(ids a2; echo "select payment_method_change('service_payments', '$PAY', 'Наличные', 'Перевод'); commit;") | $PSQL -At -d "$DB" >"$out/t2" 2>&1 & wait
check "исправление способа во время отмены: отклонено, способ у оплаты и сторно один" 1 "2 1" "select count(*) || ' ' || count(distinct method) from service_payments where player_id = '$PL'"
twice a1 "remote_void_payment('$R', 'Ошибка')"
check "двойная отмена оплаты: одно сторно" 0 "1 0.00" "select count(*) filter (where op = 'reversal') || ' ' || sum(amount) from service_payments where player_id = '$PL'"
# Разрешение на видео ждёт ухода из подписки и не записывается: доступ проверяется ещё раз под блокировкой (0398)
(ids d1; echo "select remote_apply('${P}22', 'Ученик Второй', extract(year from now())::int - 9, '', 'rc-conc'); commit;") | $PSQL -At -d "$DB" >"$out/t2" 2>&1
M2=$(q -c "select id from remote_members where club_id = '${P}c1' and id <> '$M'"); PL2=$(q -c "select player_id from remote_members where id = '$M2'")
(ids a1; echo "select remote_confirm_payment('$M2', 95, null, 'Перевод', tbilisi_day(now()), '${P}39'); commit;") | $PSQL -At -d "$DB" >"$out/t2" 2>&1
q -c "update remote_periods set starts_at = now() - interval '40 days', ends_at = now() - interval '10 days' where member_id = '$M2'"
(ids d1; echo "select remote_leave('$M2'); select pg_sleep(0.8); commit;") | $PSQL -At -d "$DB" >"$out/t1" 2>&1 & sleep 0.3
(ids d1; echo "select homework_consent_set('$PL2', true, 'remote-v1'); commit;") | $PSQL -At -d "$DB" >"$out/t2" 2>&1 & wait
check "разрешение на видео во время ухода из подписки: отклонено и не записано" 1 "t 0" "select (select (closed_at is not null)::text::char from remote_members where id = '$M2') || ' ' || (select count(*) from homework_video_consents where player_id = '$PL2' and granted)"
twice d1 "remote_leave('$M')"
check "двойной уход: ученик закрыт, платежи на месте" 0 "t 2" "select (select (closed_at is not null)::text::char from remote_members where id = '$M') || ' ' || (select count(*) from service_payments where player_id = '$PL')"
q -c "insert into data_requests (id, user_id, kind, status) values ('${P}51', '${P}d1', 'delete', 'open')"
twice a1 "erase_parent('${P}51')"
check "двойное удаление данных родителя: выполнено один раз" 2 1 "select count(*) from audit_log where action = 'erase_parent' and entity_id = '${P}d1'"
rm -rf "$out"; clean
exit $fail
