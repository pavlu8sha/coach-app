-- 0392: «Месяц ребенка», итоги месяца для родителя и короткое слово тренера. Условия: docs/CHILD_MONTH_ACCEPTANCE.md.
--  * player_month_notes: одна строка на ребенка и месяц. Доступ только через функции.
--  * child_month_summary: родитель с действующим доступом, только закончившийся месяц.
--  * month_notes_list / month_note_set: тренер группы ребенка и администратор своего клуба, текущий и прошлый месяц.
-- Посещаемость, баллы, оценки и оплаты не меняются. Существующие функции не пересоздаются.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0392-child-month.sql.
begin;

create table if not exists public.player_month_notes (
  player_id uuid not null references public.players(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  note text not null check (note = btrim(note) and char_length(note) between 1 and 300),
  group_id uuid references public.groups(id) on delete set null,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (player_id, month)
);
alter table public.player_month_notes enable row level security;
revoke all on public.player_month_notes from public, anon, authenticated;
grant select, insert, update, delete on public.player_month_notes to service_role;

-- Кто пишет слово о детях группы: администратор своего клуба или тренер именно этой группы.
create or replace function public.month_note_access(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin() then public.roster_access_ok(g)
    else exists (select 1 from public.coach_groups cg where cg.group_id = g and cg.user_id = public.current_user_id()) end
$$;
revoke execute on function public.month_note_access(uuid) from public, anon, authenticated, service_role;

create or replace function public.month_notes_list(g uuid, m date) returns table (player_id uuid, full_name text, note text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if g is null or m is null or extract(day from m) <> 1 then raise exception 'group and month required' using errcode = '22023'; end if;
  if not public.month_note_access(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name, n.note
  from public.players p left join public.player_month_notes n on n.player_id = p.id and n.month = m
  where p.group_id = g and p.status = 'active'
  order by p.full_name, p.id;
end $$;

create or replace function public.month_note_set(p uuid, m date, txt text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare g uuid; cur date := date_trunc('month', public.tbilisi_day(now()))::date; t text := btrim(regexp_replace(coalesce(txt, ''), '\s+', ' ', 'g'));
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select pl.group_id into g from public.players pl where pl.id = p;
  if g is null or not public.month_note_access(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  if m is null or m not in (cur, (cur - interval '1 month')::date) then raise exception 'month closed' using errcode = '22023'; end if;
  if char_length(t) > 300 then raise exception 'note too long' using errcode = '22023'; end if;
  if t = '' then
    delete from public.player_month_notes n where n.player_id = p and n.month = m;
  else
    insert into public.player_month_notes as n (player_id, month, note, group_id, updated_by) values (p, m, t, g, public.current_user_id())
    on conflict (player_id, month) do update set note = excluded.note, group_id = excluded.group_id, updated_by = excluded.updated_by, updated_at = now();
  end if;
end $$;

create or replace function public.child_month_summary(p_player uuid, p_month date)
returns table (first_name text, group_name text, trainings int, matches int, note text, note_group text)
language plpgsql stable security definer set search_path = '' as $$
declare cur date := date_trunc('month', public.tbilisi_day(now()))::date; last_day date;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_player is null or not public.is_guardian_of(p_player) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_month is null or extract(day from p_month) <> 1 or p_month >= cur or p_month < cur - interval '12 months' then
    raise exception 'invalid month' using errcode = '22023';
  end if;
  last_day := (p_month + interval '1 month' - interval '1 day')::date;
  return query
  select coalesce(nullif(btrim(pp.first_name), ''), p.full_name), g.name,
    (select count(*)::int from public.player_training_history(p_player, p_month, last_day) h where h.status = 'present'),
    (select count(*)::int from public.match_players mp join public.matches mt on mt.id = mp.match_id
      where mp.player_id = p_player and mp.played and mt.played_on between p_month and last_day and mt.lifecycle_status not in ('draft', 'cancelled')),
    n.note, ng.name
  from public.players p
  left join public.player_profiles pp on pp.player_id = p.id
  left join public.groups g on g.id = coalesce(public.points_group_at(p.id, last_day), p.group_id)
  left join public.player_month_notes n on n.player_id = p.id and n.month = p_month
  left join public.groups ng on ng.id = n.group_id
  where p.id = p_player;
end $$;

revoke execute on function public.month_notes_list(uuid, date), public.month_note_set(uuid, date, text), public.child_month_summary(uuid, date) from public, anon, service_role;
grant execute on function public.month_notes_list(uuid, date), public.month_note_set(uuid, date, text), public.child_month_summary(uuid, date) to authenticated;

commit;
