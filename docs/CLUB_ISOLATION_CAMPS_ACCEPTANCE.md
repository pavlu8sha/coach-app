# Изоляция клубов, этап 3в: функции сборов (#1236)

Основа — `docs/CLUB_ISOLATION_BASE_ACCEPTANCE.md` (0363: `my_club()`, `club_of_camp()`). Функции `security definer` обходят RLS, поэтому клуб сбора сверяется в каждой функции раздела. Миграция 0368.

## Условия
- С1. `camp_assert_club(cid)`: сбор существует и его клуб ≠ `my_club()` → `42501 forbidden`. Несуществующий сбор не меняет прежних ответов функций (их собственные «camp not found»).
- С2. Функции по сбору (`camp_register`, `camp_register_guest`, `camp_set_public`, `camp_terms_save`, `camp_seats`, `camp_tariff_save`, `camp_tariff_reprice_preview`, `camp_document_begin`, `camp_document_admin_list`, `camp_documents_list`, `camp_broadcast_preview`, `camp_broadcast_send`, `camp_broadcast_list`, `camp_broadcast_recipients`) первым делом сверяют клуб сбора.
- С3. Функции по участнику, платежу, заявке или документу (`camp_update_participant`, `camp_update_guest`, `camp_pay` (обе версии), `camp_refund`, `camp_cancel_payment`, `camp_application_decide`, `camp_replace_participant` (оба участника), `camp_document_path`, `camp_document_remove`) сверяют клуб сбора этой строки.
- С4. `camp_save`: правка сбора — только своего клуба; новый сбор создаётся в клубе администратора (`my_club()`), а не в «первом клубе базы». Без клуба → `42501`.
- С5. Свой клуб работает как раньше; Kickstart (один клуб) поведения не замечает. Родительские функции (`camp_parent_register`, `camp_parent_update`, `camp_parent_cancel`, `camp_apply`) не меняются: они уже сверяют ребёнка и клуб сбора.
- С6. Страж: каждая `security definer`-функция `camp_*`, доступная `authenticated`, с проверкой администратора (`camp_assert_admin`, `is_admin`, `is_location_admin`) содержит сверку клуба (`camp_assert_club`, `is_admin_of`, `my_club`).

## Проверки
pgTAP `db/tests/rls_club_isolation_camps_test.sql`: два клуба, администратор каждого; администратор клуба Б получает `42501` на каждой функции С2–С4 для сбора клуба А, данные клуба А не меняются; новый сбор администратора Б создаётся в клубе Б; свой клуб работает; страж С6. Полный `scripts/run-db-tests.sh`, preflight на базе без миграции, откат.

## Вне этапа
- `camp_location`, `camp_has_my_child`, `camp_owns_participant` — служебные проверки без данных клуба (место сбора текстом разбирается в этапе «площадки»).
- Администратор площадки (`is_location_admin`) в `camp_pay` и `camp_cancel_payment` после С3 тоже ограничен своим клубом.
