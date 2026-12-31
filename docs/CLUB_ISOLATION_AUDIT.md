# Изоляция данных клубов: обзор масштаба (#1236, этап 3)

Дата: 2026-12-21. База: все миграции до 0362 (ветка этапа 2). Цель: одна база на все клубы (решение Павла 21.12), и человек одного клуба не видит и не меняет данные другого. Это обзор масштаба, а не условия приёмки; условия пишутся по каждому пакету отдельно.

## Главная находка

Роль администратора сейчас глобальная. `is_admin()` проверяет только `users.is_admin`, без клуба. Администратор второго клуба автоматически получает права администратора Kickstart во всех местах, где проверка — «это админ». Тренерские и родительские права изолированы естественно (через группу или ребёнка), поэтому основной объём работы — места с правами администратора.

## Цифры

| Что | Сколько |
|---|---|
| Таблиц в схеме public | 124 (с колонкой `club_id`: 37) |
| Таблиц, которые authenticated читает напрямую (RLS) | 99, пишет напрямую: 40 |
| RLS-политик с `is_admin()` | 105, из них без проверки клуба: 96 (на ~85 таблицах) |
| security definer-функций, доступных authenticated | 405 |
| из них с проверкой «админ/штаб» (`is_admin`, `*_assert_admin()` и т.п.) без упоминания клуба | 101 (61 меняет данные) |
| без проверки админа и без клуба (права через ребёнка, группу, себя) | 92: в основном изолированы связью, нужна выборочная проверка |
| Мест «единственный клуб в базе» в миграциях | 15 (`count(*) from clubs = 1`), плюс запасной путь в `club_event_current_club()` |
| Ежедневных задач cron | 4: `subscription-month-auto`, `ind-autocreate`, `eq-digest`, `match-rsvp-auto-reminders` |

Проверки-помощники `camp_assert_admin()`, `eq_assert_admin()`, `event_assert_admin()`, `event_assert_staff()`, `ind_assert_admin()`, `tl_assert_admin()` не принимают объект, поэтому клуб объекта они проверить не могут: каждую функцию с ними нужно дополнить.

## Другие находки
- Площадки хранятся текстом: `location_admins.location` и `weekly_schedule.location`. Админ площадки «Red Garden» увидит площадку с тем же названием в другом клубе.
- `camps.slug` уникален по всей базе (публичная ссылка). Для разных клубов это допустимо, но слаг виден всем.
- Функции «владельца» (`owner_*`, около 60) ссылаются на клуб; нужна выборочная проверка того, что клуб берётся от пользователя, а не «единственный».
- Мест с подстановкой «единственного клуба», которые на второй клуб сломаются: `camp_save`, `club_article_save`, `eq_catalog_save`, `event_create`, `extra_create_session`, `ind_create_session`, `lead_submit`, `payment_info_save`, `points_rules_save`, `set_points_start`, `trainer_*`, `trial_move`, `search_players_for_link`, `eq_digest_run` и другие (полный список в приложении).

## Предлагаемый план

1. **Основа (1 PR).**
   - `my_club()` (клуб пользователя, без «единственного клуба») и `is_admin_of(club)`.
   - Ограничивающие (RESTRICTIVE) RLS-политики «строка моего клуба» на всех таблицах с данными клуба: через `club_id` или через родителя (игрок, группа, занятие, матч, сбор, заказ). Одна миграция закрывает прямые чтения и записи из приложения, какие бы старые политики ни были.
   - Страж-тест: у каждой таблицы с данными клуба есть такая политика.
2. **Функции администратора, по разделам** (6–8 PR): сборы, экипировка, мероприятия, матчи и взносы (#843), индивидуальные и доп. тренировки, оплаты и абонементы, игроки и группы, прочее. В каждой функции клуб объекта сверяется с `my_club()`. Для каждого раздела пишется pgTAP «админ другого клуба получает отказ» и страж: каждая definer-функция с проверкой админа содержит проверку клуба (список исключений явный).
3. **«Единственный клуб» и cron (1–2 PR).** Создание объектов берёт клуб пользователя. Задачи cron идут по каждому клубу. `club_event_current_club()` теряет запасной путь.
4. **Площадки (1 PR):** `location_admins` и расписание привязываются к клубу.
5. **Выборочная проверка 92 функций** «через ребёнка или группу» и функций владельца, по итогам — точечные правки.

Пока всё это не сделано, реального второго клуба в базе быть не должно. Kickstart эти изменения не замечает: у всех его людей и объектов один клуб.

## Приложение: функции с проверкой админа/штаба без упоминания клуба (101)

booking_conflicts camp_application_decide camp_broadcast_list camp_cancel_payment camp_document_admin_list camp_document_begin camp_document_path camp_document_remove camp_pay camp_pay camp_refund camp_register_guest camp_replace_participant camp_seats camp_set_public camp_tariff_reprice_preview camp_tariff_save camp_terms_save camp_update_guest camp_update_participant cash_find_players cash_handover_role club_photo_clear club_photo_set eq_add_payment eq_bundle_preview eq_bundle_recalc eq_cancel_order eq_delete_line eq_delete_order eq_edit_line eq_edit_order eq_forfeit_reset eq_refund eq_restore_order eq_restore_preview eq_reverse_payment eq_set_issued eq_set_order_date eq_set_order_status erase_parent event_cancel event_cancel_payment event_delete event_discount event_fees event_list event_pay event_pay_req event_payments event_restore event_roster event_roster_remove event_set_fee event_set_status extra_delete_session extra_ineligible extra_remove_player extra_roster_list extra_set_attended fee_discounts first_wave_add first_wave_list first_wave_remove group_parents group_roster_on_date ind_autocreate_now ind_remove_player ind_roster_list ind_set_attended ind_set_paid is_admin is_location_admin match_cancel_payment match_discount match_fee_remove match_fees_list match_fees_sync_played match_pay match_pay_req match_payments_list match_rsvp_cancel match_set_fee match_staff_list match_staff_set open_session open_session_special payment_set_method player_photo_get points_consistency points_rules_list reject_data_request schedule_day_changes_list session_guest_discount session_guest_remove session_guest_set_paid subscription_month_missing tl_set_held trainer_attendance trainer_stats waitlist_session 
