-- 0425 (#1435): опечатка в новой группе, несданные наличные при снятии прав, правила 0421 без обхода прямой записью.
-- Условия: docs/CLUB_OWNER_SETUP_ACCEPTANCE.md (Г4а, Г9, Д10). Требует 0421 и 0284. Откат: db/ops/rollback-0425-owner-access-fixes.sql.

set check_function_bodies = off; -- неполная база: части таблиц может не быть

-- Г4а: записи команды без суффикса («U10») относятся к группе «U10-C», только если у нее уже были игроки, занятия или абонементы
-- либо если другой группы этой команды в клубе нет. Точное совпадение названия закрепляет группу всегда.
create or replace function public.group_name_used(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.groups gr
     cross join lateral (select
       exists (select 1 from public.players x where x.group_id = gr.id)
       or exists (select 1 from public.player_group_history x where x.group_id = gr.id)
       or exists (select 1 from public.sessions x where x.group_id = gr.id)
       or exists (select 1 from public.subscriptions x where x.group_id = gr.id)
       or not exists (select 1 from public.groups o where o.club_id = gr.club_id and o.id <> gr.id
                       and regexp_replace(o.name, '-[A-Z]$', '') = regexp_replace(gr.name, '-[A-Z]$', '')) as lived) l0
     cross join lateral (select case when l0.lived then array[gr.name, regexp_replace(gr.name, '-[A-Z]$', '')] else array[gr.name] end as names) n
     where gr.id = g and (
       exists (select 1 from public.matches m where m.club_id = gr.club_id and m.team = any (n.names))
       or exists (select 1 from public.tournaments t where t.club_id = gr.club_id and t.team = any (n.names))
       or exists (select 1 from public.training_log l where l.club_id = gr.club_id
                   and gr.name = any (regexp_split_to_array(btrim(l.group_label), '\s*[,;+/]\s*')))
       or exists (select 1 from public.club_settings s where s.club_id = gr.club_id and s.scope = any (n.names))
       or exists (select 1 from public.players p join public.player_profiles pp on pp.player_id = p.id
                   where p.group_id = gr.id and pp.jersey_team is not null)))
$$;

-- Д10: сколько наличных человек еще не сдал. 0, если в клубе некому принимать наличные.
create or replace function public.club_access_cash(p_user uuid) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.my_club();
begin
  if owner_private.is_owner(c) is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.users u where u.id = p_user and u.club_id = c) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from owner_private.cash_receivers r where r.club_id = c) then return 0; end if;
  return (select coalesce(sum(s.amount - s.confirmed), 0) from owner_private.cash_state(c) s
           where s.holder_id = p_user and not s.disputed and s.amount - s.confirmed > 0);
end $$;
revoke all on function public.club_access_cash(uuid) from public, anon, authenticated, service_role;
grant execute on function public.club_access_cash(uuid) to authenticated;

-- Г9: группы и касса филиалов меняются только функциями group_save, group_delete и club_access_set.
-- Право UPDATE на groups остается: player_transfer_group и player_save вызываются с правами вошедшего и берут строку группы for share.
create or replace function public.groups_no_direct_update() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then raise exception 'forbidden' using errcode = '42501'; end if;
  return new;
end $$;
revoke all on function public.groups_no_direct_update() from public, anon, authenticated, service_role;

do $$ begin
  if to_regclass('public.groups') is not null then
    revoke insert, delete, truncate on public.groups from public, anon, authenticated;
    drop trigger if exists groups_no_direct_update on public.groups;
    create trigger groups_no_direct_update before update on public.groups for each row execute function public.groups_no_direct_update();
  end if;
  if to_regclass('public.location_admins') is not null then
    revoke insert, update, delete, truncate on public.location_admins from public, anon, authenticated;
  end if;
end $$;

-- Н (переключатель): владелец клуба сам включает заказ экипировки родителем в «Настройках клуба»; администратору этот ключ закрыт, значения не меняются.
do $$ declare d text; begin
  if to_regprocedure('public.club_setting_history_key(text)') is not null then
    d := pg_get_functiondef(to_regprocedure('public.club_setting_history_key(text)'));
    if position('''equipment.parent_order''' in d) = 0 then
      if position('''equipment.notify_parent''' in d) = 0 then raise exception '0425: сначала примените 0402' using errcode = '55000'; end if;
      execute replace(d, '''equipment.notify_parent''', '''equipment.notify_parent'',''equipment.parent_order''');
    end if;
  end if;
  if to_regprocedure('public.club_setting_write(uuid,text,text,text)') is not null then
    d := pg_get_functiondef(to_regprocedure('public.club_setting_write(uuid,text,text,text)'));
    if position('equipment.parent_order' in d) = 0 then
      if array_length(string_to_array(d, 'or setting_key = ''points_start'' or'), 1) <> 2 then raise exception '0425: неизвестная версия club_setting_write' using errcode = '55000'; end if;
      execute replace(d, 'or setting_key = ''points_start'' or', 'or setting_key = ''points_start'' or (setting_key = ''equipment.parent_order'' and owner_private.is_owner(c) is not true) or');
    end if;
  end if;
end $$;

reset check_function_bodies;
