-- 0397: итоги ребенка за 3 месяца вместо итогов месяца и имя родителя в предупреждении о пропуске.
-- Условия: docs/CHILD_QUARTER_ACCEPTANCE.md, docs/TRAINING_ABSENCE_ACCEPTANCE.md (НП-07а). Требует 0390 и 0392.
--  * child_quarter_summary / quarter_notes_list / quarter_note_set: периоды по 3 месяца с января 2027 года.
--  * функции месяца из 0392 (child_month_summary, month_notes_list, month_note_set) удаляются; month_note_access остается.
--  * player_month_notes не меняется: month теперь первый день периода. Данные не удаляются.
--  * group_absences_on_date отдает еще имя родителя, который отметил пропуск. Доступ прежний (roster_access_ok).
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0397-quarter-summary.sql.
begin;

drop function if exists public.child_month_summary(uuid, date);
drop function if exists public.month_notes_list(uuid, date);
drop function if exists public.month_note_set(uuid, date, text);

create or replace function public.quarter_notes_list(g uuid, q date) returns table (player_id uuid, full_name text, note text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if g is null or q is null or q <> date_trunc('quarter', q)::date then raise exception 'group and quarter required' using errcode = '22023'; end if;
  if not public.month_note_access(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name, n.note
  from public.players p left join public.player_month_notes n on n.player_id = p.id and n.month = q
  where p.group_id = g and p.status = 'active'
  order by p.full_name, p.id;
end $$;

create or replace function public.quarter_note_set(p uuid, q date, txt text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare g uuid; cur date := date_trunc('quarter', public.tbilisi_day(now()))::date; t text := btrim(regexp_replace(coalesce(txt, ''), '\s+', ' ', 'g'));
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select pl.group_id into g from public.players pl where pl.id = p;
  if g is null or not public.month_note_access(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  if q is null or q < date '2027-01-01' or q not in (cur, (cur - interval '3 months')::date) then raise exception 'quarter closed' using errcode = '22023'; end if;
  if char_length(t) > 300 then raise exception 'note too long' using errcode = '22023'; end if;
  if t = '' then
    delete from public.player_month_notes n where n.player_id = p and n.month = q;
  else
    insert into public.player_month_notes as n (player_id, month, note, group_id, updated_by) values (p, q, t, g, public.current_user_id())
    on conflict (player_id, month) do update set note = excluded.note, group_id = excluded.group_id, updated_by = excluded.updated_by, updated_at = now();
  end if;
end $$;

create or replace function public.child_quarter_summary(p_player uuid, p_quarter date)
returns table (first_name text, group_name text, trainings int, matches int, note text, note_group text)
language plpgsql stable security definer set search_path = '' as $$
declare cur date := date_trunc('quarter', public.tbilisi_day(now()))::date; last_day date;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_player is null or not public.is_guardian_of(p_player) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_quarter is null or p_quarter <> date_trunc('quarter', p_quarter)::date or p_quarter < date '2027-01-01'
     or p_quarter >= cur or p_quarter < cur - interval '12 months' then
    raise exception 'invalid quarter' using errcode = '22023';
  end if;
  last_day := (p_quarter + interval '3 months' - interval '1 day')::date;
  return query
  select coalesce(nullif(btrim(pp.first_name), ''), p.full_name), g.name,
    (select count(*)::int from public.player_training_history(p_player, p_quarter, last_day) h where h.status = 'present'),
    (select count(*)::int from public.match_players mp join public.matches mt on mt.id = mp.match_id
      where mp.player_id = p_player and mp.played and mt.played_on between p_quarter and last_day and mt.lifecycle_status not in ('draft', 'cancelled')),
    n.note, ng.name
  from public.players p
  left join public.player_profiles pp on pp.player_id = p.id
  left join public.groups g on g.id = coalesce(public.points_group_at(p.id, last_day), p.group_id)
  left join public.player_month_notes n on n.player_id = p.id and n.month = p_quarter
  left join public.groups ng on ng.id = n.group_id
  where p.id = p_player;
end $$;

-- Состав столбцов меняется, поэтому функция удаляется и создается заново (тело из 0390 плюс имя родителя).
drop function if exists public.group_absences_on_date(uuid, date);
create function public.group_absences_on_date(g uuid, d date) returns table (player_id uuid, until date, marked_by text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if g is null or d is null then raise exception 'group and date required' using errcode = '22023'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select a.player_id, public.training_absence_until(a.player_id, d), nullif(btrim(u.display_name), '')
  from public.training_absences a left join public.users u on u.id = a.created_by
  where a.day = d and public.points_group_at(a.player_id, d) = g;
end $$;

revoke execute on function public.quarter_notes_list(uuid, date), public.quarter_note_set(uuid, date, text), public.child_quarter_summary(uuid, date),
  public.group_absences_on_date(uuid, date) from public, anon, service_role;
grant execute on function public.quarter_notes_list(uuid, date), public.quarter_note_set(uuid, date, text), public.child_quarter_summary(uuid, date),
  public.group_absences_on_date(uuid, date) to authenticated;

commit;
