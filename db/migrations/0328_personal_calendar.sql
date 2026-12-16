-- #987. Меняем только условие матча, сохраняя независимые правки тренировок.
do $patch$
declare
  src text := pg_get_functiondef('public.parent_calendar(uuid,date,date)'::regprocedure);
  before_sql text := $a$      and (
        (player_group is not null and (
          m.team = player_group_name
          or (right(player_group_name, 2) in ('-A', '-B', '-C') and left(player_group_name, length(player_group_name) - 2) = m.team)
        ))
        or mp.player_id is not null
      )$a$;
  after_sql text := $b$      and m.club_id = player_club
      and (mp.played is true or exists (
        select 1 from public.match_invitations i
        where i.match_id = m.id and i.club_id = player_club
          and i.player_id = p_player and i.status = 'invited'
      ))$b$;
begin
  if strpos(src,after_sql)>0 then return; end if;
  if array_length(string_to_array(src,before_sql),1) is distinct from 2 then
    raise exception 'Unexpected parent_calendar definition';
  end if;
  execute replace(src,before_sql,after_sql);
end $patch$;
