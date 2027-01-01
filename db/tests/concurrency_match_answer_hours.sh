#!/usr/bin/env bash
# 0487 (#1108): правка и перенос матча одновременно: срок ответа считается от итогового времени и от срока этого матча. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04870000-0000-0000-0000-00000000c001; A=04870000-0000-0000-0000-00000000c011; G=04870000-0000-0000-0000-00000000c041; P=04870000-0000-0000-0000-00000000c051
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"; }
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0487');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$A', 4879911, '$C', 'Админ', true);
insert into groups (id, club_id, name) values ('$G', '$C', 'U9');
insert into players (id, club_id, group_id, full_name, status) values ('$P', '$C', '$G', 'Игрок Одновременный', 'active');
insert into club_settings (club_id, key, value) values ('$C', 'matches.rsvpHours', '12');
SQL
M=$({ as; echo "select match_rsvp_create_draft('$C', 'friendly', 'U9', 'Соперник', now() + interval '100 hours', 'Стадион', null, null);"; } | q | tail -1)
{ as; echo "select match_rsvp_invite('$M', array['$P']::uuid[]); select match_rsvp_publish('$M');"; } | q >/dev/null
{ as; echo "begin; select match_rsvp_reschedule('$M', now() + interval '150 hours'); select pg_sleep(1); commit;"; } | q >/dev/null & a=$!
sleep 0.4
{ as; echo "select match_rsvp_update('$M', '{\"notes\": \"Форма белая\"}'::jsonb);"; } | q >/dev/null & b=$!
wait $a; wait $b
got=$(q -c "select round(extract(epoch from m.starts_at - i.answer_until) / 3600) || ':' || m.rsvp_hours || ':' || m.notes from matches m join match_invitations i on i.match_id = m.id where m.id = '$M'")
if [ "$got" = '12:12:Форма белая' ]; then echo "ok - перенос и правка одновременно: срок матча сохранен"; else echo "not ok - $got"; exit 1; fi
# Два запуска напоминаний сразу: семья получает одно
U=04870000-0000-0000-0000-00000000c014
q -c "insert into users (id, telegram_id, club_id, display_name) values ('$U', 4879914, '$C', 'Родитель')" -c "insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('$P', '$U', 't', now())" \
  -c "update matches set starts_at = now() + interval '40 hours', published_at = now() - interval '1 day', rescheduled_at = null where id = '$M'" -c "update match_invitations set answer_until = null where match_id = '$M'"
q -c "begin" -c "select rsvp_auto_reminders()" -c "select pg_sleep(1)" -c "commit" >/dev/null & a=$!
sleep 0.4
q -c "select rsvp_auto_reminders()" >/dev/null & b=$!
wait $a; wait $b
got=$(q -c "select count(*) from match_reminder_log where match_id = '$M'")
if [ "$got" = 1 ]; then echo "ok - два запуска напоминаний: одно сообщение"; else echo "not ok - напоминаний: $got"; exit 1; fi
# Настройку сменили, пока матч публикуется (пауза внутри записи матча): срок матча, срок ответа семьи и журнал одинаковы
M2=$({ as; echo "select match_rsvp_create_draft('$C', 'friendly', 'U9', 'Соперник 2', now() + interval '100 hours', 'Стадион', null, null);"; } | q | tail -1)
{ as; echo "select match_rsvp_invite('$M2', array['$P']::uuid[]);"; } | q >/dev/null
q -c "create function conc_0487_pause() returns trigger language plpgsql as 'begin perform pg_sleep(1); return new; end'" -c "create trigger aaa_conc_0487 before update on matches for each row when (old.id = '$M2') execute function conc_0487_pause()"
{ as; echo "select match_rsvp_publish('$M2');"; } | q >/dev/null & a=$!
sleep 0.4
q -c "update club_settings set value = '6' where club_id = '$C' and key = 'matches.rsvpHours'"
wait $a
q -c "drop trigger aaa_conc_0487 on matches" -c "drop function conc_0487_pause()"
got=$(q -c "select m.rsvp_hours || ':' || round(extract(epoch from m.starts_at - i.answer_until) / 3600) from matches m join match_invitations i on i.match_id = m.id where m.id = '$M2'")
if [ "$got" = 6:6 ]; then echo "ok - настройку сменили во время публикации: срок матча и срок ответа одинаковы"; else echo "not ok - публикация и настройка: $got"; exit 1; fi
q -c "delete from club_settings where club_id = '$C'" -c "alter table matches disable trigger match_rsvp_hours_snap" -c "update matches set rsvp_hours = 24 where club_id = '$C'" -c "alter table matches enable trigger match_rsvp_hours_snap" # rollback 0487 отказывает, пока впереди матч с другим сроком
