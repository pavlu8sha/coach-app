-- Откат 0413. ВНИМАНИЕ: выбор групп пропадает, поэтому раздел сначала выключается: иначе его увидел бы весь клуб.
-- Тела функций 0398 возвращаются прежними. Если применена 0430, сначала откатить её.
begin;
do $$ begin
  if to_regprocedure('public.remote_state()') is not null then raise exception 'сначала откатите 0430'; end if;
end $$;
update public.club_settings s set value = 'off' where s.key = 'homework.enabled' and s.value = 'on'
  and exists (select 1 from public.club_settings g where g.club_id = s.club_id and g.key = 'homework.groups' and g.value <> 'all');
delete from public.club_settings where key = 'homework.groups';
do $$
declare r record;
begin
  for r in select * from (values
    ('public.homework_set_enabled(boolean)', E'\n  perform public.homework_admin_still(c);', ''),
    ('public.homework_player(uuid)', 'public.homework_on_for(p)', 'public.homework_enabled(pl.club_id)'),
    ('public.homework_submit_begin(uuid,uuid,bigint,text)', 'public.homework_on_for(p_player)', 'public.homework_enabled(pl.club_id)'),
    ('public.homework_submit_finish(uuid,boolean,bigint)', 'public.homework_on_for(pid)', 'public.homework_enabled(s.club_id)'),
    ('public.homework_review(uuid,boolean,integer,text)', 'public.homework_on_for(s.player_id)', 'public.homework_enabled(s.club_id)'),
    ('public.homework_assign(uuid,uuid[],uuid,date)', 'public.homework_on_for(pl.id) and ', '')
  ) v(sig, a, b) loop
    execute replace(pg_get_functiondef(to_regprocedure(r.sig)), r.a, r.b);
  end loop;
  -- из homework_state убираются три добавленных поля
  execute regexp_replace(pg_get_functiondef('public.homework_state()'::regprocedure), '''groups'', case when staff.*?''staff'', staff,', '''staff'', staff,');
end $$;
drop function public.homework_show(uuid[], text), public.homework_audience(uuid), public.homework_admin_still(uuid), public.homework_on_for(uuid), public.homework_pilot_groups(uuid);
commit;
