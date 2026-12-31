-- Откат 0363 (#1236 этап 3а): снять ограничивающие политики club_isolation, триггер клуба по умолчанию и помощники.
-- Данные не меняются. Выполнять только по решению Павла; после отката прямой доступ снова без проверки клуба.
do $$
declare t text;
begin
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'club_isolation' loop
    execute format('drop policy club_isolation on public.%I', t);
  end loop;
end $$;
drop trigger if exists users_default_club on public.users;
drop function if exists public.users_default_club();
drop function if exists public.is_admin_of(uuid);
drop function if exists public.club_of_player(uuid);
drop function if exists public.club_of_group(uuid);
drop function if exists public.club_of_camp(uuid);
drop function if exists public.club_of_event(uuid);
drop function if exists public.club_of_extra_session(uuid);
drop function if exists public.club_of_ind_session(uuid);
drop function if exists public.club_of_ind_template(uuid);
drop function if exists public.club_of_match(uuid);
drop function if exists public.club_of_order(uuid);
drop function if exists public.club_of_tournament(uuid);
drop function if exists public.club_of_points_ledger(uuid);
drop function if exists public.club_of_audit(uuid, uuid);
drop function if exists public.club_of_user(uuid);
drop function if exists public.my_club();
