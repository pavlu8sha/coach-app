-- 0481 (#793): заявки на пробную. Обязательная причина отказа, автоматическая история, повторное открытие,
-- несколько пробных в одной заявке, прием без пробной, связь с действующим игроком без смены группы.
-- Условия: docs/acceptance/leads-793.md. Новых видов сообщений семье нет, причину отказа семья не видит.
-- Прошлое не восстанавливается: история начинается с применения миграции.
-- Применять целиком после db/ops/preflight.sql, повтор безопасен. Откат: db/ops/rollback-0481-leads-history.sql
begin;
set local lock_timeout = '5s';
create table if not exists public.trial_events (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials(id) on delete cascade,
  at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('contact','invite','confirm','reschedule','cancel','present','absent','accept','apply','correct','enroll','reject','withdraw','reopen')),
  actor_id uuid references public.users(id) on delete set null,
  by_family boolean not null,
  from_status text not null,
  to_status text not null,
  starts_at timestamptz,
  group_name text,
  reason text check (length(btrim(reason)) between 1 and 300),
  constraint trial_events_reason check ((action = 'reject') = (reason is not null))
);
create index if not exists trial_events_trial on public.trial_events(trial_id, at);
alter table public.trial_events enable row level security;
revoke all on public.trial_events from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.trial_move(i uuid, rev integer, action text, details jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.trials%rowtype;
  me public.users%rowtype;
  staff boolean := action in ('invite','cancel','present','absent','accept','enroll','reject','correct','reopen');
  before public.trials%rowtype;
  why text := left(nullif(btrim(details->>'reason'),''),300);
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
  before := t;
  if t.revision is distinct from rev or (t.status='declined' and action is distinct from 'reopen') or (t.status='joined' and action is distinct from 'link')
    then raise exception 'refresh trial' using errcode='22023'; end if;

  if action='invite' and t.stage in ('initial','offered','confirmed','reschedule','absent','present') then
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
  elsif action='accept' and (t.stage in ('reschedule','absent') or (t.stage='initial' and t.status='contacted')) then
    -- #793: прием без состоявшейся пробной. Группу называет администратор, анкету заполняет семья.
    t.trial_group := nullif(details->>'group','')::uuid;
    if t.trial_group is null or t.telegram_id is null or t.consent_at is null
       or not exists(select from public.groups where id=t.trial_group and club_id=t.club_id)
      then raise exception 'invalid group' using errcode='22023'; end if;
    t.starts_at:=null; t.instructions:=null; t.reminded:=false;
    t.stage:='accepted'; t.status:='contacted';
    msg:='Клуб приглашает вас вступить. Проверьте и заполните анкету игрока.';
  elsif action='reopen' and t.status='declined' then
    -- Отозванную семьей заявку клуб не открывает. До 0319 закрывал заявку только администратор (stage остался initial).
    if t.stage<>'initial' and (select e.action from public.trial_events e where e.trial_id=t.id order by e.at desc, e.id limit 1) is distinct from 'reject'
      then raise exception 'closed by family' using errcode='22023'; end if;
    perform pg_catalog.pg_advisory_xact_lock(t.telegram_id) where t.telegram_id is not null;
    if exists(select from public.trials o where o.club_id=t.club_id and o.id<>t.id and o.telegram_id=t.telegram_id
        and o.birth_year is not distinct from t.birth_year and lower(btrim(o.full_name))=lower(btrim(t.full_name))
        and o.stage not in ('enrolled','closed') and o.status not in ('joined','declined'))
      then raise exception 'active trial exists' using errcode='22023'; end if;
    t.stage:='initial'; t.status:='contacted';
    t.trial_group:=null; t.starts_at:=null; t.instructions:=null; t.visit:=null; t.reminded:=false;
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
          and p.birth_date=t.applicant_birth))
      limit 1 for update;
    if pid is null then
      if matching_player is not null
        then raise exception 'check existing player' using errcode='22023'; end if;
      joined_on:=(details->>'joined')::date;
      if joined_on is null or joined_on<public.tbilisi_day((select public.club_tz()), coalesce(t.starts_at,t.created_at)) or joined_on>public.tbilisi_day((select public.club_tz()), now())
        then raise exception 'invalid joined date' using errcode='22023'; end if;
      pid:=public.player_save(null,t.club_id,jsonb_build_object('full_name',t.applicant_name,
        'birth_date',t.applicant_birth,'group_id',t.trial_group,'status','active','joined_on',joined_on),'{}');
    else
      if matching_player is null or not coalesce((details->>'verified')::boolean,false) or exists (
        select from public.trials prev where prev.enrolled_player=pid and prev.id<>t.id
      ) then raise exception 'check existing player' using errcode='22023'; end if;
      -- #793: группу действующего игрока заявка не меняет, а показывает.
      t.trial_group:=coalesce((select p.group_id from public.players p where p.id=pid),t.trial_group);
    end if;
    t.enrolled_player:=pid; t.stage:='enrolled'; t.status:='joined';
    msg:='Игрок зачислен. Откройте заявку и запросите доступ к профилю ребенка.';
  elsif action='link' and t.stage='enrolled' and t.enrolled_player is not null then
    if exists(select from public.link_requests where user_id=me.id and player_id=t.enrolled_player)
      then raise exception 'check link status' using errcode='22023'; end if;
    perform public.request_link(t.enrolled_player,details->>'consent');
    return;
  elsif action in ('withdraw','reject') and t.stage not in ('enrolled','closed') then
    if staff and why is null then raise exception 'reason required' using errcode='22023'; end if;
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
  insert into public.trial_events(trial_id,action,actor_id,by_family,from_status,to_status,starts_at,group_name,reason)
    values (i,action,me.id,not staff,before.status,t.status,
      case when action in ('invite','confirm','reschedule','cancel','present','absent') then t.starts_at end,
      case when action in ('invite','accept','enroll') then (select g.name from public.groups g where g.id=t.trial_group) end,
      case when action='reject' then why end);
  -- Avoid stale, queued invites and reminders. Already claimed messages contain no slot or personal data.
  update public.notifications set state='skipped', last_error='trial_changed'
    where kind='trial:'||i::text and state='pending' and claimed_at is null;
  if (staff or action='confirm') and msg is not null then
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
declare was text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode='42501'; end if;
  select t.status into was from public.trials t where t.id=i and t.club_id=public.club_event_current_club() for update;
  update public.trials t set status=st, note=left(nullif(trim(nt),''),300), updated_at=now()
    where id=i and club_id=public.club_event_current_club()
      and (st=t.status or (stage='initial' and status='new' and st='contacted'));
  if not found then raise exception 'refresh trial' using errcode='22023'; end if;
  if was is distinct from st then
    insert into public.trial_events(trial_id,action,actor_id,by_family,from_status,to_status)
      values (i,'contact',public.current_user_id(),false,was,st);
  end if;
end $function$;

create or replace function public.trial_history(p_trial uuid) returns table(
  at timestamptz, action text, by_family boolean, actor_name text, from_status text, to_status text,
  starts_at timestamptz, group_name text, reason text
) language plpgsql stable security definer set search_path = '' as $$
begin
  if public.is_admin() is not true or not exists(
      select from public.trials t where t.id=p_trial and t.club_id=public.club_event_current_club())
    then raise exception 'forbidden' using errcode='42501'; end if;
  return query select e.at,e.action,e.by_family,u.display_name,e.from_status,e.to_status,e.starts_at,e.group_name,e.reason
    from public.trial_events e left join public.users u on u.id=e.actor_id
    where e.trial_id=p_trial order by e.at desc, e.id;
end $$;
revoke all on function public.trial_move(uuid,int,text,jsonb), public.lead_set_status(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.trial_move(uuid,int,text,jsonb), public.lead_set_status(uuid,text,text) to authenticated;
revoke all on function public.trial_history(uuid) from public, anon, authenticated, service_role;
grant execute on function public.trial_history(uuid) to authenticated;
commit;
