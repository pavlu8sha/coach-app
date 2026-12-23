-- Откат 0425 (#1435): прежняя group_name_used из 0421, прямая запись снова по политикам, предупреждение о наличных исчезает.
drop trigger if exists groups_no_direct_update on public.groups;
drop function if exists public.groups_no_direct_update();
drop function if exists public.club_access_cash(uuid);
create or replace function public.group_name_used(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.groups gr
     cross join lateral (select array[gr.name, regexp_replace(gr.name, '-[A-Z]$', '')] as names) n
     where gr.id = g and (
       exists (select 1 from public.matches m where m.club_id = gr.club_id and m.team = any (n.names))
       or exists (select 1 from public.tournaments t where t.club_id = gr.club_id and t.team = any (n.names))
       or exists (select 1 from public.training_log l where l.club_id = gr.club_id
                   and gr.name = any (regexp_split_to_array(btrim(l.group_label), '\s*[,;+/]\s*')))
       or exists (select 1 from public.club_settings s where s.club_id = gr.club_id and s.scope = any (n.names))
       or exists (select 1 from public.players p join public.player_profiles pp on pp.player_id = p.id
                   where p.group_id = gr.id and pp.jersey_team is not null)))
$$;
do $$ begin
  execute replace(pg_get_functiondef('public.club_setting_history_key(text)'::regprocedure), ',''equipment.parent_order''', '');
  execute replace(pg_get_functiondef('public.club_setting_write(uuid,text,text,text)'::regprocedure), ' (setting_key = ''equipment.parent_order'' and owner_private.is_owner(c) is not true) or', '');
end $$;
grant insert, delete on public.groups to authenticated;
grant insert, delete on public.location_admins to authenticated;
