# Условия приёмки: атомарный лимит ожидающих запросов на привязку (#762, миграция 0342)

Основание: Issue #762. Лимит «не больше 5 запросов родителя в статусе `pending`» проверяется в `request_link`
(0066) и `retry_link` (0017) подсчётом, после которого запрос создаётся или возвращается в `pending`.
Подсчёт и запись не сериализованы, поэтому две одновременные операции при 4 ожидающих видят «4» и обе проходят.

Что выяснилось при разборе (master 6217dde):

- Два одновременных `request_link` одного родителя уже идут по очереди, но случайно: обе вызывают
  `rate_limit_hit('link_flow:<user>')`, а это `insert ... on conflict do update` одной строки `rate_limits`;
  вторая транзакция ждёт блокировку строки до конца первой. На этом держаться нельзя: счётчик частоты
  предназначен для другого и может поменяться.
- `retry_link` счётчик частоты не вызывает, поэтому пары retry + retry и request + retry проходят обе
  (на master итог 6 ожидающих).

## Механизм

В начале `request_link` (сразу после проверки частоты) и `retry_link` (сразу после проверки входа),
до любого чтения `link_requests`, берётся транзакционная advisory-блокировка по родителю:

```
pg_advisory_xact_lock(hashtext('link_pending_limit'), hashtext(current_user_id()::text))
```

- Блокировка снимается в конце транзакции (commit или rollback), ручного снятия нет.
- Двухключевая форма `(int4, int4)` не пересекается с одноключевой `pg_advisory_xact_lock_shared(hashtext('parental_consent_model'))`
  из `decide_link`/согласий: в PostgreSQL это разные пространства ключей.
- Совпадение хэшей двух родителей даёт лишь лишнее ожидание, не ошибку.
- Функции выполняются в READ COMMITTED (PostgREST по умолчанию): каждый оператор plpgsql берёт новый снимок,
  поэтому подсчёт после получения блокировки видит запись, закоммиченную предыдущим владельцем блокировки.
- `retry_link` читает свой запрос уже под блокировкой: второй одновременный повтор того же запроса видит его
  в `pending` и получает прежнюю ошибку `request not found or not rejected`.

## Порядок блокировок и почему нет цикла

| Функция | Порядок |
|---|---|
| `request_link` | строка `rate_limits('link_flow:U')` → advisory(U) → вставка `link_requests` (уникальный ключ user+player) → `link_notify_log(U,P)`, уведомления |
| `retry_link` | advisory(U) → строка `link_requests` r → `link_notify_log(U,P)`, уведомления |
| `cancel_link` | строка `rate_limits('link_flow:U')` → удаление строки `link_requests` r (advisory не берёт) |
| `decide_link` | shared advisory `parental_consent_model` → `players` FOR UPDATE → строка `link_requests` r → `player_guardians`, согласия (advisory(U) не берёт) |
| `revoke_consent`, `erase_parent` | удаляют строки `link_requests` родителя (advisory(U) не берут) |

Цикл ожидания требует, чтобы кто-то, держа ресурс, нужный владельцу advisory(U), ждал advisory(U).
advisory(U) ждут только `request_link` и `retry_link`. Что они держат в момент ожидания:
`request_link` держит только строку `rate_limits('link_flow:U')`; `retry_link` не держит ничего из этих функций.
Владелец advisory(U) после её получения строку `rate_limits('link_flow:U')` не запрашивает
(`retry_link` счётчик не вызывает, `request_link` вызвал его раньше). Значит, ребра «advisory(U) → rate_limits(U)» нет,
и цикл невозможен. `cancel_link`, `decide_link`, `revoke_consent` число ожидающих только уменьшают и advisory(U) не берут,
поэтому с ними ожидание однонаправленное (в худшем случае retry ждёт строку r, которую держит decide/cancel, и наоборот не бывает).

## Условия

1. При 4 ожидающих два одновременных `request_link` на разных детей: проходит ровно один, второй получает
   `too many pending requests`; ожидающих 5, строки проигравшего нет.
2. При 4 ожидающих два одновременных `retry_link` разных отклонённых запросов: проходит ровно один,
   второй получает `too many pending requests`; ожидающих 5. На master без 0342 тест красный (ожидающих 6).
3. При 4 ожидающих одновременные `request_link` и `retry_link` (в обоих порядках старта): проходит ровно одна
   операция, ожидающих 5. На master без 0342 тест красный.
4. Ошибка не оставляет частичных изменений: у отклонённого запроса проигравшего `retry_link` остаются
   `status = 'rejected'`, прежние `decided_at` и `decided_by`; у проигравшего `request_link` строки нет;
   уведомление администратору уходит только по выигравшей операции.
5. При 2 ожидающих одновременные допустимые `request_link` и `retry_link` проходят обе, ожидающих 4.
6. Два одновременных `retry_link` одного и того же отклонённого запроса: проходит один, второй получает
   `request not found or not rejected`; одно уведомление администратору.
7. `cancel_link` одновременно с `retry_link`, и `decide_link` (подтверждение и отказ) одновременно с `retry_link`
   и `request_link`: все вызовы завершаются без `deadlock detected`, итог ожидающих соответствует последовательному выполнению
   и не больше 5.
8. Пачка из шести одновременных вызовов одного родителя (2 request, 2 retry, cancel, decide), несколько раундов:
   ни одного `deadlock detected`, ожидающих не больше 5 после каждого раунда.
9. Последовательное поведение не меняется: лимит 5, лимит частоты 5 операций в час, «сутки до повтора»,
   проверка действующей версии согласия, ребёнок только `active`, тексты и коды ошибок. Это проверяют
   существующие `rls_link_test.sql`, `rls_link_cancel_test.sql`, `rls_link_flood_test.sql`,
   `rls_link_server_contract_test.sql`.
10. Права не меняются: `request_link(uuid,text)` и `retry_link(uuid)` выполняет `authenticated`, не `anon` и не `public`;
    `SECURITY DEFINER` сохраняется. Раз функции пересоздаются, они переходят на `search_path = ''` с квалификацией `public.`
    (как 0247, `docs/ENGINEERING_SELFCHECK.md` 2.1); откат этот `search_path` не возвращает к `public`. RLS не меняется.
11. Страж: обе функции содержат `link_pending_limit`; строка preflight 0342 даёт `APPLIED` на полной базе и
    `NOT_APPLIED` на базе без 0342, preflight не падает.

Тест: `db/tests/concurrency_link_pending_limit_762.sh` (подключён в `scripts/run-db-tests.sh`).
Откат: `db/ops/rollback-0342-link-pending-limit.sql` (убирает блокировку, закрытый `search_path` сохраняет).
