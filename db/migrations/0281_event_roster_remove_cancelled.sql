-- 0281: убрать из заявки события игрока, у которого оплата полностью отменена (итог оплат = 0).
-- Условия: docs/EVENT_ROSTER_REMOVE_CANCELLED_ACCEPTANCE.md. Тесты: db/tests/rls_event_roster_remove_cancelled_test.sql.
--  * Раньше event_roster_remove отказывал при любой строке оплаты, даже отменённой (отмена = строка с минусом), а удаление
--    взноса каскадом снесло бы историю платежей (0179 это запрещает).
--  * Теперь связь tournament_payments -> tournament_fees не каскадная: строки оплат переживают удаление взноса.
--    Целостность держат: триггер на tournament_fees (удалить взнос с ненулевым итогом оплат нельзя) и ссылки на players и tournaments (restrict).
--  * event_roster_remove: отказ (fee already paid), если стоит флаг paid или итог оплат не 0.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.tournament_payments'::regclass
              and confrelid = 'public.tournament_fees'::regclass and contype = 'f' loop
    execute format('alter table public.tournament_payments drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.tournament_payments drop constraint if exists tournament_payments_player_fk;
alter table public.tournament_payments add constraint tournament_payments_player_fk
  foreign key (player_id) references public.players(id) on delete restrict;
alter table public.tournament_payments drop constraint if exists tournament_payments_tournament_fk;
alter table public.tournament_payments add constraint tournament_payments_tournament_fk
  foreign key (tournament_id) references public.tournaments(id) on delete restrict;

create or replace function public.tournament_fee_delete_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce((select sum(p.amount) from public.tournament_payments p
                where p.tournament_id = old.tournament_id and p.player_id = old.player_id), 0) <> 0 then
    raise exception 'fee already paid' using errcode = 'P0001';
  end if;
  return old;
end $$;
revoke execute on function public.tournament_fee_delete_guard() from public, anon, authenticated;

drop trigger if exists tournament_fees_payments_guard on public.tournament_fees;
create trigger tournament_fees_payments_guard before delete on public.tournament_fees
  for each row execute function public.tournament_fee_delete_guard();

create or replace function public.event_roster_remove(t uuid, pid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform event_assert_staff();
  -- 0281: оплата отменяется строкой с минусом, поэтому смотрим на итог, а не на наличие строк; флаг paid (импорт) тоже запрещает.
  if exists (select 1 from tournament_fees where tournament_id = t and player_id = pid and paid)
     or coalesce((select sum(x.amount) from tournament_payments x where x.tournament_id = t and x.player_id = pid), 0) <> 0 then
    raise exception 'fee already paid';
  end if;
  delete from tournament_fees where tournament_id = t and player_id = pid;
end $$;
