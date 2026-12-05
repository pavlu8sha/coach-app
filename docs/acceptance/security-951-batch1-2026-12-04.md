# #951–#953, пачка 1: 26 функций на `search_path = ''` (RLS-предикаты и функции, доступные anon)
Условия приёмки. Тесты пишутся от них: `db/tests/rls_definer_batch1_test.sql` (С1–С8), правка списка-стража в `db/tests/rls_definer_hardening_test.sql`.
Основание: слово Павла 2026-12-04 (карточка «Пачка 1: ~30 функций на `''`»), анализ на тестовой базе `/mnt/project-files/finance-269/audit-951-953-testdb-2026-12-04.md`. Миграция в проде не применяется, пока Павел не скажет.

## Состав (26 функций схемы public, имена и аргументы не меняются)
- RLS-предикаты (23): `camp_has_my_child`, `camp_location`, `camp_owns_participant`, `camp_visible_to_parent`, `can_see_team`, `club_event_current_club`, `extra_place`, `group_location`, `is_admin`, `is_any_coach`, `is_any_guardian`, `is_coach_of_club`, `is_coach_of_group`, `is_coach_of_player`, `is_guardian_in_group`, `is_guardian_of`, `is_location_admin`, `is_match_staff`, `is_self_player`, `player_location`, `points_start`, `rsvp_is_invited_guardian`, `rsvp_match_visible`.
- Доступны anon, не предикаты (3): `camp_public`, `group_rating`, `is_coach_of_subscription` (остальные пять anon-функций уже в списке предикатов).

## Условия
С1. Все 26: `SECURITY DEFINER`, `STABLE`, `search_path = ''` (точное значение), сигнатура и тип результата прежние.
С2. Права не меняются: гость (`anon`) исполняет ровно `camp_public`, `group_rating`, `is_admin`, `is_coach_of_group`, `is_coach_of_player`, `is_coach_of_subscription`, `is_guardian_in_group`, `is_guardian_of` из этих 26; `authenticated` исполняет все 26; через `PUBLIC` исполняются только семь из них (все, кроме `camp_public`, у которой явный грант `anon`), как и до миграции; остальные 18 функций `PUBLIC` не исполняет. Повторный запуск миграции ACL не меняет. Проверка на базе с привилегиями Supabase по умолчанию.
С3. Логика не меняется: на фикстурах (администратор, тренер, родитель, ребёнок, администратор площадки, посторонний) каждая функция отвечает так же, как отвечала до миграции (ожидания заданы в тесте для каждой роли).
С4. Подмена через `pg_temp`: временные таблицы с именами `users`, `coach_groups`, `player_guardians`, `child_links`, `players`, `groups`, `camps`, `camp_participants`, `location_admins`, `club_settings`, `subscriptions`, `extra_sessions`, `match_invitations`, `matches`, `point_events`, `camp_tariffs`, `camp_cancel_terms`, созданные ролью `authenticated`, не меняют результат ни одной функции (с контрольными положительными ответами).
С5. Все объекты в телах квалифицированы схемой (`public.`, `auth.`); динамического SQL, `exception when` и записи данных нет.
С6. Эти 26 функций внесены в список «нового стандарта» в `db/tests/rls_definer_hardening_test.sql`; новая anon-функция без записи в список по-прежнему роняет тест.
С7. Операционные файлы: строка `0247_definer_batch1` в `db/ops/preflight.sql` (NOT_APPLIED на базе без миграции, не падает; шаг `preflight_partial`), проверки в `db/ops/postcheck.sql`, откат `db/ops/rollback-0247-definer-batch1.sql` (возвращает прежнюю конфигурацию `search_path` через `alter function ... set search_path`, тела при откате остаются квалифицированными: они работают при любом пути). Строки preflight 0222 (is_admin) и 0225 (club_event_current_club, is_any_coach) принимают и прежний путь, и пустой (после 0247 функции на пустом); тесты состояний этих строк обновлены. Тест `rls_match_club_helpers_pg_temp_test` проверяет саму 0225 (применяет её заново) и не меняется.
С8. Полный `scripts/run-db-tests.sh`, `npm run build`, `npx vitest run` зелёные.

## Не входит
Остальные 439 функций (399 на `public`, 66 на `public, pg_temp`), массовая правка конфигурации, закрытие #951–#953 (после пачек остаются открытыми), применение в проде, изменение логики любой из функций.

## Остаточные риски
- Функции, вызывающие эти предикаты и остающиеся на `public`, не затронуты; пачка меняет только перечисленные 26.
- Независимой проверки второй моделью нет (решение владельца 2026-11-11); риск снижен тестом поведения по ролям и полным прогоном БД.
