-- Только чтение. Production-приёмка самостоятельной записи на сборы (Issue #602), часть 2: данные и адресаты рассылок.
-- Запускать ТОЛЬКО когда часть 1 (readonly-camp-acceptance-602-structure.sql) целиком OK и в preflight.sql миграции
-- 0160-0191 и 0231 имеют статус APPLIED: здесь вызываются функции сборов (camp_broadcast_audience и др.), на базе без
-- них будет ошибка 42883, а не NOT_APPLIED. Ничего не отправляет и не пишет: вызываются только STABLE-функции подбора
-- адресатов, они не ставят сообщений в очередь (очередь ставит camp_broadcast_send, она здесь НЕ вызывается).
-- Персональных данных в результате нет: только названия сборов и агрегаты; имена получателей и детей не выводятся.
-- Читать результат: колонка status. OK подтверждает пункт, INFO это цифры для решения владельца, любое другое значение
-- (DUPLICATE_RECIPIENT, AMOUNT_MISMATCH, NEGATIVE_BALANCE, ORPHAN_DOCUMENT, STUCK_UPLOAD, NO_TERMS, NO_TARIFFS, NOT_EXPECTED)
-- требует разбора до приёмки. Строка cron.job в SQL не проверяется: см. docs/CAMP_ACCEPTANCE_602_REPORT.md.
with cs as (
  select c.*, (select count(*) from camp_participants p where p.camp_id = c.id and p.status = 'registered') as registered
    from camps c
)
-- 1. Сборы: даты, срок брони и оплаты, места, ссылка, тарифы, условия отмены, документы
select '01_camp' as check_name, cs.name as object_name,
       case when not exists (select 1 from camp_tariffs t where t.camp_id = cs.id and t.active) then 'NO_TARIFFS'
            when cs.active and cs.ends_on >= current_date and not exists (select 1 from camp_cancel_terms k where k.camp_id = cs.id) then 'NO_TERMS'
            else 'INFO' end as status,
       format('active=%s %s..%s бронь до %s (%s) оплата до %s slug=%s мест %s из %s; тарифов активных %s; версий условий %s; документов готово %s',
              cs.active, cs.starts_on, cs.ends_on, coalesce(cs.booking_deadline::text, '-'), coalesce(cs.booking_fee::text, '-'),
              coalesce(cs.full_payment_deadline::text, '-'), coalesce(cs.slug, '(нет)'), cs.registered, coalesce(cs.capacity::text, 'без лимита'),
              (select count(*) from camp_tariffs t where t.camp_id = cs.id and t.active),
              (select count(*) from camp_cancel_terms k where k.camp_id = cs.id),
              (select count(*) from camp_documents d where d.camp_id = cs.id and d.status = 'ready' and d.removed_at is null)) as detail
  from cs
union all
-- 2. Суммы записанных против цены тарифа (урок 2026-11-12). Переплата допускается (решение 13.11), поэтому смотрим на «сумма ≠ цене»
select '02_amount_vs_tariff', cs.name,
       case when count(*) filter (where p.tariff_id is not null and p.amount is distinct from t.price) > 0 then 'AMOUNT_MISMATCH' else 'OK' end,
       format('записанных %s, сумма ≠ цене тарифа: %s (ручные суммы нужно подтвердить владельцем), без тарифа: %s',
              count(*), count(*) filter (where p.tariff_id is not null and p.amount is distinct from t.price), count(*) filter (where p.tariff_id is null))
  from cs join camp_participants p on p.camp_id = cs.id and p.status = 'registered' left join camp_tariffs t on t.id = p.tariff_id
 group by cs.id, cs.name
union all
-- 3. Платежи: баланс записи не отрицательный; переплата показана справочно
select '03_balance', cs.name,
       case when count(*) filter (where paid < 0) > 0 then 'NEGATIVE_BALANCE' else 'OK' end,
       format('записей с платежами %s; отрицательный баланс %s; переплата (внесено больше суммы) %s; возвратов %s',
              count(*), count(*) filter (where paid < 0), count(*) filter (where paid > amount), sum(refunds))
  from (select p.camp_id, p.amount,
               coalesce((select sum(m.amount) from camp_payments m where m.participant_id = p.id), 0) as paid,
               (select count(*) from camp_payments m where m.participant_id = p.id and m.kind = 'refund') as refunds
          from camp_participants p) x
  join cs on cs.id = x.camp_id
 group by cs.id, cs.name
union all
-- 4. Адресаты рассылок по тому же подбору, что и отправка (camp_broadcast_audience): сколько получат, кто заблокирован и почему
select '04_audience_' || k.kind, cs.name,
       case when count(a.user_id) - count(distinct a.user_id) > 0 then 'DUPLICATE_RECIPIENT' else 'INFO' end,
       format('получат %s; заблокировано всего %s (уведомления выключены %s, суточный лимит %s); повторов user_id %s',
              count(*) filter (where a.status = 'ok'), count(*) filter (where a.status <> 'ok'),
              count(*) filter (where a.status = 'notifications_off'), count(*) filter (where a.status = 'daily_limit'),
              count(a.user_id) - count(distinct a.user_id))
  from cs
  cross join (values ('info'), ('participants'), ('reminder')) as k(kind)
  cross join lateral camp_broadcast_audience(cs.id, k.kind, 'x') a
 where cs.active and cs.ends_on >= current_date
 group by cs.id, cs.name, k.kind
union all
-- 5. До кого рассылка не дойдёт: записанные участники без доступного родителя/владельца (в предпросмотре это поле unreachable)
select '05_unreachable', cs.name, 'INFO',
       format('записанных, до семьи которых «Записанным на сбор» не дойдёт: %s; должников, до которых не дойдёт «Напоминание»: %s',
              camp_broadcast_unreachable_participants(cs.id), camp_broadcast_unreachable(cs.id))
  from cs where cs.active and cs.ends_on >= current_date
union all
-- 6. Адресаты старого read-only скрипта (db/ops/readonly-camp-broadcast-recipients.sql) против фактического подбора: расхождение = скрипт устарел
select '06_legacy_script_vs_actual', cl.name, 'INFO',
       format('старый скрипт: %s; фактический подбор info по последнему активному сбору (0 без сбора): %s',
              (select count(distinct g.user_id) from players p join player_guardians g on g.player_id = p.id and g.consent_revoked_at is null
                 join users u on u.id = g.user_id and u.notifications_enabled where p.club_id = cl.id and p.status = 'active'),
              (select count(*) from camps c2 cross join lateral camp_broadcast_audience(c2.id, 'info', 'x') a
                where c2.club_id = cl.id and a.status = 'ok' and c2.id = (select c3.id from camps c3 where c3.club_id = cl.id and c3.active order by c3.starts_on desc limit 1)))
  from clubs cl
union all
-- 7. Документы: каждая готовая версия имеет файл в закрытом хранилище; зависших загрузок нет
select '07_documents', cs.name,
       case when count(*) filter (where d.status = 'ready' and d.removed_at is null
                                   and not exists (select 1 from storage.objects o where o.bucket_id = 'camp-docs' and o.name = d.storage_path)) > 0 then 'ORPHAN_DOCUMENT'
            when count(*) filter (where d.status = 'pending' and d.created_at < now() - interval '1 hour') > 0 then 'STUCK_UPLOAD'
            else 'OK' end,
       format('версий готово %s, снято %s, в загрузке %s, сорвано %s',
              count(*) filter (where d.status = 'ready' and d.removed_at is null), count(*) filter (where d.removed_at is not null),
              count(*) filter (where d.status = 'pending'), count(*) filter (where d.status = 'failed'))
  from cs join camp_documents d on d.camp_id = cs.id
 group by cs.id, cs.name
union all
-- 8. Заявки гостей и замены: справочные цифры
select '08_applications_replacements', cs.name, 'INFO',
       format('заявок новых %s, подтверждено %s, отклонено %s; замен участника %s; гостевых записей %s',
              (select count(*) from camp_applications a where a.camp_id = cs.id and a.status = 'new'),
              (select count(*) from camp_applications a where a.camp_id = cs.id and a.status = 'approved'),
              (select count(*) from camp_applications a where a.camp_id = cs.id and a.status not in ('new', 'approved')),
              (select count(*) from camp_participant_replacements r where r.camp_id = cs.id),
              (select count(*) from camp_participants p where p.camp_id = cs.id and p.player_id is null))
  from cs
union all
-- 9. Очередь уведомлений по сборам и журнал рассылок: до включения camps.notify ожидается пустота
select '09_no_real_sends', 'notifications / camp_broadcasts',
       case when (select count(*) from notifications n where n.kind like 'camp%') > 0 or (select count(*) from camp_broadcasts) > 0 then 'NOT_EXPECTED' else 'OK' end,
       format('сообщений по сборам в очереди и истории: %s; рассылок в журнале: %s',
              (select count(*) from notifications n where n.kind like 'camp%'), (select count(*) from camp_broadcasts))
order by 1, 2;
