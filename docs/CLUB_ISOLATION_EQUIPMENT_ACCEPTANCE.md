# Изоляция клубов, этап 3г: функции экипировки (#1236)

Основа — `docs/CLUB_ISOLATION_BASE_ACCEPTANCE.md` (0363: `my_club()`, `club_of_order()`, `club_of_player()`). Функции `security definer` обходят RLS, поэтому клуб заказа или игрока сверяется в каждой функции раздела. Миграция 0376.

## Условия
- Э1. `assert_my_club(c)`: клуб строки известен и ≠ `my_club()` → `42501 forbidden`. Неизвестный клуб (строки нет) не меняет прежних ответов функций. Помощник общий для следующих пакетов.
- Э2. Функции по заказу (`eq_edit_order`, `eq_set_issued`, `eq_delete_order`, `eq_set_order_status`, `eq_set_order_date`, `eq_cancel_order`, `eq_add_payment`, `eq_refund`, `eq_forfeit_reset`, `eq_restore_preview`, `eq_restore_order`, `eq_add_line`) первым делом сверяют клуб заказа.
- Э3. По строке заказа (`eq_edit_line`, `eq_delete_line`) — клуб заказа строки; по платежу (`eq_reverse_payment`) — клуб заказа платежа.
- Э4. По игроку (`eq_create_order`, `eq_bundle_preview`, `eq_bundle_recalc`) — клуб игрока.
- Э5. `eq_catalog_save`: цена пишется в каталог клуба администратора (`my_club()`), а не первого клуба базы; без клуба `42501`.
- Э6. Свой клуб работает как раньше; Kickstart (один клуб) поведения не замечает. Размеры, пошив (`eq_sizes_save`, `eq_sewing_*`) уже работают по `club_event_current_club()` и не меняются; родительские функции заказа не меняются.
- Э7. Страж: каждая `security definer`-функция `eq_*`, доступная `authenticated`, с проверкой администратора содержит сверку клуба (`assert_my_club`, `my_club`, `club_event_current_club`, `is_admin_of`).

## Проверки
pgTAP `db/tests/rls_club_isolation_equipment_test.sql`: два клуба; администратор клуба Б получает `42501` на каждой функции Э2–Э4 для заказа/игрока клуба А, данные А не меняются; цена администратора Б пишется в каталог Б; свой клуб работает; страж Э7. Скрипты `db/tests/concurrency_eq_*.sh` на чистой базе с несколькими клубами. Preflight на базе без миграции, откат.
