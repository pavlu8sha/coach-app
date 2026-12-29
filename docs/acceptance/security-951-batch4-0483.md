# #951, четвертая пачка: внутренние функции на языке SQL на пустом search_path (миграция 0483)

Продолжение 0247, 0334 и 0482. Правило задачи: у функций `SECURITY DEFINER` путь поиска пустой, все объекты названы со схемой, логика не меняется.

## Состав (46 функций)
Все на языке SQL и закрыты для приложения: их вызывают только другие функции базы. Такую функцию база проверяет при создании целиком, поэтому пропустить имя без схемы нельзя: миграция откажет.
- Настройки и уведомления: `booking_notify_enabled`, `booking_tg_kind`, `camp_notify_enabled`, `sdc_notify_enabled`, `notify_direction_enabled`, `notify_pref_default`, `eq_bundle_setting`.
- Получатели сообщений: `camp_broadcast_participant_ids`, `camp_broadcast_player_ids`, `camp_broadcast_targets`, `camp_broadcast_unreachable`, `camp_broadcast_unreachable_participants`, `extra_recipients`, `sdc_recipients`, `debt_reminder_plan`.
- Цены, взносы и оплаты: `tariff_for`, `ind_price`, `eq_price`, `mp_paid`, `tp_paid`, `match_fee_recalc`, `event_fee_recalc`, `event_player_covered`, `service_payment_original`, `camp_tariff_reprice_counts`, `rsvp_fee_allowed`, `champ_guest_eligible`, `champ_guest_scope`.
- Игроки, правила и записи: `player_added_day`, `player_added_month`, `player_paused_month`, `points_group_at`, `points_rules_for`, `rule_for`, `first_wave_has_booking`, `extra_eligible`, `extra_session_cap`, `eq_number_taken`, `eq_bundle_run` (варианты с четырьмя и пятью аргументами), `camp_document_is_current`.
- Мероприятия и журналы: `club_event_snapshot`, `club_event_isolation_ok`, `club_event_log_add`, `extra_log`, `rsvp_log`.

На прежней базе 21 из них с путем `public` читала пустую временную таблицу вместо настоящей (тест П4 красный). Через приложение создать временную таблицу нельзя, поэтому это защита на будущее, а не исправление случившегося.

## Условия
- П1. Все 46 функций `SECURITY DEFINER` с пустым `search_path`; имена, аргументы и тип ответа прежние.
- П2. Права прежние: гость и вошедший не вызывают ни одну. Повторное применение ничего не меняет.
- П3. Ответы каждой функции те же, что до миграции.
- П4. Временные таблицы с именами настоящих не меняют ответов, а журналы и отметка «оплачено» пишутся в настоящие таблицы.
- П5. Миграция берет тело из базы и добавляет схему к именам, больше ничего; данные не меняются. Откат возвращает прежний путь поиска, права и ответы не меняются.

## Файлы
Миграция `db/migrations/0483_definer_sql_helpers.sql`, откат `db/ops/rollback-0483-definer-sql-helpers.sql`, строка preflight `0483_definer_sql_helpers`, тест `db/tests/rls_definer_sql_helpers_951_test.sql`, список нового стандарта в `rls_definer_hardening_test.sql`.

## Не входит
- `player_per_visit_month`, `player_per_visit_day`, `eq_digest_enabled`, `eq_notify_each_enabled`: их прежний путь закреплен в строках preflight 0229 и 0241 и в двух тестах, они пойдут вместе со своими соседями.
- `eq_bundle_run` с шестью аргументами, `camp_broadcast_audience`, `debtors` и остальные функции на plpgsql: они остаются в #951. Экраны и логика не меняются.
