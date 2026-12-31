# Изоляция клубов, этап 3б: функции матчей (#1236, #843)

Основа — `docs/CLUB_ISOLATION_BASE_ACCEPTANCE.md` (0363: `my_club()`, `is_admin_of()`, `club_of_match()`). Функции `security definer` обходят RLS, поэтому клуб матча сверяется в каждой функции раздела.

## Условия
- М1. `match_assert_club(m)`: матч существует и его клуб ≠ `my_club()` → `42501 forbidden`. Несуществующий матч не меняет прежних ответов функций (их собственные «not found»).
- М2. `match_assert_fees(m)` (взносы матча: `match_fees_list`, `match_payments_list`, `match_pay`, `match_pay_req`, `match_set_fee`, `match_fee_add`, …) сверяет клуб матча и для администратора, и для тренера (#843). `search_path = public, pg_temp`.
- М3. Функции под `event_assert_admin()` без клуба (`match_discount`, `match_fee_remove`, `match_cancel_payment`) дополнительно вызывают `match_assert_club` (у отмены оплаты — по матчу платежа).
- М4. `match_rsvp_cancel` и `match_staff_set`: только администратор клуба матча (`is_admin_of(club_of_match(m))`).
- М5. `match_fees_sync_played`: администратор или тренер, и матч своего клуба.
- М6. `match_staff_list(from, to)`: только матчи своего клуба.
- М7. Свой клуб работает как раньше; Kickstart (один клуб) поведения не замечает.
- М8. Страж: каждая `security definer`-функция `match_*`, доступная `authenticated`, с проверкой администратора или штаба содержит сверку клуба (`match_assert_club`, `match_assert_fees`, `is_admin_of`, `my_club`, `club_event_current_club` или `club_id`).

## Проверки
pgTAP `db/tests/rls_club_isolation_matches_test.sql`: два клуба, администратор и тренер каждого; администратор и тренер клуба Б получают `42501` на каждой функции М2–М5 для матча клуба А, данные клуба А не меняются; `match_staff_list` у Б не содержит матчей А; свой клуб работает; страж М8. Полный `scripts/run-db-tests.sh`, preflight на базе без миграции, откат.

## Правки существующих тестов
`rls_match_rsvp_fee_test.sql`: пользователи фикстуры получили свои клубы (админ, тренер А, родители — клуб А; тренер Б и «чужой родитель» — клуб Б). Раньше админ без клуба при двух клубах ставил скидку в матче клуба А; теперь это администратор клуба А.
