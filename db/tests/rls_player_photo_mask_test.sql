-- pgTAP: контур игрока на фото (миграция 0449). Условия: docs/PLAYER_PHOTO_ACCEPTANCE.md (Ф3.1–Ф3.7).
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;
-- проверка от имени пользователя одним столбцом: строка результата начинается с ok / not ok, как ждет scripts/run-db-tests.sh
create function denied(u uuid, q text, code text, label text) returns text language plpgsql as $$ begin perform as_user(u); return throws_ok(q, code, null, label); end $$;
create function sees(u uuid, want text, label text) returns text language plpgsql as $$ begin perform as_user(u); return is(player_photo_mask_get(tx(31)) ->> 'mask', want, label); end $$;
create function jpg(n int, fill text default '00') returns text language sql immutable as $$ select translate(encode(decode('ffd8ffe0', 'hex') || decode(repeat(fill, n), 'hex'), 'base64'), E'\n', '') $$;
create function rev(n int, fill text default '00') returns text language sql immutable as $$ select encode(sha256(decode(jpg(n, fill), 'base64')), 'hex') $$;

insert into clubs (id, name) values (tx(1), 'Клуб'), (tx(4), 'Другой клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U10-A'), (tx(3), tx(1), 'U11-A');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (tx(10), 8010, 'Админ', true, tx(1), null), (tx(11), 8011, 'Тренер', false, tx(1), null), (tx(12), 8012, 'Тренер другой группы', false, tx(1), null),
  (tx(13), 8013, 'Админ другого клуба', true, tx(4), null),
  (tx(21), 8021, 'Р21', false, tx(1), null), (tx(22), 8022, 'Р22', false, tx(1), null), (tx(23), 8023, 'Р23', false, tx(1), null), (tx(24), 8024, 'Р24', false, tx(1), null),
  (tx(41), 8041, 'Ребенок 31', false, tx(1), 'child');
insert into coach_groups (user_id, group_id) values (tx(11), tx(2)), (tx(12), tx(3));
insert into players (id, club_id, group_id, full_name) values (tx(31), tx(1), tx(2), 'Синтетик Альфа'), (tx(32), tx(1), tx(2), 'Синтетик Бета');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (tx(31), tx(21), 'lawyer-2026-11-v1', now()), (tx(31), tx(24), 'lawyer-2026-11-v1', now()), (tx(32), tx(22), 'lawyer-2026-11-v1', now());
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (tx(31), tx(23), 'lawyer-2026-11-v1', now() - interval '30 days', now() - interval '20 days');
insert into child_links (user_id, player_id) values (tx(41), tx(31));
update player_profiles set first_name = 'Альфа' where player_id = tx(31);

-- Ф3.1: таблица закрыта
select is(has_table_privilege(r, 'public.player_photo_masks', p), false, format('Ф3.1: у %s нет %s', r, p))
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p;
select is((select relrowsecurity from pg_class where oid = 'public.player_photo_masks'::regclass), true, 'Ф3.1: RLS включен');
select is(has_function_privilege('anon', 'public.player_photo_mask_get(uuid)', 'execute'), false, 'Ф3.1: anon не вызывает get');
select is(has_function_privilege('anon', 'public.player_photo_mask_set(uuid,text,text)', 'execute'), false, 'Ф3.1: anon не вызывает set');
select is(has_function_privilege('authenticated', 'public.player_photo_mask_clear()', 'execute'), false, 'Ф3.1: служебная функция закрыта');

-- фото еще нет
select as_user(tx(21));
select is(player_photo_mask_get(tx(31)), '{"mask": null, "rev": null}'::jsonb, 'Ф3.2: без фото нет ни контура, ни версии');
select throws_ok($$select player_photo_mask_set(tx(31), jpg(50), rev(100))$$, '40001', 'photo changed', 'Ф3.4: без фото контур не сохранить');
select player_photo_set(tx(31), jpg(100));
select is(player_photo_mask_get(tx(31)), jsonb_build_object('mask', null, 'rev', rev(100)), 'Ф3.2: у фото есть версия, контура нет');

-- Ф3.3: пишет только родитель
select denied(u, $$select player_photo_mask_set(tx(31), jpg(50), rev(100))$$, '42501', 'Ф3.3: не родитель контур не сохраняет')
  from unnest(array[tx(41), tx(11), tx(10), tx(22), tx(23), tx(13)]) u;
select denied(u, $$select player_photo_mask_set(tx(31), null, null)$$, '42501', 'Ф3.3: не родитель контур не убирает')
  from unnest(array[tx(41), tx(11), tx(10), tx(22), tx(23), tx(13)]) u;

