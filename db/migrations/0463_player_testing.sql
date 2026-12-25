-- 0463 (#1240, одна версия вместо двух 0348 из #1241 и #1243): тестирования игроков. Условия: docs/acceptance/old-pr-server-2026-12-25.md, Т1–Т8.
-- Клуб сам создает тесты; встроенных тестов, баллов и рассылок нет. Методика неизменна: другая методика это другой тест.
-- Требует 0120 (points_group_at), 0181 (points_player_on_roster), 0247 (club_event_current_club, is_self_player), 0251 (player_added_day), 0429 (пояс клуба).
-- Можно применить повторно. Откат (только пустого модуля): db/ops/rollback-0463-player-testing.sql.

do $m$
begin
  if to_regprocedure('public.points_group_at(uuid,date)') is null or to_regprocedure('public.points_player_on_roster(uuid,date)') is null
     or to_regprocedure('public.player_added_day(uuid)') is null or to_regprocedure('public.is_self_player(uuid)') is null
     or to_regprocedure('public.club_tz_of(uuid)') is null then
    raise exception '0463: сначала примените 0120, 0181, 0247, 0251 и 0429';
  end if;
end $m$;

create table if not exists public.testing_definitions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs,
  name text not null check (length(name) between 1 and 80),
  unit text not null check (length(unit) between 1 and 24),
  protocol text not null default '' check(length(protocol)<=500),
  created_by uuid references public.users on delete set null,
  unique(club_id, name, unit, protocol)
);
create table if not exists public.testing_sheets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups, definition_id uuid not null references public.testing_definitions,
  test_date date not null, created_by uuid references public.users on delete set null,
  last_save_hash bytea,
  revision integer not null default 0, published_at timestamptz, published_by uuid references public.users on delete set null,
  unique(group_id, definition_id, test_date)
);
create table if not exists public.testing_rows (
  sheet_id uuid not null references public.testing_sheets on delete cascade,
  player_id uuid not null references public.players on delete cascade,
  value numeric check(value >= 0 and value < 1000000000000 and scale(value)<=6),
  skipped boolean not null default false, reason text check(length(reason)<=200),
  primary key(sheet_id,player_id),
  check ((not skipped and reason is null) or (skipped and value is null))
);
create index if not exists testing_player_history on public.testing_rows(player_id,sheet_id);
alter table public.testing_definitions enable row level security;
alter table public.testing_sheets enable row level security;
alter table public.testing_rows enable row level security;
revoke all on public.testing_definitions, public.testing_sheets, public.testing_rows from public, anon, authenticated, service_role;

-- Testing is stricter than the attendance workflow (which permits coaches across the club).
create or replace function public.testing_staff(g uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.groups gr join public.users u on u.id=public.current_user_id()
    where gr.id=g and gr.club_id=public.club_event_current_club()
      and (u.is_admin or exists (select from public.coach_groups c where c.user_id=u.id and c.group_id=gr.id)))
$$;
create or replace function public.testing_admin(g uuid) returns boolean language sql stable security definer set search_path='' as $$
  select public.is_admin() and exists (select from public.groups gr where gr.id=g and gr.club_id=public.club_event_current_club())
$$;
-- The historical roster is fixed when the draft is opened. A transfer must not give the
-- previous group's coach a new way to read/write a child's data. Full access is club admin only.
create or replace function public.testing_staff_row(g uuid,p uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select from public.groups gr join public.players pl on pl.club_id=gr.club_id and pl.id=p
     where gr.id=g and (public.testing_admin(g) or
       (public.testing_staff(g) and pl.group_id=g and pl.status='active')))
$$;
create or replace function public.testing_groups() returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) order by g.name,g.id),'[]')
  from public.groups g where public.testing_staff(g.id)
