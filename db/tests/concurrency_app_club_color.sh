#!/usr/bin/env bash
# 0485 (#1643, Д5–Д8): одновременные изменения цвета клуба из кабинета владельца приложения и из настроек клуба. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_c485"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" "$@"; }
q -f db/ops/rollback-0488-app-club-color-off.sql >/dev/null # 0488 (#1647) закрыла вызов: на копии проверяется 0485 до нее
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; tail -n +1 "$T"/* 2>/dev/null || true; fail=1; }
id() { printf '04850000-0000-0000-0001-0000000000%s' "$1"; }
CL=$(id 01); CB=$(id 02); OWN=$(id 11); OWN2=$(id 12); AD=$(id 13)
as() { printf "set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}';" "$1"; }
q <<SQL
insert into clubs (id, name) values ('$CL', 'Гонки цвета'), ('$CB', 'Соседний клуб');
insert into club_profile (club_id, title, bot_username, invite_code) values ('$CL', 'Гонки', 'c_485', 'c-485'), ('$CB', 'Соседний', 'd_485', 'd-485');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$OWN', 99048550, 'Платформа', false, null), ('$OWN2', 99048551, 'Платформа 2', false, null), ('$AD', 99048552, 'Админ', true, '$CL');
insert into owner_private.grants (user_id, role) values ('$OWN', 'super_admin'), ('$OWN2', 'super_admin');
SQL
rev() { q -c "select public.club_color_revision('$CL')"; }
color() { q -c "select coalesce((select value from club_settings where club_id = '$CL' and key = 'brand.color'), 'нет')"; }
events() { q -c "select count(*) from audit_log where entity = 'club_settings' and entity_id = '$CL' and id > $1"; }
lit() { [ "$1" = null ] && echo null || echo "'$1'"; }
set_() { printf "select app_club_color_set('%s', %s, %s) ->> 'changed';" "$CL" "$(lit "$1")" "$2"; }
own() { printf "select club_setting_write('%s', 'brand.color', '', %s);" "$CL" "$(lit "$1")"; } # администратор клуба
start() { q -c "delete from club_settings where club_id = '$CL' and key = 'brand.color'"; [ "$1" = null ] || q -c "insert into club_settings (club_id, key, value) values ('$CL', 'brand.color', '$1')"; rm -f "${T:?}"/*; }
# Ждет, пока первая транзакция изменит цвет и уснет, а вторая встанет в очередь за ней
held() { local i; for i in $(seq 200); do [ "$(q -c "select count(*) from pg_stat_activity where datname = '$DB' and $1")" -ge 1 ] && return 0; sleep 0.02; done; echo "not ok - не дождались: $1"; fail=1; }
pair() { # первая команда, вторая команда, чем кончается первая
  q -c "begin; $1 select pg_sleep(0.7); ${3:-commit}" >"$T/a" 2>&1 & held "wait_event = 'PgSleep'"
  q -c "$2" >"$T/b" 2>&1 & held "wait_event_type = 'Lock'"; wait; }
conflict() { grep -q '55000: conflict' "$T/b"; }

for from in null '#7a1f2b'; do for to in '#c8102e' null; do
  [ "$from" = "$to" ] && continue
  n="было $from, первый ставит $to"
  start "$from"; r=$(rev); pair "$(as "$OWN") $(set_ "$to" "$r")" "$(as "$OWN2") $(set_ '#00843d' "$r")"
  conflict && [ "$(color)" = "${to/null/нет}" ] && [ "$(events "$r")" = 1 ] && ok "Д5: $n, второй владелец приложения получил отказ" || bad "Д5: $n"
  start "$from"; r=$(rev); pair "$(as "$OWN") $(set_ "$to" "$r")" "$(as "$OWN") $(set_ "$to" "$r")"
  grep -qx false "$T/b" && [ "$(color)" = "${to/null/нет}" ] && [ "$(events "$r")" = 1 ] && ok "Д6: $n, двойное нажатие дало одну запись" || bad "Д6: $n"
  start "$from"; r=$(rev); pair "$(as "$AD") $(own "$to")" "$(as "$OWN") $(set_ '#00843d' "$r")"
  conflict && [ "$(color)" = "${to/null/нет}" ] && ok "Д7: $n, изменение администратора клуба не перезаписано" || bad "Д7: $n"
  start "$from"; r=$(rev); pair "$(as "$AD") $(own "$to")" "$(as "$OWN") $(set_ '#00843d' "$r")" rollback
  grep -qx true "$T/b" && [ "$(color)" = '#00843d' ] && ok "Д7: $n, администратор откатился, цвет платформы записан" || bad "Д7: $n, откат"
done; done

# Цвета нет, а администратор ставит и сбрасывает его в одной транзакции: строки нет, но версия уже другая
start null; r=$(rev); pair "$(as "$AD") $(own '#c8102e') $(own null)" "$(as "$OWN") $(set_ '#00843d' "$r")"
conflict && [ "$(color)" = нет ] && ok "Д7: установка и сброс администратором замечены" || bad "Д7: установка и сброс"

# Право отозвано, пока запрос ждал
start '#7a1f2b'; r=$(rev)
q -c "begin; $(as "$AD") $(own '#c8102e') reset role; update owner_private.grants set revoked_at = now(), revoked_by = 'test' where user_id = '$OWN2'; select pg_sleep(0.7); commit" >"$T/a" 2>&1 & held "wait_event = 'PgSleep'"
q -c "$(as "$OWN2") $(set_ '#c8102e' "$r")" >"$T/b" 2>&1 & held "wait_event_type = 'Lock'"; wait
grep -q '42501: forbidden' "$T/b" && ok "Д8: право отозвано во время ожидания, строка цвета есть, отказ" || bad "Д8: отзыв права"
# Отзыв необратим (реестр прав только дополняется), поэтому возврат права это новая запись
give() { q -c "insert into owner_private.grants (user_id, role) values ('$OWN2', 'super_admin')"; }
take() { q -c "update owner_private.grants set revoked_at = now(), revoked_by = 'test' where user_id = '$OWN2' and revoked_at is null"; }
give
# Строки цвета нет: запрос ждет не чтение, а вставку. Право отзывают отдельной транзакцией, потом чужая вставка срывается, и своя проходит
start null; r=$(rev)
q -c "begin; $(as "$AD") $(own '#c8102e') select pg_sleep(1); rollback" >"$T/a" 2>&1 & held "wait_event = 'PgSleep'"
q -c "$(as "$OWN2") $(set_ '#00843d' "$r")" >"$T/b" 2>&1 & held "wait_event_type = 'Lock'"
take; wait
grep -q '42501: forbidden' "$T/b" && [ "$(color)" = нет ] && [ "$(events "$r")" = 0 ] && ok "Д8: право отозвано во время ожидания вставки, отказ без записи и без следа в журнале" || bad "Д8: отзыв права во время вставки"
# То же, но запрос ждет строку клуба, на которую ссылается новая запись
give; start null; r=$(rev)
q -c "begin; select 1 from clubs where id = '$CL' for update; select pg_sleep(1); commit" >"$T/a" 2>&1 & held "wait_event = 'PgSleep'"
q -c "$(as "$OWN2") $(set_ '#00843d' "$r")" >"$T/b" 2>&1 & held "wait_event_type = 'Lock'"
take; wait
grep -q '42501: forbidden' "$T/b" && [ "$(color)" = нет ] && [ "$(events "$r")" = 0 ] && ok "Д8: право отозвано во время ожидания строки клуба, отказ без записи" || bad "Д8: отзыв права, строка клуба"
give

# 20 кругов: два владельца приложения и администратор клуба меняют цвет одновременно с одной версии. Успешных записей платформы не больше одной, и только поверх известной версии.
wrong=0
for i in $(seq 20); do
  start "$([ $((i % 2)) = 0 ] && echo null || echo '#7a1f2b')"; r=$(rev)
  q -c "$(as "$OWN") select pg_sleep(random() * 0.02)" -c "$(as "$OWN") $(set_ '#c8102e' "$r")" >"$T/a" 2>&1 & q -c "$(as "$AD") select pg_sleep(random() * 0.02)" -c "$(as "$AD") $(own "$([ $((i % 3)) = 0 ] && echo null || echo '#6f2c91')")" >"$T/c" 2>&1 &
  q -c "$(as "$OWN2") select pg_sleep(random() * 0.02)" -c "$(as "$OWN2") $(set_ '#00843d' "$r")" >"$T/b" 2>&1 & wait || true
  wins=$(cat "$T/a" "$T/b" | grep -cx true || true)
  first=$(q -c "select coalesce(p.actor_id::text, '') from audit_log a left join club_settings_private.audit_actor p on p.event_id = a.id where a.entity = 'club_settings' and a.entity_id = '$CL' and a.id > $r order by a.id limit 1")
  { [ "$wins" -le 1 ] && ! grep -q deadlock "$T"/* && ! grep -q ERROR "$T/c" && { [ "$wins" = 0 ] || [ "$first" = "$OWN" ] || [ "$first" = "$OWN2" ]; }; } || { wrong=$((wrong + 1)); echo "круг $i: побед $wins, первым был $first"; }
done
[ "$wrong" = 0 ] && ok "Д5: 20 кругов в случайном порядке без потерянных изменений и взаимных блокировок" || bad "Д5: случайный порядок, расхождений $wrong"
[ "$(q -c "select count(*) from audit_log where entity = 'club_settings' and entity_id = '$CB'")" = 0 ] && ok "соседний клуб не затронут" || bad "соседний клуб"
# Д9 (#1645): чтение без записи отвечает цветом и версией одного момента. Только в этой копии проверка права спит секунду: администратор успевает между двумя чтениями.
start null; r=$(rev)
q -c "create or replace function owner_private.is_app_owner() returns boolean language sql volatile security definer set search_path = '' as \$\$ select pg_catalog.pg_sleep(1) is not null and exists (select 1 from owner_private.grants g where g.user_id = public.current_user_id() and g.role = 'super_admin' and g.revoked_at is null) \$\$"
q -c "$(as "$OWN") select app_club_color_set('$CL', null, $r)" >"$T/b" 2>&1 & sleep 1.5; q -c "$(as "$AD") $(own '#c8102e')" >"$T/a" 2>&1; wait
conflict && [ "$(color)" = '#c8102e' ] && ok "Д9: сброс, пока администратор ставил цвет: отказ, а не старый цвет с новой версией" || bad "Д9: цвет и версия из разных моментов"
q -c "begin isolation level repeatable read; $(as "$OWN") $(set_ '#c8102e' 0) commit" >"$T/i" 2>&1 || true
grep -q 'color requires read committed' "$T/i" && ok "застывший снимок отклоняется" || bad "застывший снимок"
exit $fail
