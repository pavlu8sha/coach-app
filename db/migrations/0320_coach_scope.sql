-- #911. После сверки назначений активируется владельцем для всей установки.
begin;
create table public.coach_scope_release (enabled boolean primary key default true check(enabled));
create table public.coach_emergency_choices (
  player_id uuid primary key, user_id uuid not null,
  foreign key(player_id,user_id) references public.player_guardians(player_id,user_id) on delete cascade
);
alter table public.coach_scope_release enable row level security;
alter table public.coach_emergency_choices enable row level security;
revoke all on public.coach_scope_release,public.coach_emergency_choices from public,anon,authenticated,service_role;

create function public.coach_scope_enabled() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.coach_scope_release)
$$;
revoke all on function public.coach_scope_enabled() from public,anon,service_role;
grant execute on function public.coach_scope_enabled() to authenticated;

create or replace function public.is_coach_of_group(g uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.coach_groups cg where cg.user_id=public.current_user_id() and cg.group_id=g
    and (not public.coach_scope_enabled() or exists(
      select from public.trainers t join public.trainer_groups a on a.trainer_id=t.id
      join public.users u on u.id=t.user_id
      where t.user_id=cg.user_id and t.club_id=public.club_event_current_club() and t.status='active'
        and u.chosen_role is distinct from 'child' and not exists(select from public.child_links l where l.user_id=u.id)
        and a.group_id=cg.group_id and public.tbilisi_day(now()) between a.valid_from and coalesce(a.valid_to,'infinity'::date))))
$$;
create or replace function public.is_any_coach() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.coach_groups cg where cg.user_id=public.current_user_id()
    and public.is_coach_of_group(cg.group_id))
$$;
create or replace function public.is_coach_of_player(p uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.players pl where pl.id=p and public.is_coach_of_group(pl.group_id))
$$;
create or replace function public.is_coach_of_club(c uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.coach_groups cg join public.groups g on g.id=cg.group_id
    where cg.user_id=public.current_user_id() and g.club_id=c and public.is_coach_of_group(g.id))
$$;

-- Не переносим выбор контакта через отзыв и повторное принятие согласия.
create function public.clear_emergency_choice() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='player_guardians' then
    if not public.parent_access_ok(new.user_id,new.player_id) then
      delete from public.coach_emergency_choices where player_id=new.player_id and user_id=new.user_id;
    end if;
  else
    delete from public.coach_emergency_choices where player_id=new.player_id and user_id=new.parent_user_id;
  end if;
  return new;
end $$;
revoke all on function public.clear_emergency_choice() from public,anon,authenticated,service_role;
create trigger clear_emergency_legacy after update on public.player_guardians
  for each row execute function public.clear_emergency_choice();
create trigger clear_emergency_current after insert or update on public.parental_consents
  for each row when (new.consent_type='data_processing' and new.status<>'granted') execute function public.clear_emergency_choice();

-- Сохраняем существующие независимые основания доступа родителей, детей и администраторов.
alter policy coach_groups_read on public.coach_groups using (is_admin() or (user_id=current_user_id() and is_coach_of_group(group_id)));
alter policy players_read on public.players using (is_admin() or (not coach_scope_enabled() and is_any_coach())
  or is_coach_of_group(group_id) or is_guardian_of(id) or is_self_player(id));
alter policy sessions_read on public.sessions using (is_admin() or (not coach_scope_enabled() and is_any_coach()) or is_coach_of_group(group_id));
alter policy player_status_log_read on public.player_status_log using (is_admin() or (not coach_scope_enabled() and is_any_coach()) or is_coach_of_player(player_id));
alter policy attendance_read on public.attendance using (is_admin() or is_guardian_of(player_id)
  or (not coach_scope_enabled() and (is_any_coach() or is_coach_of_player(player_id)))
  or (coach_scope_enabled() and exists(select from public.sessions s where s.id=session_id and is_coach_of_group(s.group_id))));