$$;
create or replace function public.testing_catalog(p_group uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.testing_staff(p_group) then raise exception 'forbidden' using errcode='42501'; end if;
  return jsonb_build_object('definitions',coalesce((select jsonb_agg(jsonb_build_object(
    'id',d.id,'name',d.name,'unit',d.unit,'protocol',nullif(d.protocol,'')) order by d.name,d.unit,d.id)
    from public.testing_definitions d join public.groups g on g.club_id=d.club_id where g.id=p_group),'[]'),
    'sheets',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'definition_id',s.definition_id,
      'test_date',s.test_date,'revision',s.revision,'published',s.published_at is not null) order by s.test_date desc,s.id)
      from public.testing_sheets s join public.testing_definitions d on d.id=s.definition_id
      join public.groups g on g.id=s.group_id and g.club_id=d.club_id where g.id=p_group),'[]'));
end $$;
create or replace function public.testing_create_definition(p_group uuid,p_name text,p_unit text,p_protocol text) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid; cid uuid;
begin
  if not public.testing_staff(p_group) then raise exception 'forbidden' using errcode='42501'; end if;
  select g.club_id into cid from public.groups g where g.id=p_group;
  p_name:=btrim(p_name); p_unit:=btrim(p_unit); p_protocol:=btrim(coalesce(p_protocol,''));
  if p_name is null or length(p_name) not between 1 and 80 or p_unit is null or length(p_unit) not between 1 and 24
    or length(p_protocol)>500 then raise exception 'invalid definition' using errcode='22023'; end if;
  insert into public.testing_definitions(club_id,name,unit,protocol,created_by)
    values(cid,p_name,p_unit,p_protocol,public.current_user_id()) on conflict do nothing returning id into result;
  if result is null then select d.id into strict result from public.testing_definitions d
    where d.club_id=cid and d.name=p_name and d.unit=p_unit and d.protocol=p_protocol; end if;
  return result;
end $$;
create or replace function public.testing_open(p_group uuid,p_definition uuid,p_date date) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  if not public.testing_staff(p_group) or not exists(select from public.testing_definitions d
    join public.groups g on d.club_id=g.club_id where g.id=p_group and d.id=p_definition)
    then raise exception 'forbidden' using errcode='42501'; end if;
  if p_date is null or not isfinite(p_date) or p_date>(now() at time zone public.club_tz_of((select g.club_id from public.groups g where g.id=p_group)))::date then raise exception 'invalid date' using errcode='22023'; end if;
  insert into public.testing_sheets(group_id,definition_id,test_date,created_by) values (p_group,p_definition,p_date,public.current_user_id())
  on conflict do nothing returning id into result;
  if result is null then select s.id into strict result from public.testing_sheets s
    where s.group_id=p_group and s.definition_id=p_definition and s.test_date=p_date; return result; end if;
  -- Snapshot by day in this club, never an inferred team/venue. Legacy current group is
  -- evidence only when the player has no assignment history. No real group name is special.
  insert into public.testing_rows(sheet_id,player_id)
  select result,pl.id from public.players pl join public.groups g on g.club_id=pl.club_id and g.id=p_group
  where coalesce(public.points_group_at(pl.id,p_date),case when not exists(
      select from public.player_group_history h where h.player_id=pl.id) then pl.group_id end)=p_group
    and (pl.starts_on is null or pl.starts_on<=p_date)
    and (public.player_added_day(pl.id) is null or public.player_added_day(pl.id)<=p_date)
    and case when pl.status='inactive' and pl.ends_on is not null and not exists(
          select from public.player_status_log l where l.player_id=pl.id and l.status in ('inactive','active'))
       then p_date<=pl.ends_on -- dated legacy departure, no status history
       else public.points_player_on_roster(pl.id,p_date) end;
  return result;
