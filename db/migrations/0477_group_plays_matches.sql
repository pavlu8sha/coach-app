-- 0477 (#1008, этап 3): признак «играет матчи» у группы вместо проверки ее названия. Условия: docs/acceptance/group-flags-1008.md.
-- groups.plays_matches: true — играет, false — нет, null — группа не классифицирована, действует прежнее правило по названию.
-- Миграция ничего не заполняет и функций не меняет: правило по названию есть только на экранах (playsMatches).
-- Откат: db/ops/rollback-0477-group-plays-matches.sql.
alter table public.groups add column if not exists plays_matches boolean;
comment on column public.groups.plays_matches is
  '#1008: играет ли группа матчи. true/false — решено явно, null — не классифицирована (прежнее правило по названию). Не зависит от has_subscription.';
