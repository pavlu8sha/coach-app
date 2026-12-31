-- 0413 (#265): пробный запуск домашних видеозаданий для выбранных групп. Условия: docs/HOMEWORK_ACCEPTANCE.md, П1–П7.
-- Список групп хранится в club_settings (homework.groups, id через запятую). Значение all или записи нет: раздел видит весь клуб.
-- Требует 0398. Применять после 0398 и до 0430. Повторное применение проходит. Если 0398 применили ещё раз, эту миграцию тоже повторить.
-- Откат: db/ops/rollback-0413-homework-pilot-groups.sql.
begin;

do $$ begin
  if to_regprocedure('public.homework_enabled(uuid)') is null then raise exception '0413: сначала примените 0398'; end if;
end $$;

-- Выбранные группы клуба; null: ограничения нет
create or replace function public.homework_pilot_groups(c uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select string_to_array(nullif(s.value, 'all'), ',') from public.club_settings s where s.club_id = c and s.key = 'homework.groups' and s.scope = ''
$$;

-- Раздел показан семье этого игрока: включён в клубе, и группа игрока выбрана (или выбран весь клуб)
create or replace function public.homework_on_for(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select public.homework_enabled(pl.club_id)
                      and (x.chosen is null or coalesce(pl.group_id::text = any (x.chosen), false))
                     from public.players pl cross join lateral (select public.homework_pilot_groups(pl.club_id) as chosen) x
                    where pl.id = p), false)
$$;

-- Что сейчас сохранено: «on» или «off», «all» или список групп и номер версии. Экран возвращает это при включении.
-- Версия: ID последней записи журнала (0321) о настройках клуба. Он только растёт и не зависит от часов, поэтому прежнее состояние отличается
-- от такого же после чужих изменений. Настройки раздела журнал пишет без имени (__restricted__), как и другие служебные: изменение любой из них
-- тоже требует нового подтверждения. Лишний отказ безопасен, пропущенное изменение нет.
create or replace function public.homework_audience(c uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when public.homework_enabled(c) then 'on' else 'off' end || '|' || coalesce(array_to_string(public.homework_pilot_groups(c), ','), 'all') || '|'
    || (select coalesce(max(a.id), 0) from public.audit_log a where a.entity = 'club_settings' and a.entity_id = c
          and coalesce(a.after, a.before) ->> 'key' in ('homework.enabled', 'homework.groups', '__restricted__'))
$$;

-- Пока операция ждала блокировку, администратора могли лишить прав или перевести в другой клуб: проверяем заново.
-- Строка пользователя держится до конца операции, поэтому право не исчезнет между проверкой и записью.
create or replace function public.homework_admin_still(c uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.users u where u.id = public.current_user_id() for share;
  if not public.is_admin() or public.club_event_current_club() is distinct from c then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;

-- Включить раздел ровно для подтверждённых семей: список групп своего клуба или null (весь клуб). Выключатель и список меняются вместе.
-- p_seen: состояние, которое видел администратор. Его успели изменить, даже если потом вернули: отказ, ничего не записано.
-- Выключает раздел homework_set_enabled(false); обе функции ждут друг друга на одной блокировке.
create or replace function public.homework_show(p_groups uuid[], p_seen text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club(); v text := 'all';
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if cardinality(p_groups) = 0 then raise exception 'choose groups' using errcode = '22023'; end if;
  if exists (select 1 from unnest(p_groups) g where not exists (select 1 from public.groups gr where gr.id = g and gr.club_id = c)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('homework_audience:' || c::text));
  perform public.homework_admin_still(c);
  if p_seen is distinct from public.homework_audience(c) then raise exception 'audience changed' using errcode = '22023'; end if;
  if p_groups is not null then select string_agg(g::text, ',' order by g) into v from (select distinct g from unnest(p_groups) g) x; end if;
  insert into public.club_settings as s (club_id, key, scope, value, updated_at)
  values (c, 'homework.groups', '', v, public.tbilisi_day(now())), (c, 'homework.enabled', '', 'on', public.tbilisi_day(now()))
  on conflict (club_id, key, scope) do update set value = excluded.value, updated_at = excluded.updated_at where s.value is distinct from excluded.value;
end $$;

-- В функциях 0398 вместо «раздел включён в клубе» проверяется «показан семье этого игрока».
-- Место найдено не столько раз, сколько ожидалось: функция изменилась, отказ без частичного применения.
do $$
declare r record; def text; n int;
begin
  for r in select * from (values
    ('public.homework_set_enabled(boolean)', 'меняет показ (0413)', E'меняет показ (0413)\n  perform public.homework_admin_still(c);', 1),
    ('public.homework_player(uuid)', 'public.homework_enabled(pl.club_id)', 'public.homework_on_for(p)', 2),
    ('public.homework_submit_begin(uuid,uuid,bigint,text)', 'public.homework_enabled(pl.club_id)', 'public.homework_on_for(p_player)', 1),
    ('public.homework_submit_finish(uuid,boolean,bigint)', 'public.homework_enabled(s.club_id)', 'public.homework_on_for(pid)', 1),
    ('public.homework_review(uuid,boolean,integer,text)', 'public.homework_enabled(s.club_id)', 'public.homework_on_for(s.player_id)', 1),
    ('public.homework_assign(uuid,uuid[],uuid,date)', 'where pl.club_id = c and pl.status = ''active'' and (', 'where pl.club_id = c and public.homework_on_for(pl.id) and pl.status = ''active'' and (', 1),
    ('public.homework_state()', '''enabled'', public.homework_enabled(c), ''staff'', staff,',
      '''enabled'', public.homework_enabled(c), ''groups'', case when staff then public.homework_pilot_groups(c) end,
    ''audience'', case when c is not null and public.is_admin() then public.homework_audience(c) end,
    -- дети, у которых есть вход: раздел показан или есть что отозвать (Д6)
    ''players'', (select coalesce(jsonb_agg(k.player_id order by k.player_id), ''[]''::jsonb)
                    from (select g.player_id from public.player_guardians g where g.user_id = u union select l.player_id from public.child_links l where l.user_id = u) k
                   where public.homework_is_family(k.player_id) and (public.homework_on_for(k.player_id)
                      or exists (select 1 from public.homework_video_consents v where v.player_id = k.player_id and v.granted
                                    and public.is_guardian_of(k.player_id) and (v.parent_id = u or public.homework_consent_ok(k.player_id)))
                      or exists (select 1 from public.homework_submissions s where s.player_id = k.player_id
                                    and s.status in (''pending'', ''accepted'', ''retry'') and s.file_deleted_at is null and s.purge_after > now()))),
    ''staff'', staff,', 1)
  ) v(sig, a, b, times) loop
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if position(r.b in def) > 0 then continue; end if;
    n := (length(def) - length(replace(def, r.a, ''))) / length(r.a);
    if n <> r.times then raise exception '0413: % изменена, место найдено % раз', r.sig, n; end if;
    execute replace(def, r.a, r.b);
  end loop;
end $$;

revoke all on function public.homework_pilot_groups(uuid), public.homework_on_for(uuid), public.homework_audience(uuid), public.homework_admin_still(uuid), public.homework_show(uuid[], text) from public, anon, authenticated, service_role;
grant execute on function public.homework_show(uuid[], text) to authenticated;

commit;
