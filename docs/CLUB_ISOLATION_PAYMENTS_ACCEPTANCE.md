# Изоляция клубов, этап 3ж: оплаты, абонементы, касса, гостевые посещения (#1236)

Основа — `docs/CLUB_ISOLATION_BASE_ACCEPTANCE.md` (0363) и `assert_my_club(c)` (0376). Функции ниже проверяли только роль (`is_admin()`, `is_any_coach()`, `has_location_admin()`), но не клуб; часть списков и отчётов собирала данные всех клубов, реквизиты оплаты сохранялись в «первый клуб базы». Миграция 0379.

## Условия
- О1. Абонементы и долги: `debtors`, `create_subscription_month`, `subscription_month_missing` работают только с игроками клуба администратора; без клуба `42501`.
- О2. `payment_set_method` сверяет клуб игрока платежа (в 0410, чужой платёж «payment not found»); `payment_intake_receipt` находит повтор запроса только у игрока своего клуба.
- О3. `payment_info_save` сохраняет реквизиты в клуб администратора (`my_club()`), не в первый клуб базы; без клуба `42501`.
- О4. Касса: `cash_report`, `cash_day_service`, `cash_find_players` показывают только платежи и игроков своего клуба (по клубу игрока), в том числе администратору.
- О5. Гостевые и платные посещения: `session_guest_add`, `session_guest_discount`, `session_guest_remove`, `session_guest_set_paid`, `own_visit_set_paid` сверяют клуб тренировки; `open_session`, `open_session_special` — клуб группы.
- О6. Отмены записей: `booking_cancellation_assert` (а через неё `booking_cancel_keep`, `booking_cancel_refund`, `booking_cancel_transfer`) сверяет клуб отмены.
- О7. `fee_discounts` сверяет клуб матча или турнира.
- О8. Администратор и тренер другого клуба получают `42501` (списки — пустые строки чужого клуба); свой клуб работает как раньше; Kickstart (один клуб) поведения не замечает.

## Вне этапа
- Передача наличных, возвраты наличными и расчёты с владельцем (`cash_handover_*`, `cash_refund_*`, `cash_settlement_*`) и финансы владельца (`owner_*`) уже берут клуб из `users.club_id` или прав владельца на клуб (`owner_private.grants`).
- Отметки (`mark_attendance`), игроки и группы — следующий этап.

## Проверки
pgTAP `db/tests/rls_club_isolation_payments_test.sql`: два клуба, администратор и тренер каждого; администратор и тренер клуба Б получают `42501` на платежах, тренировках, отменах и взносах клуба А, данные А не меняются; списки и отчёты Б без данных А; абонементы Б создаются только игрокам Б; реквизиты Б в клубе Б; свой клуб работает. Скрипты `concurrency_payment_add`, `concurrency_fee_pay*`, `concurrency_booking`, `concurrency_service_waive`, `concurrency_own_visit_backfill`, `concurrency_cash_*` на чистой базе с несколькими клубами. Preflight на базе без миграции, откат.
