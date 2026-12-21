-- Откат 0386: списки выбора и связь карточек с именами в учете. Стирает trainers.log_name (перед откатом выгрузить:
-- select id, display_name, log_name from public.trainers where log_name is not null). Журнал, матчи, расписание и зарплаты не меняются.
-- tl_add и tl_confirm возвращаются к телам 0300: повторное добавление тренера снова может создать вторую строку.
begin;
drop trigger if exists training_log_guard_duplicate on public.training_log;
drop trigger if exists trainers_log_name_default on public.trainers;

create or replace function public.tl_add(d date, coach text, label text, kind text, st time, en time, loc text, is_held boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid; r uuid; n int; base text;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(coach), '') is null or nullif(trim(label), '') is null then raise exception 'fields required' using errcode = '22023'; end if;
  if kind not in ('Групповая', 'Индивидуальная', 'Вратарская') then raise exception 'bad kind' using errcode = '22023'; end if;
  if coalesce(is_held, true) and d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'date in the future' using errcode = '22023'; end if;
  base := public.tl_key(d, trim(coach), trim(label), st);
  select count(*) + 1 into n from public.training_log where club_id = c and external_id like base || '|%';
  insert into public.training_log (club_id, external_id, held_on, weekday, coach, location, group_label, kind, starts_at, ends_at, hours, held)
  values (c, base || '|' || n, d, (array['Пн','Вт','Ср','Чт','Пт','Сб','Вс'])[extract(isodow from d)::int], trim(coach), nullif(trim(loc), ''), trim(label), kind, st, en, public.tl_hours(st, en), coalesce(is_held, true))
  returning id into r;
  return r;
end $$;

create or replace function public.tl_confirm(d date, label text, kind text, st time, en time, loc text, coaches text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid; t text; done int := 0; rid uuid;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(label), '') is null or coaches is null or array_length(coaches, 1) is null then raise exception 'fields required' using errcode = '22023'; end if;
  if d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'date in the future' using errcode = '22023'; end if;
  if exists (select 1 from public.training_log where club_id = c and held_on = d and group_label = trim(label) and starts_at is not distinct from st and held) then return 0; end if;
  foreach t in array coaches loop
    continue when nullif(trim(t), '') is null;
    select id into rid from public.training_log where club_id = c and held_on = d and group_label = trim(label) and starts_at is not distinct from st and coach = trim(t) and not held limit 1;
    if rid is not null then
      update public.training_log set held = true where id = rid and club_id = c;
    else
      perform public.tl_add(d, t, label, kind, st, en, loc, true);
    end if;
    done := done + 1;
  end loop;
  return done;
end $$;


drop function if exists public.trainer_options();
drop function if exists public.trainer_names();
drop function if exists public.trainer_set_log_name(uuid, integer, text);
drop function if exists public.training_log_guard_duplicate();
drop function if exists public.tl_event_lock(uuid, date, text, time);
drop function if exists public.trainers_log_name_default();
drop function if exists public.trainer_name_in_use(uuid, text);
drop function if exists public.trainer_name_history(uuid);
drop index if exists public.trainers_log_name;
alter table public.trainers drop constraint if exists trainers_log_name_ok, drop column if exists log_name;
drop function if exists public.trainer_name_ok(text);
drop function if exists public.trainer_name_norm(text);
commit;
