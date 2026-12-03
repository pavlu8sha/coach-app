#!/usr/bin/env bash
# Откат 0223 (db/ops/rollback-0223-match-rating-points.sql) на ИЗОЛИРОВАННОЙ локальной базе: все миграции применены (кроме 0224, ей нужны клубы и версии правил),
# затем выполняется откат. Проверяется, что откат снимает проверки оценки и НЕ стирает последние тела save_match и remove_match_player
# (0225, 0227, 0233), что колонка оценки остаётся, а матч по-прежнему сохраняется. Запуск из scripts/run-db-tests.sh: DB_NAME и PSQL берутся оттуда.
# Production не затрагивается: local_db_guard в run-db-tests.sh разрешает только локальный сервер.
set -uo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}_rb"
PSQL="${PSQL:-psql}"
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
$PSQL -q -d postgres -c "drop database if exists $DB" -c "create database $DB" || exit 1
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
q -f db/tests/setup_local.sql >/dev/null
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role" -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role"
for f in db/migrations/*.sql; do
  case "$f" in *0224_points_rules_match_rating*) continue ;; esac
  q -f "$f" >/dev/null 2>/tmp/rb_err.$$ || { bad "миграция $f не применилась: $(head -3 /tmp/rb_err.$$)"; $PSQL -q -d postgres -c "drop database if exists $DB"; exit 1; }
done
rm -f /tmp/rb_err.$$

def() { q -c "select md5(pg_get_functiondef('public.$1'::regprocedure))"; }
has() { q -c "select pg_get_functiondef('public.$1'::regprocedure) like '%$2%'"; }
SAVE='save_match(uuid,uuid,date,text,integer,integer,jsonb)'; REM='remove_match_player(uuid,uuid)'

# предусловия: после миграций в save_match есть изменения 0233, в remove_match_player изменения 0225, оценка проверяется
[ "$(has "$SAVE" match_fees_apply_played)" = t ] && ok "до отката: save_match содержит изменения 0233" || bad "до отката: в save_match нет изменений 0233"
[ "$(has "$REM" mclub)" = t ] && ok "до отката: remove_match_player содержит проверку клуба 0225" || bad "до отката: в remove_match_player нет проверки клуба"
[ "$(q -c "select to_regprocedure('public.match_rating_check(uuid)') is not null")" = t ] && ok "до отката: проверка оценок есть" || bad "до отката: проверки оценок нет"
s1=$(def "$SAVE"); r1=$(def "$REM")

# откат (дважды: повторный запуск безопасен)
for i in 1 2; do
  q -f db/ops/rollback-0223-match-rating-points.sql >/dev/null 2>/tmp/rb_err.$$ && ok "откат 0223 выполнен (запуск $i)" || bad "откат 0223 (запуск $i): $(head -3 /tmp/rb_err.$$)"
done
rm -f /tmp/rb_err.$$

# что должно измениться
[ "$(q -c "select to_regprocedure('public.match_rating_check(uuid)') is null and to_regprocedure('public.match_players_normalize()') is null and not exists (select 1 from pg_trigger where tgname in ('match_rating_players_check','match_rating_matches_check','match_players_normalize_biu'))")" = t ] \
  && ok "после отката: проверки оценок и триггеры сняты" || bad "после отката: проверки оценок остались"
[ "$(has 'points_reconcile_match(uuid)' 'match,model')" = f ] && ok "после отката: points_reconcile_match без модели оценки" || bad "после отката: points_reconcile_match всё ещё по оценке"
[ "$(has 'notify_points_ledger()' 'оценка')" = f ] && ok "после отката: notify_points_ledger без текста оценки" || bad "после отката: notify_points_ledger по оценке"
# что должно остаться
[ "$(def "$SAVE")" = "$s1" ] && ok "после отката: save_match не изменён (0225, 0227, 0233 сохранены)" || bad "после отката: save_match изменился"
[ "$(def "$REM")" = "$r1" ] && ok "после отката: remove_match_player не изменён (0225 сохранён)" || bad "после отката: remove_match_player изменился"
[ "$(has "$SAVE" match_fees_apply_played)" = t ] && [ "$(has "$REM" mclub)" = t ] && ok "после отката: изменения 0233 и 0225 на месте" || bad "после отката: изменения поздних миграций потеряны"
[ "$(q -c "select count(*) from information_schema.columns where table_name = 'match_players' and column_name = 'performance_rating'")" = 1 ] && ok "после отката: колонка оценки сохранена" || bad "после отката: колонка оценки удалена"
r=$(q -c "select bool_and(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')) from unnest(array['public.points_reconcile_match(uuid)','public.notify_points_ledger()','public.match_revisions_log_player()','public.points_consistency_run(boolean)']::regprocedure[]) f")
[ "$r" = t ] && ok "после отката: внутренние функции недоступны authenticated и anon при умолчаниях Supabase" || bad "после отката: внутренние функции открыты ($r)"
r=$(q -c "select has_function_privilege('authenticated', 'public.match_rsvp_restore_marks(uuid)', 'execute') and not has_function_privilege('anon', 'public.match_rsvp_restore_marks(uuid)', 'execute') and has_function_privilege('authenticated', 'public.save_match(uuid,uuid,date,text,integer,integer,jsonb)', 'execute') and has_function_privilege('authenticated', 'public.remove_match_player(uuid,uuid)', 'execute')")
[ "$r" = t ] && ok "после отката: права публичных функций прежние" || bad "после отката: права публичных функций ($r)"

# работоспособность: тренер сохраняет матч и убирает игрока (старая модель, оценки не требуются)
C=00000000-0000-0000-0000-00000000c0f1; U=00000000-0000-0000-0000-0000000000c1; G=00000000-0000-0000-0000-0000000000e1
P1=00000000-0000-0000-0000-00000000d001; P2=00000000-0000-0000-0000-00000000d002
q <<SQL >/dev/null
insert into clubs (id, name) values ('$C', 'Клуб проверки');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$U', 9980301, 'Тренер', false, '$C');
insert into groups (id, club_id, name) values ('$G', '$C', 'U10-A');
insert into coach_groups (user_id, group_id) values ('$U', '$G');
insert into players (id, club_id, group_id, full_name, status) values ('$P1', '$C', '$G', 'Игрок 1', 'active'), ('$P2', '$C', '$G', 'Игрок 2', 'active');
insert into rules (club_id, code, points, explanation, active_from) values
  ('$C', 'match_played', 1, 'Участие', '2020-01-01'), ('$C', 'match_win', 2, 'Победа', '2020-01-01'), ('$C', 'match_best', 3, 'Лучший', '2020-01-01'), ('$C', 'match_goal', 1, 'Гол', '2020-01-01');
SQL
as_coach="select set_config('role','authenticated',true), set_config('request.jwt.claims', json_build_object('sub','$U','role','authenticated')::text, true);"
mid=$(q -c "begin; $as_coach select save_match(null, '$G', date '2025-03-10', 'Соперник', 2, 1, '[{\"player_id\":\"$P1\",\"played\":true,\"goals\":1,\"best\":true},{\"player_id\":\"$P2\",\"played\":true,\"goals\":0,\"best\":false}]'::jsonb); commit;" 2>&1 | tail -3 | grep -E '^[0-9a-f-]{36}$' | head -1)
[ -n "$mid" ] && ok "после отката: тренер сохраняет матч без оценок" || bad "после отката: матч без оценок не сохранился"
r=$(q -c "select count(*) from match_players where match_id = '$mid' and played")
[ "$r" = 2 ] && ok "после отката: состав записан" || bad "после отката: состав ($r)"
q -c "begin; $as_coach select remove_match_player('$mid', '$P2'); commit;" >/dev/null 2>&1 && [ "$(q -c "select count(*) from match_players where match_id = '$mid'")" = 1 ] && ok "после отката: тренер убирает игрока из матча" || bad "после отката: remove_match_player не работает"

$PSQL -q -d postgres -c "drop database if exists $DB"
exit $fail
