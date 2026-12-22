-- Оценка тренера буквами D…A+ в уведомлении родителю о баллах за матч (этап 1б, docs/MATCH_GRADES_PROGRESS_ACCEPTANCE.md, Г6).
--  * В базе оценка остаётся числом 1-5 (D=1, C=2, B=3, A=4, A+=5); формула баллов, журнал и история не меняются.
--  * Меняется только тело notify_points_ledger (последнее определение 0223): вместо «оценка 4» пишет «оценка A».
--    Число вне 1-5 или пустое: «нет оценки» (Г2), числа в тексте нет.
-- Откат: db/ops/rollback-0332-notify-points-rating-letter.sql.

create or replace function notify_points_ledger() returns trigger
language plpgsql security definer set search_path = public as $$
declare child text; txt text; r int;
begin
  if new.status <> 'active' or new.supersedes_id is not null or new.points <= 0 then return null; end if;
  if new.source_type not in ('manual', 'match') then return null; end if;
  if new.event_date < tbilisi_day(now()) - 7 then return null; end if;
  if exists (select 1 from points_ledger o
              where o.player_id = new.player_id and o.source_type = new.source_type and o.source_id = new.source_id and o.id <> new.id) then
    return null;
  end if;
  select full_name into child from players where id = new.player_id;
  if new.source_type = 'manual' then
    txt := coalesce(nullif(new.components ->> 'note', ''), 'баллы от тренера');
  else
    -- основание только оценка тренера (буква D…A+) и лучший игрок; победа и голы в тексте не участвуют
    r := case when new.components ->> 'rating' ~ '^[1-5]$' then (new.components ->> 'rating')::int else null end;
    txt := 'матч ' || to_char(new.event_date, 'DD.MM')
        || case when new.components ->> 'model' = 'rating'
                then ', ' || coalesce('оценка ' || (array['D', 'C', 'B', 'A', 'A+'])[r], 'нет оценки')
                     || case when coalesce((new.components ->> 'best')::boolean, false) then ', лучший игрок матча' else '' end
                else '' end;
  end if;
  perform enqueue_to_guardians(new.player_id, 'bonus', coalesce(child, 'Ребёнок') || ': +' || new.points || ' — ' || txt);
  return null;
end $$;
revoke execute on function notify_points_ledger() from public, anon, authenticated;