end $$;
create or replace function public.testing_sheet(p_sheet uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s public.testing_sheets; d public.testing_definitions;
begin
  select * into s from public.testing_sheets where id=p_sheet;
  if s.id is null or not exists(select from public.testing_definitions td join public.groups g on g.club_id=td.club_id
    where td.id=s.definition_id and g.id=s.group_id) or not public.testing_staff(s.group_id) then raise exception 'forbidden' using errcode='42501'; end if;
  select * into strict d from public.testing_definitions where id=s.definition_id;
  return jsonb_build_object('id',s.id,'definition_id',d.id,'name',d.name,'unit',d.unit,'protocol',nullif(d.protocol,''),
    'test_date',s.test_date,'revision',s.revision,'published',s.published_at is not null,
    'can_publish',(s.created_by is not distinct from public.current_user_id() or public.testing_admin(s.group_id)) and
      not exists(select from public.testing_rows hidden where hidden.sheet_id=s.id and (hidden.value is not null or hidden.skipped)
        and not public.testing_staff_row(s.group_id,hidden.player_id)),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('player_id',r.player_id,'full_name',pl.full_name,
       'value',r.value::text,'skipped',r.skipped,'reason',r.reason,'previous_value',prior.value::text,'previous_date',prior.test_date)
       order by pl.full_name,r.player_id)
      from public.testing_rows r join public.players pl on pl.id=r.player_id
      left join lateral (select old.value,prev.test_date from public.testing_rows old
        join public.testing_sheets prev on prev.id=old.sheet_id where old.player_id=r.player_id
        and prev.definition_id=s.definition_id and prev.published_at is not null and prev.test_date<s.test_date
        and old.value is not null order by prev.test_date desc,prev.published_at desc,prev.id limit 1) prior on true
      where r.sheet_id=s.id and public.testing_staff_row(s.group_id,r.player_id)),'[]'));
