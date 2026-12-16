-- #910, этап 1. Кадровый учет. Не меняет coach_groups, журнал, матчи и начисления.
begin;

create table public.trainers (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 100),
  status text not null default 'active' check (status in ('active','inactive')),
  user_id uuid references public.users(id) on delete set null,
  revision integer not null default 1,
  created_by uuid references public.users(id) on delete set null,
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (club_id,id)
);
create unique index trainers_account on public.trainers(club_id,user_id) where user_id is not null;

create unique index trainer_group_club_key on public.groups(club_id,id);
create table public.trainer_groups (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null,
  trainer_id uuid not null,
  group_id uuid not null,
  valid_from date not null,
  valid_to date,
  created_at timestamptz not null default now(),
  created_by uuid references public.users(id) on delete set null,
  ended_at timestamptz,
  ended_by uuid references public.users(id) on delete set null,
  foreign key (club_id,trainer_id) references public.trainers(club_id,id),
  foreign key (club_id,group_id) references public.groups(club_id,id),
  check (valid_to >= valid_from),
  check ((valid_to is null) = (ended_at is null))
);
create unique index trainer_group_open on public.trainer_groups(trainer_id,group_id) where valid_to is null;
create index trainer_group_history on public.trainer_groups(trainer_id,group_id,valid_to);
alter table public.trainers enable row level security;
alter table public.trainer_groups enable row level security;
revoke all on public.trainers, public.trainer_groups from public, anon, authenticated, service_role;

-- Все операции проверяют администратора и однозначный клуб через существующую проверку 0202.
create function public.trainer_list(p_include_inactive boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin();
begin
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) order by g.name)
      from public.groups g where g.club_id=c),'[]'::jsonb),
    'trainers', coalesce((select jsonb_agg(jsonb_build_object(
      'id',t.id,'display_name',t.display_name,'status',t.status,'revision',t.revision,
      'user_id',t.user_id,'account',(select jsonb_build_object('name',u.display_name,'telegram',u.telegram_id::text)
        from public.users u where u.id=t.user_id and (u.club_id=c or (u.club_id is null and (select count(*) from public.clubs)=1))),
      'assignments',coalesce((
        select jsonb_agg(jsonb_build_object('group_id',a.group_id,'valid_from',a.valid_from,'valid_to',a.valid_to)
          order by a.valid_from desc,a.group_id)
        from public.trainer_groups a where a.trainer_id=t.id and a.club_id=c
      ),'[]'::jsonb)) order by t.display_name,t.id)
      from public.trainers t where t.club_id=c and (p_include_inactive or t.status='active')),'[]'::jsonb)
  );
end $$;

-- Карточка и полный набор постоянных групп сохраняются одной транзакцией.
-- При создании клиент задает UUID и revision=0. Повтор не создает одноименную копию.
create function public.trainer_save(p_trainer_id uuid, p_revision integer, p_display_name text, p_groups uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.club_event_assert_admin();
  actor uuid := public.current_user_id();
  d date := public.tbilisi_day(now());
  nm text := btrim(p_display_name);
begin
  if p_trainer_id is null or nm is null or nm !~ '[^[:space:]]' or char_length(nm)>100
     or p_groups is null or cardinality(p_groups) <> (select count(distinct g.id) from public.groups g
       where g.club_id=c and g.id=any(p_groups)) then
    raise exception 'invalid trainer data' using errcode='22023';
  end if;
  if p_revision=0 then
    insert into public.trainers(id,club_id,display_name,created_by,updated_by)
    values(p_trainer_id,c,nm,actor,actor) on conflict (id) do nothing;
  else
    -- UPDATE сериализует изменения одной карточки, включая изменение статуса.
    update public.trainers set display_name=nm, revision=revision+1, updated_at=now(), updated_by=actor
      where id=p_trainer_id and club_id=c and revision=p_revision and status='active';
  end if;
  if not found then raise exception 'trainer changed' using errcode='40001'; end if;

  update public.trainer_groups set valid_to=d, ended_at=now(), ended_by=actor
    where trainer_id=p_trainer_id and club_id=c and valid_to is null and not (group_id=any(p_groups));
  -- Обе границы включены. Нельзя повторно открыть уже закрытый сегодня период.
  if exists (select 1 from public.trainer_groups where club_id=c and trainer_id=p_trainer_id
             and group_id=any(p_groups) and valid_to>=d) then
    raise exception 'trainer period overlap' using errcode='22023';
  end if;
  insert into public.trainer_groups(club_id,trainer_id,group_id,valid_from,created_by)
    select c,p_trainer_id,g,d,actor from unnest(p_groups) as x(g)
    where not exists (select 1 from public.trainer_groups a where a.trainer_id=p_trainer_id
                      and a.group_id=g and a.valid_to is null);
  return p_trainer_id;
end $$;

create function public.trainer_set_status(p_trainer_id uuid, p_revision integer, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin(); actor uuid := public.current_user_id();
begin
  if p_status is null or p_status not in ('active','inactive') then
    raise exception 'invalid trainer data' using errcode='22023';
  end if;
  update public.trainers set status=p_status, revision=revision+1, updated_by=actor, updated_at=now()
    where id=p_trainer_id and club_id=c and revision=p_revision and status<>p_status;
  if not found then raise exception 'trainer changed' using errcode='40001'; end if;
  if p_status='inactive' then
    update public.trainer_groups set valid_to=public.tbilisi_day(now()), ended_by=actor, ended_at=now()
      where trainer_id=p_trainer_id and club_id=c and valid_to is null;
  end if;
end $$;

-- Поиск только по точному Telegram ID, включая администраторов. Не возвращать весь каталог.
create function public.trainer_account(p_telegram text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin();
begin
  return (select jsonb_build_object('id',u.id,'name',u.display_name,'telegram',u.telegram_id::text)
          from public.users u where u.telegram_id::text=btrim(p_telegram) and (u.club_id=c or
          (u.club_id is null and (select count(*) from public.clubs)=1)));
end $$;

-- Связь необязательна. Для замены сначала явно отвязать прежний аккаунт.
create function public.trainer_link_user(p_trainer_id uuid, p_revision integer, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin();
begin
  if p_user_id is not null then
    perform 1 from public.users u where u.id=p_user_id and (u.club_id=c or
      (u.club_id is null and (select count(*) from public.clubs)=1)) for share;
    if not found then raise exception 'invalid trainer account' using errcode='22023'; end if;
  end if;
  update public.trainers set user_id=p_user_id, revision=revision+1, updated_by=public.current_user_id(), updated_at=now()
    where club_id=c and id=p_trainer_id and revision=p_revision
      and ((p_user_id is null and user_id is not null) or (user_id is null and status='active' and p_user_id is not null));
  if not found then raise exception 'trainer changed' using errcode='40001'; end if;
exception when unique_violation then raise exception 'trainer account taken' using errcode='23505';
end $$;

revoke all on function public.trainer_account(text), public.trainer_list(boolean), public.trainer_save(uuid,integer,text,uuid[]),
  public.trainer_set_status(uuid,integer,text), public.trainer_link_user(uuid,integer,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.trainer_account(text), public.trainer_list(boolean), public.trainer_save(uuid,integer,text,uuid[]),
  public.trainer_set_status(uuid,integer,text), public.trainer_link_user(uuid,integer,uuid) to authenticated;
commit;
