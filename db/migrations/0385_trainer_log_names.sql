-- 0385 (#910 этап 2, #916): имя карточки тренера в учете, единый список выбора, журнал тренировок без дублей.
-- Условия: docs/acceptance/trainer-registry-910-stage2.md. Откат: db/ops/rollback-0385-trainer-log-names.sql.
-- Строки журнала, матчей, расписания, ставок и начислений не меняются. Заполняется только новая колонка trainers.log_name
-- у карточек, чье имя в учете еще не встречалось.
-- Нужны 0202 (club_event_assert_admin), 0295 (trainers), 0300 (tl_legacy_admin_club), 0309 (неизменный external_id).
begin;

alter table public.trainers add column log_name text;

-- Имя без лишних пробелов. Сравнение имен везде: lower(trainer_name_norm(...)), как в расчете зарплат (0257).
create function public.trainer_name_norm(p text) returns text
language sql immutable set search_path = '' as $$ select btrim(regexp_replace(coalesce(p,''),'\s+',' ','g')) $$;

-- Запятая и точка с запятой делят тренеров в расписании, «|» делит ключ матча в зарплатах (0259), 80 знаков там же предел.
create function public.trainer_name_ok(p text) returns boolean
language sql immutable set search_path = '' as $$
  select p is not null and p = btrim(regexp_replace(p,'\s+',' ','g')) and char_length(p) between 1 and 80 and p !~ '[,;|]' $$;

alter table public.trainers add constraint trainers_log_name_ok check (log_name is null or public.trainer_name_ok(log_name));
create unique index trainers_log_name on public.trainers(club_id, lower(log_name)) where log_name is not null;

-- Имена клуба в учете: журнал, штат матчей, расписание.
create function public.trainer_name_history(c uuid)
returns table (name text, trainings bigint, matches bigint, slots bigint, last_on date)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
  with s as (
    select public.trainer_name_norm(l.coach) nm, 1 t, 0 m, 0 w, l.held_on d
      from public.training_log l where l.club_id = c and l.held
    union all
    select public.trainer_name_norm(s.coach), 0, 1, 0, g.played_on
      from public.match_staff s join public.matches g on g.id = s.match_id where g.club_id = c
    union all
    select public.trainer_name_norm(x), 0, 0, 1, null::date
      from public.weekly_schedule w join public.groups g on g.id = w.group_id
        cross join lateral regexp_split_to_table(coalesce(w.coaches,''),'[,;]') x where g.club_id = c
  )
  -- при разном регистре показываем самое частое написание
  select (mode() within group (order by s.nm))::text, sum(s.t), sum(s.m), sum(s.w), max(s.d)
  from s where s.nm <> '' group by lower(s.nm);
end $$;

-- Имя уже есть в учете, включая ставки, начисления и выплаты: менять его одним действием нельзя.
create function public.trainer_name_in_use(c uuid, p text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare k text := lower(public.trainer_name_norm(p));
begin
  return exists (select 1 from public.training_log l where l.club_id = c and lower(public.trainer_name_norm(l.coach)) = k)
      or exists (select 1 from public.trainer_name_history(c) h where lower(h.name) = k)
      or exists (select 1 from owner_private.pay_rates r where r.club_id = c and lower(public.trainer_name_norm(r.staff)) = k)
      or exists (select 1 from owner_private.salary_accruals a where a.club_id = c and lower(public.trainer_name_norm(a.staff)) = k)
      or exists (select 1 from owner_private.salary_payments y where y.club_id = c and lower(public.trainer_name_norm(y.staff)) = k);
end $$;

-- Новая карточка: имя в учете ставится само, только если оно свободно и раньше не встречалось.
create function public.trainers_log_name_default() returns trigger
language plpgsql security definer set search_path = '' as $$
declare nm text := public.trainer_name_norm(new.display_name);
begin
  if new.log_name is not null or not public.trainer_name_ok(nm) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('trainer_log_name|' || new.club_id::text, 0));
  if not exists (select 1 from public.trainers t where t.club_id = new.club_id and lower(t.log_name) = lower(nm))
     and not public.trainer_name_in_use(new.club_id, nm) then
    new.log_name := nm;
  end if;
  return new;
end $$;

-- Уже созданные карточки: то же правило, по порядку создания.
do $$
declare t record;
begin
  for t in select id, club_id, public.trainer_name_norm(display_name) nm from public.trainers order by created_at, id loop
    if public.trainer_name_ok(t.nm) and not public.trainer_name_in_use(t.club_id, t.nm)
       and not exists (select 1 from public.trainers x where x.club_id = t.club_id and lower(x.log_name) = lower(t.nm)) then
      update public.trainers set log_name = t.nm where id = t.id;
    end if;
  end loop;
end $$;
create trigger trainers_log_name_default before insert on public.trainers
  for each row execute function public.trainers_log_name_default();

-- Связать карточку с именем в учете; null отвязывает. Строки учета не меняются.
create function public.trainer_set_log_name(p_trainer_id uuid, p_revision integer, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin(); cur text; nm text; known text;
begin
  perform pg_advisory_xact_lock(hashtextextended('trainer_log_name|' || c::text, 0));
  select t.log_name into cur from public.trainers t
    where t.id = p_trainer_id and t.club_id = c and t.revision = p_revision for update;
  if not found or (p_name is null and cur is null) then raise exception 'trainer changed' using errcode = '40001'; end if;
  if p_name is not null then
    nm := public.trainer_name_norm(p_name);
    if not public.trainer_name_ok(nm) then raise exception 'bad trainer name' using errcode = '22023'; end if;
    select h.name into known from public.trainer_name_history(c) h where lower(h.name) = lower(nm);
    nm := coalesce(known, nm);
    if exists (select 1 from public.trainers t where t.club_id = c and t.id <> p_trainer_id and lower(t.log_name) = lower(nm)) then
      raise exception 'trainer name taken' using errcode = '23505';
    end if;
    if cur is not null and lower(cur) <> lower(nm) and public.trainer_name_in_use(c, cur) then
      raise exception 'trainer name in use' using errcode = '22023';
    end if;
  end if;
  update public.trainers set log_name = nm, revision = revision + 1, updated_at = now(), updated_by = public.current_user_id()
    where id = p_trainer_id;
  return nm;
end $$;

-- Для реестра: имя в учете каждой карточки и имена учета без карточки.
create function public.trainer_names() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin();
begin
  return (
    with h as (select * from public.trainer_name_history(c)),
    t as (select x.id, x.log_name from public.trainers x where x.club_id = c)
    select jsonb_build_object(
      'cards', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'log_name', t.log_name, 'slots', coalesce(h.slots, 0)) order by t.id)
        from t left join h on lower(h.name) = lower(t.log_name)), '[]'::jsonb),
      'unbound', coalesce((select jsonb_agg(jsonb_build_object('name', h.name, 'trainings', h.trainings, 'matches', h.matches,
          'slots', h.slots, 'last_on', h.last_on) order by h.trainings + h.matches desc, h.name)
        from h where not exists (select 1 from t where lower(t.log_name) = lower(h.name))), '[]'::jsonb)));