end $$;
create or replace function public.testing_save(p_sheet uuid,p_revision integer,p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare s public.testing_sheets; elem jsonb; pid uuid; val text; reason1 text; skip1 boolean; expected integer; request_hash bytea;
begin
  select * into s from public.testing_sheets where id=p_sheet for update;
  if s.id is null or not exists(select from public.testing_definitions td join public.groups g on g.club_id=td.club_id
    where td.id=s.definition_id and g.id=s.group_id) or not public.testing_staff(s.group_id) then raise exception 'forbidden' using errcode='42501'; end if;
  if s.published_at is not null then raise exception 'already published' using errcode='55000'; end if;
  -- Bind the last successful request to the actor, base revision and visible roster.
  -- Another editor, changed access or modified rows must still conflict.
  select count(*), sha256(convert_to(jsonb_build_array(public.current_user_id(),p_sheet,p_revision,p_rows,
    array_agg(r.player_id order by r.player_id))::text,'UTF8'))
    into expected,request_hash from public.testing_rows r
    where r.sheet_id=p_sheet and public.testing_staff_row(s.group_id,r.player_id);
  if p_revision is distinct from s.revision then
    if p_revision=s.revision-1 and s.last_save_hash=request_hash then return s.revision; end if;
    raise exception 'stale revision' using errcode='40001';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'expected rows' using errcode='22023'; end if;
  if jsonb_array_length(p_rows)<>expected or (select count(distinct (e->>'player_id')::uuid) from jsonb_array_elements(p_rows) e)<>expected
    then raise exception 'invalid roster' using errcode='22023'; end if;
  for elem in select * from jsonb_array_elements(p_rows) loop
    pid:=(elem->>'player_id')::uuid; val:=elem->>'value';
    if not (elem ?& array['player_id','value','skipped']) or jsonb_typeof(elem->'skipped') is distinct from 'boolean'
      or coalesce(jsonb_typeof(elem->'reason'),'null') not in ('null','string')
      or (val is not null and (jsonb_typeof(elem->'value') not in ('string','number') or val !~ '^[0-9]{1,12}([.][0-9]{1,6})?$'))
      then raise exception 'invalid result' using errcode='22023'; end if;
    skip1:=(elem->>'skipped')::boolean; reason1:=nullif(btrim(elem->>'reason'),'');
    if (skip1 and val is not null) or (not skip1 and reason1 is not null) or length(reason1)>200 then
      raise exception 'invalid skip' using errcode='22023'; end if;
    update public.testing_rows set value=val::numeric,skipped=skip1,reason=reason1
      where sheet_id=p_sheet and player_id=pid and public.testing_staff_row(s.group_id,pid);
    if not found then raise exception 'invalid roster' using errcode='22023'; end if;
  end loop;
  update public.testing_sheets set revision=revision+1,
    last_save_hash=request_hash
    where id=p_sheet returning revision into expected;
  return expected;
end $$;
create or replace function public.testing_publish(p_sheet uuid,p_revision integer) returns void
language plpgsql security definer set search_path='' as $$
declare s public.testing_sheets;
begin
  select * into s from public.testing_sheets where id=p_sheet for update;
  if s.id is null or not exists(select from public.testing_definitions td join public.groups g on g.club_id=td.club_id
    where td.id=s.definition_id and g.id=s.group_id) or not public.testing_staff(s.group_id) or
    not (s.created_by is not distinct from public.current_user_id() or public.testing_admin(s.group_id)) then
    raise exception 'forbidden' using errcode='42501'; end if;
  if s.published_at is not null then return; end if; -- retry same terminal operation without mutating anything
  if p_revision is distinct from s.revision then raise exception 'stale revision' using errcode='40001'; end if;
  if exists(select from public.testing_rows r where r.sheet_id=s.id and (r.value is not null or r.skipped)
    and not public.testing_staff_row(s.group_id,r.player_id)) then raise exception 'admin required' using errcode='42501'; end if;
  if not exists(select from public.testing_rows r where r.sheet_id=s.id and r.value is not null) then
    raise exception 'no measurements' using errcode='22023'; end if;
  update public.testing_sheets set published_at=clock_timestamp(),published_by=public.current_user_id(),revision=revision+1 where id=p_sheet;
end $$;
create or replace function public.testing_history(p_player uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare pl public.players; uid uuid:=public.current_user_id(); uc uuid;
begin
  select * into pl from public.players where id=p_player;
  select club_id into uc from public.users where id=uid;
  if uid is null or pl.id is null or (uc is not null and uc<>pl.club_id) or not (
    coalesce(public.is_admin() and public.club_event_current_club()=pl.club_id,false)
    or (public.testing_staff(pl.group_id) and public.testing_staff_row(pl.group_id,pl.id))
    or (exists(select from public.player_guardians link where link.user_id=uid and link.player_id=pl.id) and public.parent_access_ok(uid,pl.id))
    or public.is_self_player(pl.id)) then
    raise exception 'forbidden' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('definition_id',d.id,'name',d.name,'unit',d.unit,
      'protocol',nullif(d.protocol,''),'test_date',s.test_date,'value',r.value::text,'skipped',r.skipped)
      order by s.test_date desc,s.published_at desc,s.id)
    from public.testing_rows r join public.testing_sheets s on r.sheet_id=s.id
    join public.testing_definitions d on d.id=s.definition_id and d.club_id=pl.club_id
    where r.player_id=pl.id and (r.value is not null or r.skipped) and s.published_at is not null),'[]');
end $$;
revoke all on function public.testing_staff(uuid), public.testing_admin(uuid), public.testing_staff_row(uuid,uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.testing_groups(), public.testing_catalog(uuid), public.testing_create_definition(uuid,text,text,text),
  public.testing_open(uuid,uuid,date),public.testing_sheet(uuid),public.testing_save(uuid,int,jsonb),
  public.testing_publish(uuid,int),public.testing_history(uuid) from public,anon,authenticated,service_role;
grant execute on function public.testing_groups(), public.testing_catalog(uuid), public.testing_create_definition(uuid,text,text,text),
  public.testing_open(uuid,uuid,date),public.testing_sheet(uuid),public.testing_save(uuid,int,jsonb),
  public.testing_publish(uuid,int),public.testing_history(uuid) to authenticated;
