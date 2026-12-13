-- Откат 0281: возвращает event_roster_remove к телу из 0076, убирает триггер и новые ссылки.
-- Каскадная связь оплат со взносом возвращается как NOT VALID (строки оплат игроков, убранных после 0281, остаются без взноса).
-- Применять в SQL Editor целиком.
create or replace function public.event_roster_remove(t uuid, pid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform event_assert_staff();
  if exists (select 1 from tournament_fees where tournament_id = t and player_id = pid and paid)
     or exists (select 1 from tournament_payments where tournament_id = t and player_id = pid) then
    raise exception 'fee already paid';
  end if;
  delete from tournament_fees where tournament_id = t and player_id = pid;
end $$;
drop trigger if exists tournament_fees_payments_guard on public.tournament_fees;
drop function if exists public.tournament_fee_delete_guard();
alter table public.tournament_payments drop constraint if exists tournament_payments_player_fk;
alter table public.tournament_payments drop constraint if exists tournament_payments_tournament_fk;
alter table public.tournament_payments drop constraint if exists tournament_payments_tournament_id_player_id_fkey;
alter table public.tournament_payments add constraint tournament_payments_tournament_id_player_id_fkey
  foreign key (tournament_id, player_id) references public.tournament_fees(tournament_id, player_id) on delete cascade not valid;