end $$;

-- Единый список выбора: активные карточки и недавние имена без карточки. Архивных нет.
create function public.trainer_options() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin(); d date := public.tbilisi_day(now());
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', o.name, 'display_name', o.display_name, 'card', o.card, 'groups', o.groups) order by lower(o.name))
    from (
      select t.log_name as name, t.display_name, true as card,
        coalesce((select jsonb_agg(a.group_id order by a.group_id) from public.trainer_groups a
          where a.trainer_id = t.id and a.club_id = c and a.valid_from <= d and (a.valid_to is null or a.valid_to >= d)), '[]'::jsonb) as groups
      from public.trainers t where t.club_id = c and t.status = 'active' and t.log_name is not null
      union all
      select h.name, h.name, false, '[]'::jsonb from public.trainer_name_history(c) h
      where (h.slots > 0 or h.last_on >= d - 180)
        and not exists (select 1 from public.trainers t where t.club_id = c and lower(t.log_name) = lower(h.name))
    ) o), '[]'::jsonb);
end $$;

-- #916. Все записи одного занятия идут по очереди.
create function public.tl_event_lock(c uuid, d date, label text, st time) returns void
language sql volatile set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'training_event', c, d, btrim(label), st), 0)) $$;

-- Вторая проведенная строка того же тренера на том же занятии (двойная оплата) отклоняется при любой записи.
-- Уже имеющиеся дубли не трогаем: проверяются только новая строка, смена тренера и отметка «проведена».
-- Без времени начала занятие не определить, такие строки здесь не проверяются (tl_add проверяет сам).
create function public.training_log_guard_duplicate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not new.held or new.starts_at is null then return new; end if;
  if tg_op = 'UPDATE' and old.held and old.coach = new.coach then return new; end if;
  perform public.tl_event_lock(new.club_id, new.held_on, new.group_label, new.starts_at);
  -- строка с тем же external_id: повтор импорта, ее обновит on conflict
  if exists (select 1 from public.training_log l where l.club_id = new.club_id and l.held_on = new.held_on
       and l.group_label = new.group_label and l.starts_at = new.starts_at and l.held
       and lower(public.trainer_name_norm(l.coach)) = lower(public.trainer_name_norm(new.coach))
       and l.id <> new.id and l.external_id <> new.external_id) then
    raise exception 'coach already in' using errcode = '23505';
  end if;
  return new;
