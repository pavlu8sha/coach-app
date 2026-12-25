#!/usr/bin/env bash
# 0446: одновременные приглашение, отзыв и создание клуба по одной ссылке. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
SRC="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
# Копия базы: club_create требует паспорт у каждого клуба, а клубы соседних сценариев его не имеют; их данные здесь не меняем.
DB="${SRC}_conc446"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
C=04460000-0000-0000-0000-00000000c001; A=04460000-0000-0000-0000-00000000c011; N=04460000-0000-0000-0000-00000000c012
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
OWNER="select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$A','role','authenticated')::text, false);"
SERVICE="set role service_role;"
T=$(mktemp -d); trap 'rm -rf "$T"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q <<SQL
insert into clubs (id, name) values ('$C', 'Конкурентность 0446');
update club_profile set bot_username = 'other_bot_446', invite_code = 'old-' || md5(club_id::text);
insert into club_profile (club_id, title, bot_username, invite_code)
  select id, name, 'other_bot_446', 'old-' || md5(id::text) from clubs c where id <> '$C' and not exists (select 1 from club_profile p where p.club_id = c.id);
insert into club_profile (club_id, title, bot_username, invite_code) values ('$C', 'Конкурентность 0446', 'kicksapp', 'conc-446');
-- в общей базе остаются люди без клуба из соседних сценариев, club_create при них отказывает
update users set club_id = '$C' where club_id is null;
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$A', 4469911, '$C', 'Владелец', true);
insert into owner_private.grants (user_id, role, club_id) values ('$A', 'owner', '$C'), ('$A', 'super_admin', null);
insert into rules (club_id, code, version, points, explanation, active_from) values ('$C', 'attendance_present', 1, 1, 'Тренировка', date '2026-01-01');
insert into points_rule_versions (club_id, effective_from, params) values ('$C', date '2026-12-01', '{"training":{"group":1}}'::jsonb);
delete from owner_private.club_invites;
SQL
# Первая сессия держит транзакцию 1 с, вторая приходит в это время. Ошибки обеих в $3.1 и $3.2.
pair() { # $1 роль, $2 запрос, $3 файл
  echo "$1 begin; select $2; select pg_sleep(1); commit;" | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>"$3.1" & local a=$!
  sleep 0.4
  echo "$1 select $2;" | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>"$3.2" & local b=$!
  wait $a || true; wait $b || true
}
echo "$OWNER select club_invite_create(null) from generate_series(1,19);" | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null
pair "$OWNER" "club_invite_create('пара')" "$T/create"
[ "$(q -c "select count(*) from owner_private.club_invites")" = 20 ] && [ ! -s "$T/create.1" ] && grep -q 'too many invites' "$T/create.2" \
  && ok "П5: из двух одновременных приглашений у предела создано одно" || bad "П5: предел ($(cat "$T/create.1" "$T/create.2"))"
I=$(q -c "select id from owner_private.club_invites where note = 'пара'")
pair "$OWNER" "club_invite_revoke('$I')" "$T/revoke"
[ "$(q -c "select (select count(*) from owner_private.club_invites where id='$I' and revoked_at is not null) || ':' || (select count(*) from audit_log where entity='club_invite' and entity_id='$I' and action='change')")" = 1:1 ] \
  && [ ! -s "$T/revoke.1" ] && [ ! -s "$T/revoke.2" ] && ok "П3: двойной отзыв записан один раз" || bad "П3: отзыв ($(cat "$T/revoke.1" "$T/revoke.2"))"
TOK=$({ echo "$OWNER"; echo "select 'tok=' || (club_invite_create('клуб')->>'token');"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" | sed -n 's/^tok=//p')
pair "$SERVICE" "club_self_create('conc_446_bot','new_$TOK','$N',4469912,'Новый','{\"title\":\"Клуб по ссылке 0446\",\"currency\":\"GEL\",\"time_zone\":\"Asia/Tbilisi\"}')" "$T/club"
[ "$(q -c "select (select count(*) from club_profile where bot_username='conc_446_bot') || ':' || (select count(*) from users where telegram_id=4469912) || ':' || (select count(*) from owner_private.grants where user_id='$N' and role='owner')")" = 1:1:1 ] \
  && [ ! -s "$T/club.1" ] && grep -q 'club link inactive' "$T/club.2" && ok "К6: два одновременных запроса по одной ссылке создали один клуб" || bad "К6: клуб ($(cat "$T/club.1" "$T/club.2"))"
# 0457 Г5: запрос на привязку, начатый раньше создания клуба, отменяет переход гостя Kickstart
G=04460000-0000-0000-0000-00000000c013; P=04460000-0000-0000-0000-00000000c014
q -c "insert into users (id, telegram_id, club_id, display_name) values ('$G', 4469913, '$C', 'Гость')" -c "insert into players (id, club_id, full_name, status) values ('$P', '$C', 'Ребенок 0457', 'active')"
TOK=$({ echo "$OWNER"; echo "select 'tok=' || (club_invite_create('гость')->>'token');"; } | $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" | sed -n 's/^tok=//p')
echo "begin; insert into link_requests (user_id, player_id, consent_version, consent_given_at) select '$G', '$P', version, now() from consent_versions limit 1; select pg_sleep(1); commit;" | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>"$T/move.1" & R=$!
sleep 0.4
echo "$SERVICE select club_self_create('conc_446_bot','new_$TOK','$G',4469913,'Гость','{\"title\":\"Клуб гостя 0457\",\"currency\":\"GEL\",\"time_zone\":\"Asia/Tbilisi\",\"move\":true}');" | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>"$T/move.2" || true
wait $R || true
[ "$(q -c "select (select club_id = '$C' from users where id='$G') || ':' || (select count(*) from link_requests where user_id='$G') || ':' || (select count(*) from club_profile where title='Клуб гостя 0457')")" = true:1:0 ] \
  && [ ! -s "$T/move.1" ] && grep -q 'user has club' "$T/move.2" && ok "Г5: запрос на привязку во время создания клуба отменяет переход" || bad "Г5: переход ($(cat "$T/move.1" "$T/move.2"))"
exit $fail