alter policy session_guests_read on public.session_guests using (is_admin() or is_guardian_of(player_id) or is_self_player(player_id)
  or (is_any_coach() and (not coach_scope_enabled() or exists(select from public.sessions s where s.id=session_id and is_coach_of_group(s.group_id)))));
alter policy own_visits_read on public.own_visits using (is_admin() or is_guardian_of(player_id) or is_self_player(player_id)
  or (is_any_coach() and (not coach_scope_enabled() or exists(select from public.sessions s where s.id=session_id and is_coach_of_group(s.group_id)))));
alter policy extra_session_players_read on public.extra_session_players using
  (is_admin() or (is_any_coach() and (not coach_scope_enabled() or is_coach_of_player(player_id))));
alter policy groups_read on public.groups using (is_admin() or (is_any_coach() and (not coach_scope_enabled() or is_coach_of_club(club_id)))
  or is_coach_of_group(id) or is_guardian_in_group(id));
alter policy weekly_schedule_read on public.weekly_schedule using (is_admin() or is_coach_of_group(group_id) or is_guardian_in_group(group_id)
  or (is_any_coach() and (not coach_scope_enabled() or exists(select from public.groups g where g.id=group_id and is_coach_of_club(g.club_id)))));

-- Оставляем прежние тела и ACL. Перед первой операцией проверяем группу даже у старых клиентов.
do $$
declare r record; src text; patched text;
begin
  for r in select * from (values
    ('roster_access_ok(uuid)','return public.is_coach_of_group(g);'),
    ('open_session(uuid,date)','perform public.sdc_check_access(g);'),
    ('open_session_special(uuid,date,time,text)','perform public.sdc_check_access(g);'),
    ('group_parents(uuid)','raise exception ''forbidden'' using errcode=''42501'';'),
    ('session_guest_add(uuid,uuid)','perform public.sdc_check_access((select x.group_id from public.sessions x where x.id=s));'),
    ('session_guest_remove(uuid,uuid)','perform public.sdc_check_access((select x.group_id from public.sessions x where x.id=s));'),
    ('session_guest_set_paid(uuid,uuid,boolean,text,numeric,date)','perform public.sdc_check_access((select x.group_id from public.sessions x where x.id=s));'),
    ('own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)','perform public.sdc_check_access((select x.group_id from public.sessions x where x.id=s));'),
    ('ind_set_attended(uuid,uuid,boolean)','if not public.is_coach_of_player(p) then raise exception ''forbidden'' using errcode=''42501''; end if;'),
    ('extra_set_attended(uuid,uuid,boolean)','if not public.is_coach_of_player(p) then raise exception ''forbidden'' using errcode=''42501''; end if;'),
    ('player_visit_month(uuid,date)','if not (public.is_coach_of_player(p) or public.is_guardian_of(p) or public.is_self_player(p)) then raise exception ''forbidden'' using errcode=''42501''; end if;')
  ) q(signature,guard) loop
    src := pg_get_functiondef(('public.'||r.signature)::regprocedure);
    patched := replace(src,E'\nbegin\n',E'\nbegin\n  if public.coach_scope_enabled() and not public.is_admin() then '
      ||r.guard||E' end if;\n');
    if patched=src then raise exception 'Unexpected body %',r.signature; end if;
    execute patched;
  end loop;
  foreach src in array array['ind_roster_list','extra_roster_list'] loop
    src := pg_get_functiondef(('public.'||src||'(date,date)')::regprocedure);
    patched := replace(src,'  order by s.starts_', '    and (not public.coach_scope_enabled() or public.is_admin() or public.is_coach_of_player(b.player_id))'
      ||chr(10)||'  order by s.starts_');
    if patched=src then raise exception 'Unexpected roster function'; end if;
    execute patched;
  end loop;
end $$;

