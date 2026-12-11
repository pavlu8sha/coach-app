-- Только чтение. Диагностика публичной ссылки карточки игрока (#654, К3): почему public_player_card отвечает null.
-- Токены и имена не выводятся. Для каждой ссылки повторяются шаги функции public_player_card (0273) по порядку.
-- Строка 1: сама функция (владелец, definer, право anon). Строки ниже: по одной на ссылку, последние 10.
select 'function' as part,
       p.proowner::regrole::text as owner, p.prosecdef as definer,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       null::timestamptz as created_at, null::boolean as revoked, null::text as player_status,
       null::int as guardians, null::int as guardians_access_ok, null::boolean as has_profile, null::boolean as has_group,
       null::text as shown_fields
  from pg_proc p where p.oid = to_regprocedure('public.public_player_card(text)')
union all
select 'link', null, null, null, l.created_at, l.revoked_at is not null, pl.status,
       (select count(*)::int from player_guardians g where g.player_id = l.player_id),
       (select count(*)::int from player_guardians g where g.player_id = l.player_id and parent_access_ok(g.user_id, l.player_id)),
       exists (select 1 from player_profiles pr where pr.player_id = l.player_id),
       pl.group_id is not null,
       concat_ws(',', case when l.show_first_name then 'first_name' end, case when l.show_position then 'position' end,
                 case when l.show_number then 'number' end, case when l.show_group then 'group' end, case when l.show_birth_year then 'birth_year' end)
  from (select * from player_card_links order by created_at desc limit 10) l
  left join players pl on pl.id = l.player_id;
