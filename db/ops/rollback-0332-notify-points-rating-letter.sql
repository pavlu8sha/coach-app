-- Откат 0332: возвращает notify_points_ledger к телу 0223 (оценка числом). Данные не меняются, безопасно запускать повторно.
create or replace function notify_points_ledger() returns trigger
language plpgsql security definer set search_path = public as $$
declare child text; txt text;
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
    -- 0223: основание только оценка тренера и лучший игрок; победа и голы в тексте не участвуют
    txt := 'матч ' || to_char(new.event_date, 'DD.MM')
        || case when new.components ->> 'model' = 'rating'
                then ', оценка ' || (new.components ->> 'rating') || case when coalesce((new.components ->> 'best')::boolean, false) then ', лучший игрок матча' else '' end
                else '' end;
  end if;
  perform enqueue_to_guardians(new.player_id, 'bonus', coalesce(child, 'Ребёнок') || ': +' || new.points || ' — ' || txt);
  return null;
end $$;
revoke execute on function notify_points_ledger() from public, anon, authenticated;
