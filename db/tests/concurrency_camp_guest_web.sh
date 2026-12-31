#!/usr/bin/env bash
# 0480 (Г7, Г5, Г2, Г9): одновременные отправка одной формы, нажатия «Отправить заявку», «Не отправлять», закрытие приема и одобрение на последнее место.
# Запуск из scripts/run-db-tests.sh.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
id() { printf '04800000-0000-0000-0001-%012d' "$1"; }
code() { printf '0480c0de-0000-4000-9000-%012d' "$1"; }
q <<SQL
insert into clubs (id, name) values ('$(id 1)', 'Конкурентность 0480');
insert into club_profile (club_id, title, bot_username, invite_code) values ('$(id 1)', 'Конкурентность 0480', 'race480bot', 'race-480');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$(id 11)', 9480111, 'Владелец', true, '$(id 1)'), ('$(id 12)', 9480112, 'Семья 1', false, '$(id 1)'), ('$(id 13)', 9480113, 'Семья 2', false, '$(id 1)');
insert into owner_private.grants (user_id, role, club_id) values ('$(id 11)', 'owner', '$(id 1)');
insert into camps (id, club_id, name, starts_on, ends_on, active, slug, capacity) values ('$(id 31)', '$(id 1)', 'Гонка 0480', '2099-01-01', '2099-01-05', true, 'race-480', 1);
insert into camp_tariffs (id, camp_id, name, price) values ('$(id 41)', '$(id 31)', 'Тариф', 100);
SQL
owner="set role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$(id 11)\",\"role\":\"authenticated\"}', false);"
submit() { echo "set role anon; select camp_guest_submit('race-480', '$(code "$1")', 'Гонка $2', '2014-01-01', 'Родитель', '5555555', '$(id 41)', 'camp-guest-1');"; }
confirm() { echo "set role service_role; select camp_guest_confirm_by_telegram('race480bot', $2, '$(code "$1")', $3, 'Новый');"; }
# Первый сеанс держит транзакцию открытой 0,6 с, второй в это время делает свое и ждет блокировку.
race() { # $1, $2: SQL двух сеансов; вывод в $T/1 и $T/2
  { echo "begin; $1 select pg_sleep(0.6); commit;" | $PSQL -X -q -At -d "$DB" >"$T/1" 2>&1; } & local a=$!
  sleep 0.2; { echo "$2" | $PSQL -X -q -At -d "$DB" >"$T/2" 2>&1; } & local b=$!
  wait $a || true; wait $b || true
}
q -c "$owner select camp_guest_intake_set('$(id 31)', true)" >/dev/null

race "$(submit 1 Один)" "$(submit 1 Один)"
[ "$(q -c "select count(*) from camp_guest_requests where camp_id = '$(id 31)'")" = 1 ] && [ "$(grep -h link "$T/1")" = "$(grep -h link "$T/2")" ] && grep -q link "$T/1" \
  && ok "двойная отправка формы: один черновик, одинаковый ответ" || { bad "двойная отправка формы"; cat "$T"/[12]; }

race "$(confirm 1 9480112 null)" "$(confirm 1 9480112 null)"
[ "$(q -c "select count(*) from camp_applications where camp_id = '$(id 31)'")" = 1 ] && [ "$(grep -hc '"state": "new"' "$T/1" "$T/2" | paste -sd,)" = "1,1" ] \
  && ok "двойное нажатие: одна заявка, оба ответа одинаковы" || { bad "двойное нажатие"; cat "$T"/[12]; }

q -c "$(submit 2 Два)" >/dev/null
race "$(confirm 2 9480113 null)" "$(confirm 2 9480112 null)"
grep -q '"state": "new"' "$T/1" && grep -q taken "$T/2" && [ "$(q -c "select count(*) from camp_applications where camp_id = '$(id 31)'")" = 2 ] \
  && ok "два аккаунта: заявку получает первый, второй получает отказ" || { bad "два аккаунта"; cat "$T"/[12]; }

q -c "$(submit 3 Три)" >/dev/null
race "$(confirm 3 9480119 "'$(id 19)'")" "$(confirm 3 9480119 "'$(id 19)'")"
[ "$(q -c "select count(*) from users where telegram_id = 9480119 and id = '$(id 19)'")" = 1 ] && [ "$(q -c "select count(*) from camp_applications where child_name = 'Гонка Три'")" = 1 ] \
  && ok "новый человек, двойное нажатие: один аккаунт и одна заявка" || { bad "новый человек"; cat "$T"/[12]; }

q -c "$(submit 4 Четыре)" >/dev/null
race "$(confirm 4 9480113 null)" "set role service_role; select camp_guest_discard_by_telegram('race480bot', '$(code 4)');"
[ "$(tail -1 "$T/2")" = f ] && [ "$(q -c "select count(*) from camp_applications where child_name = 'Гонка Четыре'")" = 1 ] \
  && ok "«Не отправлять» после подтверждения заявку не удаляет" || { bad "отправка и отказ"; cat "$T"/[12]; }

race "$(submit 5 Пять)" "$owner select camp_guest_intake_set('$(id 31)', false);"
grep -q link "$T/1" && [ "$(q -c "select count(*) from camp_guest_requests where camp_id = '$(id 31)' and application_id is null")" = 0 ] \
  && ok "закрытие приема ждет отправку и удаляет ее черновик" || { bad "отправка и закрытие"; cat "$T"/[12]; }
q -c "$owner select camp_guest_intake_set('$(id 31)', true)" >/dev/null
q -c "$(submit 6 Шесть)" >/dev/null
race "$(confirm 6 9480119 null)" "$owner select camp_guest_intake_set('$(id 31)', false);"
grep -q '"state": "new"' "$T/1" && [ "$(q -c "select count(*) from camp_guest_requests r join camp_applications a on a.id = r.application_id where a.child_name = 'Гонка Шесть'")" = 1 ] \
  && ok "закрытие приема во время подтверждения: заявка и согласие сохранены" || { bad "подтверждение и закрытие"; cat "$T"/[12]; }

decide() { echo "$owner select camp_application_decide((select id from camp_applications where child_name = '$1'), true, null);"; }
race "$(decide 'Гонка Один')" "$(decide 'Гонка Два')"
grep -q 'camp full' "$T/2" && [ "$(q -c "select count(*) from camp_participants where camp_id = '$(id 31)' and status = 'registered'")" = 1 ] \
  && ok "одно место: одобрена одна заявка" || { bad "одно место"; cat "$T"/[12]; }
exit $fail
