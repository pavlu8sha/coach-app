-- 0488 (#1647): владелец платформы больше не читает и не меняет цвет чужих клубов. Цвет клуба остается за его администратором (0385, 0321).
-- Закрыт только вызов двух функций 0485. Выбранные цвета, журнал и права клубов не меняются. Повтор безопасен.
begin;
set local lock_timeout = '5s';
do $m$
declare s text;
begin
  foreach s in array array['public.app_club_colors(uuid)', 'public.app_club_color_set(uuid,text,bigint)'] loop
    if to_regprocedure(s) is null then raise exception '0488: function % is not installed', s using errcode = '55000'; end if;
    execute format('revoke all on function %s from public, anon, authenticated, service_role', s);
  end loop;
end $m$;
commit;
