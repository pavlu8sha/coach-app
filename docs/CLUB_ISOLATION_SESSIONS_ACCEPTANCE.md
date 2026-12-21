# Изоляция клубов, этап 3е: индивидуальные и дополнительные тренировки (#1236)

Основа — `docs/CLUB_ISOLATION_BASE_ACCEPTANCE.md` (0363) и `assert_my_club(c)` (0369). Функции `ind_*` и `extra_*` проверяли только роль (`ind_assert_admin`, `is_admin()`, `is_any_coach()`), но не клуб занятия; новые занятия создавались в «первом клубе базы». Миграция 0371.

## Условия
- Д1. Функции по индивидуальному занятию (`ind_add_player`, `ind_remove_player`, `ind_delete_session`, `ind_set_attended`, `ind_set_paid`, `ind_edit_session`) сверяют клуб занятия; добавление игрока — и клуб игрока.
- Д2. Функции по дополнительному занятию (`extra_edit_session`, `extra_delete_session`, `extra_add_player`, `extra_remove_player`, `extra_set_attended`, `extra_set_time`, `extra_set_capacity`, `extra_target_group`, `extra_target_player`, `extra_ineligible`) сверяют клуб занятия; добавление игрока или группы — и их клуб.
- Д3. Постоянная запись: `ind_set_regular` — клуб игрока; `ind_slot_member_set` — клуб шаблона и игрока.
- Д4. `ind_create_session`, `extra_create_session`: занятие создаётся в клубе администратора (`my_club()`); без клуба `42501`.
- Д5. Списки `ind_roster_list`, `extra_roster_list`, `ind_regulars_overflow` — только свой клуб.
- Д6. Администратор и тренер другого клуба получают `42501`; свой клуб работает как раньше; Kickstart (один клуб) поведения не замечает.
- Д7. Страж: каждая `security definer`-функция `ind_*`/`extra_*`, доступная `authenticated`, с проверкой роли содержит сверку клуба (кроме `ind_autocreate_now` — см. ниже).

## Вне этапа
- `ind_autocreate_now()` вызывает `ind_autocreate(null)`, которая создаёт занятия по шаблонам всех клубов (как ежедневный cron). Чужих данных не показывает и не меняет вручную; переводится на «по каждому клубу» в этапе «единственный клуб и cron».

## Проверки
pgTAP `db/tests/rls_club_isolation_sessions_test.sql`: два клуба, администратор и тренер каждого; администратор и тренер клуба Б получают `42501` на занятиях и шаблоне клуба А, данные А не меняются; списки Б без занятий А; новые занятия Б в клубе Б; свой клуб работает; страж Д7. Скрипты `concurrency_booking`, `concurrency_service_waive`, `concurrency_training_attendance_batch`, `concurrency_own_visit_backfill` на чистой базе с несколькими клубами. Preflight на базе без миграции, откат.