-- Ф3.4: проверки файла и версии
select as_user(tx(21));
select throws_ok(format('select player_photo_mask_set(tx(31), %L, rev(100))', v), '22023', 'bad mask', 'Ф3.4: негодный файл отклонен')
  from unnest(array['', '!!!', encode('GIF89a123456'::bytea, 'base64'), jpg(102401), encode(decode('ffd8ffe1001045786966000000000000', 'hex'), 'base64')]) v;
select throws_ok($$select player_photo_mask_set(tx(31), jpg(50), rev(99))$$, '40001', 'photo changed', 'Ф3.4: контур от другого фото отклонен');
select throws_ok($$select player_photo_mask_set(tx(31), jpg(50), null)$$, '40001', 'photo changed', 'Ф3.4: без версии отклонен');
select lives_ok($$select player_photo_mask_set(tx(31), jpg(50), rev(100))$$, 'Ф3.3: родитель сохраняет контур');
select is(player_photo_mask_get(tx(31)) ->> 'mask', jpg(50), 'Ф3.2: родитель получает те же байты');
select is(player_photo_get(tx(31)) ->> 'photo', jpg(100), 'Ф3.1: само фото не изменилось');

-- Ф3.2: читают те же, кто видит фото
select sees(u, jpg(50), 'Ф3.2: читает тот, кто видит фото') from unnest(array[tx(41), tx(11), tx(10), tx(24)]) u;
select denied(u, $$select player_photo_mask_get(tx(31))$$, null, 'Ф3.2: чужой не читает') from unnest(array[tx(12), tx(22), tx(23), tx(13)]) u;
select as_anon();
select throws_ok($$select player_photo_mask_get(tx(31))$$, '42501', null, 'Ф3.2: anon не читает');
select as_user(tx(21));
select throws_ok($$select * from player_photo_masks$$, '42501', null, 'Ф3.1: прямой SELECT отклонен');
select throws_ok($$delete from player_photo_masks$$, '42501', null, 'Ф3.1: прямой DELETE отклонен');

-- Ф3.6: публичная ссылка
select set_config('pc.tok', player_card_link_create(tx(31), '{"first_name": true}'), true);
select as_anon();
select is(public_card_photo_mask(current_setting('pc.tok')), null, 'Ф3.6: фото для гостей выключено: контура нет');
select as_user(tx(21));
select player_card_link_set(tx(31), '{"first_name": true, "photo": true}');
select as_anon();
select is(public_card_photo_mask(current_setting('pc.tok')), jpg(50), 'Ф3.6: гость получает контур вместе с фото');
select is(public_card_photo_mask(v), null, 'Ф3.6: неизвестная ссылка: контура нет') from unnest(array['', null, repeat('0', 64)]) v;

-- Ф3.5: замена и удаление фото стирают контур
select as_user(tx(21));
select player_photo_set(tx(31), jpg(100, '11'));
select is(player_photo_mask_get(tx(31)), jsonb_build_object('mask', null, 'rev', rev(100, '11')), 'Ф3.5: у нового фото прежнего контура нет');
reset role;
select is((select count(*)::int from player_photo_masks), 0, 'Ф3.5: строка контура стерта');
select as_anon();
select is(public_card_photo_mask(current_setting('pc.tok')), null, 'Ф3.5: гость прежний контур не получает');
select as_user(tx(21));
select player_photo_mask_set(tx(31), jpg(50), rev(100, '11'));
select lives_ok($$select player_photo_mask_set(tx(31), null, null)$$, 'Ф3.3: родитель возвращает фон');
select lives_ok($$select player_photo_mask_set(tx(31), null, null)$$, 'Ф3.3: повторно без ошибки');
select is(player_photo_mask_get(tx(31)) ->> 'mask', null, 'Ф3.3: контура нет');
select player_photo_mask_set(tx(31), jpg(50), rev(100, '11'));
select player_photo_remove(tx(31));
reset role;
select is((select count(*)::int from player_photo_masks), 0, 'Ф3.5: удаление фото стирает контур');

-- Ф3.7: журнал без байтов
select is((select count(*)::int from audit_log where action = 'player_photo_mask_set' and entity_id = tx(31) and actor_id = tx(21) and after ? 'size_bytes'), 3, 'Ф3.7: сохранения в журнале');
select is((select count(*)::int from audit_log where action = 'player_photo_mask_remove' and entity_id = tx(31)), 1, 'Ф3.7: возврат фона в журнале один раз');
select is((select count(*)::int from audit_log where after::text like '%AAAA%'), 0, 'Ф3.7: байтов в журнале нет');
select * from finish();
rollback;
