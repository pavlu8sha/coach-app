#!/usr/bin/env bash
# Конкурентный тест идемпотентности revoke_consent (#889): два одновременных
# вызова не должны давать второй отзыв, второй аудит или удалять новый запрос.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as_sql() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

CL=00000000-0000-0000-0000-000008890001
GR=00000000-0000-0000-0000-000008890002
P=00000000-0000-0000-0000-000008890010
K=00000000-0000-0000-0000-000008890020
V=00000000-0000-0000-0000-000008890030
RC=0
race() {
  $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1" >"$TMP/a.out" 2>&1 & local a=$!
  sleep 1
  $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$2" >"$TMP/b.out" 2>&1 & local b=$!
  wait $a; local ra=$?; wait $b; local rb=$?
  RC=$((ra + rb))
}
dead() { cat "$TMP/a.out" "$TMP/b.out" 2>/dev/null | grep -ci 'deadlock detected'; }
events() { q -c "select count(*) from parental_consent_events where parent_user_id = '$P' and player_id = '$K' and consent_type = 'data_processing' and event = 'revoked'"; }
audit_revoke() { q -c "select count(*) from audit_log where actor_id = '$P' and action = 'revoke_consent' and entity_id = '$K'"; }
audit_consent() { q -c "select count(*) from audit_log where actor_id = '$P' and action = 'consent_revoked' and entity_id = '$K'"; }
requests() { q -c "select count(*) from link_requests where user_id = '$P' and player_id = '$K'"; }
status() { q -c "select status from parental_consents where parent_user_id = '$P' and player_id = '$K' and consent_type = 'data_processing'"; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; cat "$TMP/a.out" "$TMP/b.out" 2>/dev/null | head -20; fi; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Клуб #889 concurrency');
insert into groups (id, club_id, name) values ('$GR', '$CL', 'Группа #889 concurrency');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$P', 8890010, 'Родитель #889', false, '$CL');
insert into players (id, club_id, group_id, full_name) values ('$K', '$CL', '$GR', 'Ребёнок #889');
insert into club_settings (club_id, key, scope, value) values ('$CL', 'consent.mode', '', 'all');
-- Версия должна быть текущей в общей тестовой базе, где предыдущие
-- concurrency-тесты могли оставить более позднюю действующую версию.
insert into consent_doc_versions (id, consent_type, version, effective_from, coach_contacts)
  values ('$V', 'data_processing', 'syn-889-conc', now(), true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
  values ('$K', '$P', 'ok-v1', now());
SQL
{ as_sql "$P"; echo "select accept_consent('$K', 'data_processing', '$V');"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null
q -c "insert into link_requests (user_id, player_id, status, consent_version) values ('$P', '$K', 'approved', 'ok-v1')"

cat >"$TMP/a.sql" <<SQL
begin; $(as_sql "$P") select revoke_consent('$K'); select pg_sleep(3); commit;
SQL
cat >"$TMP/b.sql" <<SQL
begin; $(as_sql "$P") select revoke_consent('$K'); commit;
SQL
race "$TMP/a.sql" "$TMP/b.sql"
check "1. одновременные отзывы: оба вызова без ошибок и deadlock" '[ "$RC" = 0 ] && [ "$(dead)" = 0 ]'
check "2. одновременные отзывы: одно событие revoked" '[ "$(events)" = 1 ]'
check "3. одновременные отзывы: одна запись revoke_consent" '[ "$(audit_revoke)" = 1 ]'
check "4. одновременные отзывы: одна запись consent_revoked" '[ "$(audit_consent)" = 1 ]'
check "5. одновременные отзывы: запрос удалён" '[ "$(requests)" = 0 ] && [ "$(status)" = revoked ]'

q -c "insert into link_requests (user_id, player_id, status, consent_version) values ('$P', '$K', 'pending', 'ok-v1')"
cat >"$TMP/a.sql" <<SQL
begin; $(as_sql "$P") select revoke_consent('$K'); select pg_sleep(3); commit;
SQL
cat >"$TMP/b.sql" <<SQL
begin; $(as_sql "$P") select revoke_consent('$K'); commit;
SQL
race "$TMP/a.sql" "$TMP/b.sql"
check "6. повторные одновременные отзывы: оба вызова без ошибок и deadlock" '[ "$RC" = 0 ] && [ "$(dead)" = 0 ]'
check "7. повторные одновременные отзывы: событий по-прежнему одно" '[ "$(events)" = 1 ]'
check "8. повторные одновременные отзывы: аудитов по-прежнему по одному" '[ "$(audit_revoke)" = 1 ] && [ "$(audit_consent)" = 1 ]'
check "9. повторные одновременные отзывы: новый запрос сохранён" '[ "$(requests)" = 1 ] && [ "$(status)" = revoked ]'

[ "$fail" = 0 ] && echo "ok - конкурентная идемпотентность revoke_consent (#889)" || { echo "not ok - конкурентная идемпотентность revoke_consent (#889)"; exit 1; }
