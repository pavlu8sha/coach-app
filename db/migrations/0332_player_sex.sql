-- 0332 (#864): пол игрока для подписей участия в матче: у девочек «Играла / Не играла».
-- Пусто — пол не указан, подписи как раньше («Играл / Не играл»). Пишет администратор (политика players_admin_write),
-- читают те же, кто видит игрока (players_read: родитель — только своих детей). Откат: alter table players drop column sex.
begin;

alter table players add column if not exists sex text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'players_sex_check' and conrelid = 'public.players'::regclass) then
    alter table players add constraint players_sex_check check (sex is null or sex in ('m', 'f'));
  end if;
end $$;

comment on column players.sex is 'Пол для подписей: m — мальчик, f — девочка, пусто — не указан (как мальчик)';

commit;