create function public.coach_squad(g uuid,p uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; d date:=public.tbilisi_day(now());
begin
  if not public.coach_scope_enabled() or not public.is_coach_of_group(g) then
    raise exception 'forbidden' using errcode='42501'; end if;
  select jsonb_agg(jsonb_build_object('id',pl.id,'full_name',pl.full_name,'number',pr.jersey_number,
    'present',a.present,'absent',a.absent,'history',a.history) order by pl.full_name,pl.id)
  into result
  from public.players pl left join public.player_profiles pr on pr.player_id=pl.id
  cross join lateral (
    select count(*) filter(where att.status='present') as present,count(*) filter(where att.status='absent') as absent,
      case when p is not null then coalesce(jsonb_agg(jsonb_build_object('day',public.tbilisi_day(s.starts_at),'status',att.status)
        order by s.starts_at desc,s.id),'[]'::jsonb) end as history
    from public.attendance att join public.sessions s on s.id=att.session_id
    where att.player_id=pl.id and s.group_id=g and public.tbilisi_day(s.starts_at) between d-29 and d
      and att.status in ('present','absent')
  ) a
  where pl.group_id=g and pl.club_id=public.club_event_current_club() and pl.status='active' and (p is null or pl.id=p);
  if p is not null and result is null then raise exception 'forbidden' using errcode='42501'; end if;
  return coalesce(result,'[]'::jsonb);
end $$;

-- Та же проверка версии согласия, что в 0173. Выбор родителя сам по себе согласия не дает.
create function public.emergency_handle(u uuid,p uuid) returns text language sql stable security definer set search_path='' as $$
  select a.telegram_username from public.users a join public.player_guardians l on l.user_id=a.id
  where a.id=u and l.player_id=p and public.parent_access_ok(u,p)
    and a.telegram_username ~ '^[a-zA-Z0-9_]{5,32}$'
    and case when public.consent_new_model_for(u,p)
      then exists(select from public.parental_consents pc join public.consent_doc_versions v on v.id=pc.version_id
        where pc.parent_user_id=u and pc.player_id=p and pc.consent_type='data_processing' and pc.status='granted' and v.coach_contacts)
      else exists(select from public.consent_versions v where v.version=l.consent_version and v.coach_contacts) end
$$;
revoke all on function public.emergency_handle(uuid,uuid) from public,anon,authenticated,service_role;

create function public.emergency_choice(p uuid, allow_contact boolean default null) returns text
language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_user_id(); chosen uuid;
begin
  if not public.coach_scope_enabled() or me is null or not public.is_guardian_of(p) then
    raise exception 'forbidden' using errcode='42501'; end if;
  if allow_contact is false then
    delete from public.coach_emergency_choices where player_id=p and user_id=me;
  elsif allow_contact and public.emergency_handle(me,p) is not null then
    insert into public.coach_emergency_choices(player_id,user_id) values(p,me) on conflict do nothing;
  end if;
  select user_id into chosen from public.coach_emergency_choices where player_id=p;
  if chosen=me then return 'mine'; end if;
  if chosen is not null then return 'taken'; end if;
  if public.emergency_handle(me,p) is null then return 'unavailable'; end if;
  return 'available';
end $$;

create function public.coach_emergency(g uuid,p uuid) returns text
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.coach_scope_enabled() or not public.is_coach_of_group(g) or not exists(
    select from public.players where id=p and group_id=g and status='active' and club_id=public.club_event_current_club()
  ) then raise exception 'forbidden' using errcode='42501'; end if;
  return (select public.emergency_handle(c.user_id,p) from public.coach_emergency_choices c where c.player_id=p);
end $$;
revoke all on function public.coach_squad(uuid,uuid),public.coach_emergency(uuid,uuid),public.emergency_choice(uuid,boolean) from public,anon,service_role;
grant execute on function public.coach_squad(uuid,uuid),public.coach_emergency(uuid,uuid),public.emergency_choice(uuid,boolean) to authenticated;
commit;