end $$;
create trigger training_log_guard_duplicate before insert or update of coach, held on public.training_log
  for each row execute function public.training_log_guard_duplicate();

-- Тело из 0300. Новое: очередь по занятию, отказ на уже записанного, возврат снятого в ту же строку.
create or replace function public.tl_add(d date, coach text, label text, kind text, st time, en time, loc text, is_held boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid; r uuid; n int; base text; was public.training_log;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(coach), '') is null or nullif(trim(label), '') is null then raise exception 'fields required' using errcode = '22023'; end if;
  if kind not in ('Групповая', 'Индивидуальная', 'Вратарская') then raise exception 'bad kind' using errcode = '22023'; end if;
  if coalesce(is_held, true) and d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'date in the future' using errcode = '22023'; end if;
  perform public.tl_event_lock(c, d, label, st);
  select * into was from public.training_log l where l.club_id = c and l.held_on = d and l.group_label = trim(label)
    and l.starts_at is not distinct from st and lower(public.trainer_name_norm(l.coach)) = lower(public.trainer_name_norm(tl_add.coach))
    order by l.held desc, l.id limit 1;
  if found then
    if was.held or not coalesce(is_held, true) then raise exception 'coach already in' using errcode = '23505'; end if;
    update public.training_log set held = true where id = was.id;
    return was.id;
  end if;
  base := public.tl_key(d, trim(coach), trim(label), st);
  select count(*) + 1 into n from public.training_log where club_id = c and external_id like base || '|%';
  insert into public.training_log (club_id, external_id, held_on, weekday, coach, location, group_label, kind, starts_at, ends_at, hours, held)
  values (c, base || '|' || n, d, (array['Пн','Вт','Ср','Чт','Пт','Сб','Вс'])[extract(isodow from d)::int], trim(coach), nullif(trim(loc), ''), trim(label), kind, st, en, public.tl_hours(st, en), coalesce(is_held, true))
  returning id into r;
  return r;
end $$;

-- Тело из 0300. Новое: подтвержденное занятие принимает недостающих тренеров; снятых с него не возвращает.
create or replace function public.tl_confirm(d date, label text, kind text, st time, en time, loc text, coaches text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid; t text; done int := 0; was public.training_log; confirmed boolean;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(label), '') is null or coaches is null or array_length(coaches, 1) is null then raise exception 'fields required' using errcode = '22023'; end if;
  if d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'date in the future' using errcode = '22023'; end if;
  perform public.tl_event_lock(c, d, label, st);
  confirmed := exists (select 1 from public.training_log where club_id = c and held_on = d and group_label = trim(label) and starts_at is not distinct from st and held);
  foreach t in array coaches loop
    continue when nullif(trim(t), '') is null;
    select * into was from public.training_log l where l.club_id = c and l.held_on = d and l.group_label = trim(label)
      and l.starts_at is not distinct from st and lower(public.trainer_name_norm(l.coach)) = lower(public.trainer_name_norm(t))
      order by l.held desc, l.id limit 1;
    if found and (was.held or confirmed) then continue; end if;
    perform public.tl_add(d, t, label, kind, st, en, loc, true);
    done := done + 1;
  end loop;
  return done;
end $$;

revoke all on function public.trainer_name_norm(text), public.trainer_name_ok(text), public.trainer_name_history(uuid),
  public.trainer_name_in_use(uuid,text), public.trainers_log_name_default(), public.training_log_guard_duplicate(),
  public.tl_event_lock(uuid,date,text,time), public.trainer_names(), public.trainer_options(), public.trainer_set_log_name(uuid,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function public.trainer_names(), public.trainer_options(), public.trainer_set_log_name(uuid,integer,text) to authenticated;
commit;
