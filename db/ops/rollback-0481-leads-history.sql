-- Откат 0481 (#793): прежние trial_move и lead_set_status, без истории. Отказывает, если история уже записана.
begin;
lock table public.trials in access exclusive mode;
do $$ begin
  if exists (select from public.trial_events) then
    raise exception 'rollback 0481: история заявок уже записана, исправляйте новой миграцией';
  end if;
end $$;
CREATE OR REPLACE FUNCTION public.trial_move(i uuid, rev integer, action text, details jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.trials%rowtype;
  me public.users%rowtype;
  staff boolean := action in ('invite','cancel','present','absent','accept','enroll','reject','correct');
  recipient uuid;
  msg text;
  pid uuid;
  matching_player uuid;
  joined_on date;
begin
  select * into me from public.users where id=public.current_user_id();
  if me.id is null or (staff and not me.is_admin) or
     (not staff and (me.chosen_role='child' or exists(select from public.child_links where user_id=me.id)))
    then raise exception 'forbidden' using errcode='42501'; end if;
  select * into t from public.trials where id=i and club_id=public.club_event_current_club()
    and (staff or (telegram_id=me.telegram_id and consent_at is not null)) for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if action='enroll' and t.stage='enrolled' and rev=t.revision-1
     and exists(select from public.players p where p.id=t.enrolled_player and
       (p.id=nullif(details->>'player','')::uuid or
        (nullif(details->>'player','') is null and p.joined_on=(details->>'joined')::date)))
     then return; end if;
  if t.revision is distinct from rev or t.status='declined' or (t.status='joined' and action is distinct from 'link')
    then raise exception 'refresh trial' using errcode='22023'; end if;

  if action='invite' and t.stage in ('initial','offered','confirmed','reschedule','absent') then
    t.trial_group := (details->>'group')::uuid;
    t.starts_at := (details->>'time')::timestamp at time zone (select public.club_tz());
    t.instructions := nullif(trim(details->>'instructions'),'');
    if not exists(select from public.groups where id=t.trial_group and club_id=t.club_id)
       or t.starts_at is null or not isfinite(t.starts_at) or t.starts_at<=now()
       or t.instructions is null or length(t.instructions)>300
       or t.telegram_id is null or t.consent_at is null
      then raise exception 'invalid invitation' using errcode='22023'; end if;
    t.stage:='offered'; t.status:='contacted'; t.reminded:=false;
    msg:='Новое приглашение на пробную тренировку. Проверьте группу, адрес и время в приложении.';
  elsif action='confirm' and t.stage='offered' and t.starts_at>now() then
    t.stage:='confirmed'; t.status:='trial';
    msg:='Семья подтвердила пробную тренировку.';
  elsif action in ('reschedule','cancel') and t.stage in ('offered','confirmed') then
    t.stage:='reschedule'; t.status:='contacted';
    msg:=case when staff then 'Пробная тренировка отменена. Клуб предложит другое время.' else 'Семья просит перенести пробную тренировку.' end;
  elsif action in ('present','absent') and t.stage='confirmed' and t.starts_at<=now() then
    t.visit:=action; t.stage:=action;
    msg:=case when action='present' then 'Спасибо за участие в пробной тренировке!' else 'Пропустили пробную тренировку? Свяжитесь с клубом для новой записи.' end;
  elsif (action='accept' and t.stage='present') or (action='correct' and t.stage='ready') then
    t.stage:='accepted';
    msg:='Клуб приглашает вас вступить. Проверьте и заполните анкету игрока.';
  elsif action='apply' and t.stage='accepted' then
    t.applicant_name:=nullif(regexp_replace(trim(details->>'name'),'[[:space:]]+',' ','g'),'');
    t.applicant_birth:=(details->>'birth')::date;
    if t.applicant_name is null or length(t.applicant_name) not between 3 and 80
       or t.applicant_name !~ '[A-Za-z]' or t.applicant_birth is null
       or extract(year from t.applicant_birth) is distinct from t.birth_year
      then raise exception 'invalid profile' using errcode='22023'; end if;
    t.stage:='ready'; msg:='Семья согласилась вступить. Сверьте анкету с реестром игроков.';
  elsif action='enroll' and t.stage='ready' then
    pid:=nullif(details->>'player','')::uuid;
    -- Serialize two different applications for the same player within the club.
    perform 1 from public.clubs where id=t.club_id for update;
    if not exists(select from public.groups where id=t.trial_group and club_id=t.club_id)
      then raise exception 'invalid group' using errcode='22023'; end if;
    -- Both paths agree on what counts as the same substantive name. Creating
    -- still stops on any name match; selecting one also requires date/group proof.
    select p.id into matching_player from public.players p
      where p.club_id=t.club_id
        and lower(trim(regexp_replace(p.full_name,'[[:space:]]+',' ','g'))) =
            lower(trim(regexp_replace(t.applicant_name,'[[:space:]]+',' ','g')))
        and (pid is null or (p.id=pid and p.status='active'
          and p.group_id=t.trial_group and p.birth_date=t.applicant_birth))
      limit 1 for update;
    if pid is null then
      if matching_player is not null
        then raise exception 'check existing player' using errcode='22023'; end if;
      joined_on:=(details->>'joined')::date;
      if joined_on is null or joined_on<public.tbilisi_day((select public.club_tz()), t.starts_at) or joined_on>public.tbilisi_day((select public.club_tz()), now())
        then raise exception 'invalid joined date' using errcode='22023'; end if;
      pid:=public.player_save(null,t.club_id,jsonb_build_object('full_name',t.applicant_name,
        'birth_date',t.applicant_birth,'group_id',t.trial_group,'status','active','joined_on',joined_on),'{}');
    else
      if matching_player is null or not coalesce((details->>'verified')::boolean,false) or exists (
        select from public.trials prev where prev.enrolled_player=pid and prev.id<>t.id
      ) then raise exception 'check existing player' using errcode='22023'; end if;
    end if;
    t.enrolled_player:=pid; t.stage:='enrolled'; t.status:='joined';
    msg:='Игрок зачислен. Откройте заявку и запросите доступ к профилю ребенка.';
  elsif action='link' and t.stage='enrolled' and t.enrolled_player is not null then
    if exists(select from public.link_requests where user_id=me.id and player_id=t.enrolled_player)
      then raise exception 'check link status' using errcode='22023'; end if;
    perform public.request_link(t.enrolled_player,details->>'consent');
    return;
  elsif action in ('withdraw','reject') and t.stage not in ('enrolled','closed') then
    t.stage:='closed'; t.status:='declined';
    msg:=case when staff then 'Клуб закрыл заявку. По вопросам свяжитесь с администратором.' else 'Семья отозвала заявку.' end;
  else raise exception 'refresh trial' using errcode='22023';
  end if;

  if t.stage in ('enrolled','closed') then
    t.applicant_name:=null; t.applicant_birth:=null;
  end if;
  update public.trials set status=t.status, stage=t.stage, revision=revision+1,
    trial_group=t.trial_group, starts_at=t.starts_at, instructions=t.instructions,
    visit=t.visit, applicant_name=t.applicant_name, applicant_birth=t.applicant_birth,
    enrolled_player=t.enrolled_player, reminded=t.reminded, updated_at=now() where id=i;
  -- Avoid stale, queued invites and reminders. Already claimed messages contain no slot or personal data.
  update public.notifications set state='skipped', last_error='trial_changed'
    where kind='trial:'||i::text and state='pending' and claimed_at is null;
  if staff or action='confirm' then
    select id into recipient from public.users where telegram_id=t.telegram_id;
    if recipient is not null then
      perform public.enqueue_notification(recipient,'trial:'||i::text,
        (case when action='confirm' then 'Вы подтвердили время тренировки.' else msg end)||' Раздел «Пробные тренировки».');
    end if;
  end if;
  if not staff then
    for recipient in select id from public.users where is_admin and
        (club_id=t.club_id or (club_id is null and (select count(*) from public.clubs)=1))
    loop
      perform public.enqueue_notification(recipient,'trial',msg||' Откройте «Заявки».');
    end loop;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.lead_set_status(i uuid, st text, nt text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode='42501'; end if;
  update public.trials t set status=st, note=left(nullif(trim(nt),''),300), updated_at=now()
    where id=i and club_id=public.club_event_current_club()
      and (st=t.status or (stage='initial' and status='new' and st='contacted'));
  if not found then raise exception 'refresh trial' using errcode='22023'; end if;
end $function$;
revoke all on function public.trial_move(uuid,int,text,jsonb), public.lead_set_status(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.trial_move(uuid,int,text,jsonb), public.lead_set_status(uuid,text,text) to authenticated;
drop function if exists public.trial_history(uuid);
drop table if exists public.trial_events;
commit;
