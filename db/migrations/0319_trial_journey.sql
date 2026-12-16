-- #991 on the established trial and #238 link flows. No historical visits or consent inferred.
begin;
alter table public.trials
  add column stage text not null default 'initial',
  add column revision integer not null default 0,
  add column trial_group uuid references public.groups(id),
  add column starts_at timestamptz,
  add column instructions text,
  add column visit text,
  add column applicant_name text,
  add column applicant_birth date,
  add column enrolled_player uuid references public.players(id) on delete set null,
  add column reminded boolean not null default false;
create index trials_reminders on public.trials(starts_at) where stage='confirmed' and not reminded;

-- No direct API edits to identity, status or questionnaire.
drop policy trials_admin on public.trials;
create policy trials_admin on public.trials for select to authenticated
  using (public.is_admin() and club_id=public.club_event_current_club());

create or replace function public.lead_submit(tg bigint, parent text, uname text, child text, byear int, phone text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare c uuid; r uuid; recipient uuid;
begin
  if tg is null or nullif(trim(child), '') is null or char_length(child) > 80 then raise exception 'bad child' using errcode = '22023'; end if;
  if byear is null or byear < extract(year from now())::int - 18 or byear > extract(year from now())::int - 2 then raise exception 'bad year' using errcode = '22023'; end if;
  if phone is null or phone !~ '^\+?[0-9 ()\-]{7,20}$' then raise exception 'bad phone' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(tg);
  select club_id into c from users where telegram_id=tg;
  if c is null and (select count(*) from clubs)=1 then select id into c from clubs; end if;
  if c is null then raise exception 'ambiguous club' using errcode='22023'; end if;
  select id into r from trials where club_id=c and telegram_id = tg and lower(trim(full_name)) = lower(trim(child))
    and birth_year=byear and consent_at is not null and stage <> 'closed'
    and status <> 'declined' and created_at > now() - interval '1 day'
    order by created_at desc, id limit 1;
  if r is not null then return r; end if;
  if (select count(*) from trials where telegram_id = tg and created_at > now() - interval '1 day') >= 3 then raise exception 'too many leads' using errcode = '54000'; end if;
  insert into trials (club_id, full_name, phone, source, status, telegram_id, parent_name, username, birth_year, consent_at)
  values (c, trim(child), trim(phone), 'bot', 'new', tg, left(trim(parent), 80), left(trim(uname), 40), byear, now()) returning id into r;
  delete from lead_drafts where telegram_id = tg or updated_at < now() - interval '2 days';
  for recipient in select id from users where is_admin and
      (club_id=c or (club_id is null and (select count(*) from clubs)=1))
  loop
    perform enqueue_notification(recipient,'lead','Новая заявка в клуб. Откройте раздел «Заявки».');
  end loop;
  return r;
end $$;

-- Private operation map: no names, phones or application answers in retry storage.
create table public.trial_submission_receipts (
  actor_id uuid not null references public.users(id) on delete cascade,
  request_id uuid not null,
  trial_id uuid not null references public.trials(id) on delete cascade,
  primary key (actor_id, request_id)
);
alter table public.trial_submission_receipts enable row level security;
revoke all on public.trial_submission_receipts from public, anon, authenticated, service_role;

create function public.lead_submit_trial(req uuid, parent text, child text, byear int, phone text, wish text, consent boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.users%rowtype; r uuid; c uuid; closed boolean;
begin
  select * into me from public.users where id=public.current_user_id();
  if me.id is null or me.telegram_id is null or me.chosen_role='child'
     or exists(select from public.child_links where user_id=me.id)
    then raise exception 'forbidden' using errcode='42501'; end if;
  if req is null or not coalesce(consent,false)
    then raise exception 'consent required' using errcode='22023'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'ambiguous club' using errcode='22023'; end if;
  lock table public.trials in row share mode;
  perform pg_catalog.pg_advisory_xact_lock(me.telegram_id);
  select receipt.trial_id, t.stage='closed' or t.status in ('declined','joined') into r,closed from public.trial_submission_receipts receipt
    join public.trials t on t.id=receipt.trial_id and t.club_id=c and t.telegram_id=me.telegram_id
    where receipt.actor_id=me.id and receipt.request_id=req;
  if r is not null then return jsonb_build_object('id',r,'closed',closed); end if;
  r := public.lead_submit_app(parent,child,byear,phone,wish,consent);
  insert into public.trial_submission_receipts(actor_id,request_id,trial_id) values (me.id,req,r);
  select t.stage='closed' or t.status in ('declined','joined') into closed from public.trials t where t.id=r;
  return jsonb_build_object('id',r,'closed',coalesce(closed,false));
end $$;
revoke all on function public.lead_submit_trial(uuid,text,text,int,text,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.lead_submit_trial(uuid,text,text,int,text,text,boolean) to authenticated;

create or replace function public.lead_set_status(i uuid, st text, nt text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode='42501'; end if;
  update public.trials t set status=st, note=left(nullif(trim(nt),''),300), updated_at=now()
    where id=i and club_id=public.club_event_current_club()
      and (st=t.status or (stage='initial' and status='new' and st='contacted'));
  if not found then raise exception 'refresh trial' using errcode='22023'; end if;
end $$;

create function public.my_trials() returns table(
  id uuid, full_name text, birth_year int, stage text, revision int, group_name text,
  starts_at timestamptz, instructions text, applicant_name text, applicant_birth date, link_state text
) language sql stable security definer set search_path = '' as $$
  select t.id,t.full_name,t.birth_year,t.stage,t.revision,g.name,t.starts_at,t.instructions,t.applicant_name,t.applicant_birth,
    case when pg.user_id is not null and public.parent_access_ok(u.id,t.enrolled_player) then 'linked' else lr.status end
  from public.users u join public.trials t on t.telegram_id=u.telegram_id
  left join public.groups g on g.id=t.trial_group
  left join public.link_requests lr on lr.player_id=t.enrolled_player and lr.user_id=u.id
  -- The guardian row establishes linkage; canonical consent determines current access.
  left join public.player_guardians pg on pg.player_id=t.enrolled_player and pg.user_id=u.id
  where u.id=public.current_user_id() and u.chosen_role is distinct from 'child'
    and not exists(select from public.child_links where user_id=u.id)
    and t.club_id=public.club_event_current_club() and t.consent_at is not null
    and (t.stage <> 'initial' or t.status not in ('joined','declined'))
  order by t.updated_at desc
$$;

-- Lock before checking the revision. A stale invitation cannot confirm a replacement.
create function public.trial_move(i uuid, rev int, action text, details jsonb default '{}') returns void
language plpgsql security definer set search_path = '' as $$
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
    t.starts_at := (details->>'time')::timestamp at time zone 'Asia/Tbilisi';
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
      if joined_on is null or joined_on<public.tbilisi_day(t.starts_at) or joined_on>public.tbilisi_day(now())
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
end $$;

create function public.trial_reminders() returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select t.id,u.id as uid from public.trials t join public.users u on u.telegram_id=t.telegram_id
    where t.stage='confirmed' and not t.reminded and t.starts_at>now() and t.starts_at<=now()+interval '24 hours'
    order by t.starts_at limit 50 for update of t skip locked
  loop
    perform public.enqueue_notification(r.uid,'trial:'||r.id::text,'Скоро пробная тренировка. Проверьте актуальное время и адрес в разделе «Пробные тренировки».');
    update public.trials set reminded=true where id=r.id;
  end loop;
end $$;

revoke all on function public.my_trials(), public.trial_move(uuid,int,text,jsonb), public.trial_reminders() from public, anon, authenticated, service_role;
grant execute on function public.my_trials(), public.trial_move(uuid,int,text,jsonb) to authenticated;
grant execute on function public.trial_reminders() to service_role;
commit;
