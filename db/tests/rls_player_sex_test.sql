-- pgTAP: пол игрока для подписей участия в матче (миграция 0332, Issue #864). Условия: docs/PARENT_MATCHES_VISUAL_ACCEPTANCE.md, П1, П8. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select plan(11);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 9981, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 9982, 'Тренер', false),
  ('00000000-0000-0000-0000-0000000000b1', 9983, 'Родитель девочки', false),
  ('00000000-0000-0000-0000-0000000000b2', 9984, 'Другой родитель', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Боря', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'test', now());
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- П1: колонка и допустимые значения
select has_column('public', 'players', 'sex', 'П1: у игрока есть поле пол');
select is((select sex from players where id = '00000000-0000-0000-0000-00000000d001'), null, 'П1: по умолчанию пол не указан');
select throws_ok($$update players set sex = 'x' where id = '00000000-0000-0000-0000-00000000d001'$$, '23514', null, 'П1: недопустимое значение отклонено');

-- П8: пишет администратор
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$update players set sex = 'f' where id = '00000000-0000-0000-0000-00000000d001'$$, 'П8: администратор ставит пол');
reset role;
select is((select sex from players where id = '00000000-0000-0000-0000-00000000d001'), 'f', 'П8: пол девочки сохранен');

-- П8: тренер и родитель пол не меняют (RLS: обновление не затрагивает строк)
select as_user('00000000-0000-0000-0000-0000000000c1');
update players set sex = 'm' where id = '00000000-0000-0000-0000-00000000d001';
select as_user('00000000-0000-0000-0000-0000000000b1');
update players set sex = 'm' where id = '00000000-0000-0000-0000-00000000d001';
reset role;
select is((select sex from players where id = '00000000-0000-0000-0000-00000000d001'), 'f', 'П8: тренер и родитель пол не изменили');

-- П8: родитель читает пол только своего ребенка
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select sex from players where id = '00000000-0000-0000-0000-00000000d001'), 'f', 'П8: родитель видит пол своей дочери');
select is((select count(*)::int from players where id = '00000000-0000-0000-0000-00000000d002'), 0, 'П8: чужого ребенка родитель не видит');
reset role;

-- П1: сброс к «не указан» и мальчик
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$update players set sex = null where id = '00000000-0000-0000-0000-00000000d001'$$, 'П1: пол можно сбросить');
select lives_ok($$update players set sex = 'm' where id = '00000000-0000-0000-0000-00000000d002'$$, 'П1: мальчик');
reset role;
select is((select array_agg(coalesce(sex, '-') order by full_name) from players), array['-', 'm'], 'П1: значения сохранились');

select * from finish();
rollback;
