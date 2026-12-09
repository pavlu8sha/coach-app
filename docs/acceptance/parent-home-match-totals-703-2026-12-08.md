# #703: статистика матчей родителя без обрезания

## Цель
Считать на главной родителя число сыгранных матчей и сумму голов для каждого ребёнка на сервере, без чтения всех строк `match_players` на клиенте и без зависимости от лимита выборки PostgREST.

## Условия приёмки
- AC1. Для каждого ребёнка из `my_children()` сервер возвращает ровно одну строку `(player_id, played, goals)`; ребёнок без матчей возвращает `played = 0`, `goals = 0`.
- AC2. `played` — количество строк `match_players` с `played = true`; `goals` — сумма `goals` по всем строкам ребёнка, включая строки с `played = false` (семантика текущего экрана).
- AC3. Дети не смешиваются: строки и суммы одного `player_id` не попадают в другого; чужие дети недоступны.
- AC4. Результат не зависит от объёма `match_players`: на 1001 строке одного ребёнка возвращаются полные значения, без молчаливого усечения.
- AC5. Клиент вызывает серверный агрегат `parent_match_totals()`; таблица `match_players` на главной больше не читается. Ошибка агрегата показывается как ошибка загрузки, а не как `0` матчей/голов.
- AC6. `parent_match_totals()` — `SECURITY INVOKER`, `STABLE`, `search_path = public`; доступ к `match_players` остаётся под RLS. `EXECUTE` только у `authenticated`, не у `public`/`anon`.
- AC7. Миграция `0262` имеет preflight, postcheck и rollback; индекс `match_players(player_id)` создаётся для агрегата и удаляется rollback-ом.
- AC8. Доступ родителя, RLS, правила начисления баллов и участие в матчах не меняются; production SQL, миграции, deploy и backfill не выполняются.

## Проверка
- `db/tests/rls_parent_match_totals_test.sql` — AC1–AC6, включая 1001 строку, несколько детей, ребёнка без матчей и чужого ребёнка.
- `web/src/screens/Home.test.tsx` — AC5, вызов RPC, большие значения и ошибка загрузки.
- `db/ops/preflight.sql` — строка `0262_parent_match_totals`.
- `db/ops/postcheck.sql` — наличие функции, прав и индекса.
- `db/ops/rollback-0262-parent-match-totals.sql` — AC7.
