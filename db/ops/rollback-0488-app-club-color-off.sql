-- Откат 0488 (#1647): владелец платформы снова может вызвать функции цвета 0485. Данные не меняются. Повтор безопасен.
begin;
set local lock_timeout = '5s';
do $m$
declare s text;
begin
  foreach s in array array['public.app_club_colors(uuid)', 'public.app_club_color_set(uuid,text,bigint)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', s); end if;
  end loop;
end $m$;
commit;
