-- pgTAP: фото товара экипировки по ID (0472, #1329). Условия: docs/acceptance/equipment-product-photo-0472.md (Т1–Т9, Т11).
begin;
create extension if not exists pgtap;
select plan(113);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты создаются заново и получают их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
\i db/ops/rollback-0472-equipment-product-photo.sql
\i db/migrations/0472_equipment_product_photo.sql

create function pg_temp.k(n int) returns uuid language sql immutable as $$ select ('04720000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.as_pg() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '{}', true); end $$;

-- 1, 2 клубы; 11.. пользователи; 31.. дети
insert into clubs (id, name) values (pg_temp.k(1), 'Клуб 0472'), (pg_temp.k(2), 'Чужой клуб 0472');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.k(11), 9472011, 'Админ', true, pg_temp.k(1)),
  (pg_temp.k(12), 9472012, 'Админ чужого клуба', true, pg_temp.k(2)),
  (pg_temp.k(13), 9472013, 'Родитель', false, pg_temp.k(1)),
  (pg_temp.k(14), 9472014, 'Родитель с отзывом', false, pg_temp.k(1)),
  (pg_temp.k(15), 9472015, 'Родитель без детей', false, pg_temp.k(1)),
  (pg_temp.k(16), 9472016, 'Родитель, ребенок только в другом клубе', false, pg_temp.k(1)),
  (pg_temp.k(17), 9472017, 'Родитель чужого клуба', false, pg_temp.k(2)),
  (pg_temp.k(18), 9472018, 'Тренер', false, pg_temp.k(1)),
  (pg_temp.k(19), 9472019, 'Ребенок', false, pg_temp.k(1)),
  (pg_temp.k(20), 9472020, 'Админ без клуба', true, pg_temp.k(1)),
  (pg_temp.k(21), 9472021, 'Родитель без клуба', false, pg_temp.k(1));
update users set club_id = null where id in (pg_temp.k(20), pg_temp.k(21));
insert into groups (id, club_id, name, location) values (pg_temp.k(25), pg_temp.k(1), 'U9 0472', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (pg_temp.k(31), pg_temp.k(1), 'Аня', 'active', pg_temp.k(25)),
  (pg_temp.k(32), pg_temp.k(2), 'Боря', 'active', null);
insert into child_links (player_id, user_id) values (pg_temp.k(31), pg_temp.k(19));
insert into coach_groups (user_id, group_id) values (pg_temp.k(18), pg_temp.k(25));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (pg_temp.k(31), pg_temp.k(13), 'parent', 'v1', now(), null),
  (pg_temp.k(31), pg_temp.k(14), 'parent', 'v1', now(), now()),
  (pg_temp.k(32), pg_temp.k(16), 'parent', 'v1', now(), null),
  (pg_temp.k(32), pg_temp.k(17), 'parent', 'v1', now(), null),
  (pg_temp.k(31), pg_temp.k(21), 'parent', 'v1', now(), null);
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (pg_temp.k(1), 'Шапка', 20, '2026-01-01'), (pg_temp.k(1), 'Шапка', 25, '2026-02-01'),
  (pg_temp.k(1), ' Шапка ', 30, '2026-01-01'),
  (pg_temp.k(1), 'Форма', 150, '2026-01-01'),
  (pg_temp.k(1), 'Будущая', 99, '2099-01-01'),
  (pg_temp.k(2), 'Шапка', 50, '2026-01-01');
insert into equipment_sizes (club_id, kit, size, sort) values (pg_temp.k(1), 'Форма', 'M', 1);
insert into equipment_orders (id, club_id, player_id, ordered_on, total, paid, location) values (pg_temp.k(41), pg_temp.k(1), pg_temp.k(31), '2026-12-01', 150, 0, 'Isani');
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values (pg_temp.k(41), 'Форма', 'M', 1, 150);

create temp table ids as select club_id, catalog_key, id from equipment_products where club_id in (pg_temp.k(1), pg_temp.k(2));
create function pg_temp.pid(c int, k text) returns uuid language sql stable as $$ select id from ids where club_id = pg_temp.k(c) and catalog_key = k $$;
create temp table img (name text primary key, b64 text);
insert into img values
 ('clean', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAQABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDj7bTOny1q22ldPlretdMzj5a2rTSuny151Or7UywGaWtqcLq2k/8AHv8AL/e/pRXb6zp6xm3GzLfNx+VFehTq4WEVGctfRv8AJGGYZpJ4mfy/JH//2Q=='),
 ('dirty', '/9j/4AAQSkZJRgABAQAAAQABAAD/4QB8RXhpZgAATU0AKgAAAAgAAwEPAAIAAAAMAAAAMgESAAMAAAABAAEAAIglAAQAAAABAAAAPgAAAABTRUNSRVRQSE9ORQAAAgABAAIAAAACTgAAAAACAAUAAAADAAAAXAAAAAAAAAApAAAAAQAAACoAAAABAAAAAQAAAAH/4QAvaHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wLwA8eD5TRUNSRVRYTVA8L3g+/+IALUlDQ19QUk9GSUxFAAEBU0VDUkVUSUNDAAAAAAAAAAAAAAAAAAAAAAAAAAD//gAPU0VDUkVUQ09NTUVOVP/bAEMADQkKCwoIDQsKCw4ODQ8TIBUTEhITJxweFyAuKTEwLiktLDM6Sj4zNkY3LC1AV0FGTE5SU1IyPlphWlBgSlFST//bAEMBDg4OExETJhUVJk81LTVPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT//AABEIABAAGAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/AOPttM6fLWrbaV0+Wt610zOPlratNK6fLXnU6vtTLAZpa2pwuraT/wAe/wAv97+lFdvrOnrGbcbMt83H5UV6FOrhYRUZy19G/wAkYZhmkniZ/L8kf//ZU0VDUkVUVEFJTA=='),
 ('prog', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wgARCAAQABgDASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAABAUA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAgT/2gAMAwEAAhADEAAAAY6ntmELXNQP/8QAFxABAQEBAAAAAAAAAAAAAAAAAwACEf/aAAgBAQABBQLJ2SlKydkpj5f/xAAYEQADAQEAAAAAAAAAAAAAAAAAAQQDE//aAAgBAwEBPwHCooqfRn//xAAZEQADAAMAAAAAAAAAAAAAAAAAAQIDERL/2gAIAQIBAT8BmuiaxJabP//EABYQAQEBAAAAAAAAAAAAAAAAAAIQAP/aAAgBAQAGPwKGnf/EABkQAAIDAQAAAAAAAAAAAAAAAABhASFRMf/aAAgBAQABPyFIgzaLFEHC7P/aAAwDAQACAAMAAAAQfy//xAAZEQADAAMAAAAAAAAAAAAAAAAAAREhgbH/2gAIAQMBAT8QlMjGviP/xAAYEQEBAAMAAAAAAAAAAAAAAAABACFxsf/aAAgBAgEBPxCYrK0vC//EABwQAAEDBQAAAAAAAAAAAAAAAAABETEhQWGR8P/aAAgBAQABPxCMRjgYHWEYWEV2NH//2Q=='),
 ('gray', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//wAALCAAQABgBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AOPttM6fLWrbaV0+Wm6tpP8Ax7/L/e/pXQWumZx8tbVppXT5aZrOnrGbcbMt83H5V//Z'),
 ('cmyk', '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwANCQoLCggNCwoLDg4NDxMgFRMSEhMnHB4XIC4pMTAuKS0sMzpKPjM2RjcsLUBXQUZMTlJTUjI+WmFaUGBKUVJP/8AAFAgAEAAYBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASwAAPwDjNF/hrlf7A/2P0rziCHzMcV6dXoGi/wANH9gf7H6VowaV5mPloqh8Tf8AmCf9t/8A2nR/YH+x+laMHhvzMfJ+lFcdov8ADXqn9gf7H6VnaRD5m3iivQNF/ho/sD/Y/Su50jSvM2/LRVD4m/8AME/7b/8AtOj+wP8AY/Sr2qatp2gSra/Z2vL7aGMKEKEBx99ucEjJAwT64BBor//Z'),
 ('wide', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAABBkEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD/2Q=='),
 ('max', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAABBkADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/Z'),
 ('png', 'iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAIAAACDRijCAAAAY0lEQVR4nK3TOQ6AMAxE0QmEnRAhEPc/Kl0UEXC8IL1i3PzODkD4g8cOwNmlUGOUh1qLR8irlaFO5zXUK3yFBikiNIrQoYmvGpqZOKGFgxlaq/gh4mEvIIhCW+FMWxqKmSM/b0qCCxNKS8e3AAAAAElFTkSuQmCC');
create function pg_temp.i(n text) returns text language sql stable as $$ select b64 from img where name = n $$;
create function pg_temp.b(x bytea) returns text language sql immutable as $$ select translate(encode(x, 'base64'), E'\n', '') $$;
create temp table res (k text primary key, v text);
grant all on ids, img, res to authenticated;
create function pg_temp.legacy() returns text language sql stable security definer as $$ select md5(jsonb_build_array(
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_catalog t),
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_sizes t),
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_orders t),
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_order_lines t),
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_products t))::text) $$;
insert into res values ('legacy', pg_temp.legacy());

-- Т1, Т2
select ok(not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
  where has_table_privilege(r, 'public.equipment_product_photos', p)), 'Т1: у клиентских ролей нет прав на таблицу');
select ok(not exists (select 1 from unnest(array['public.eq_product_list()', 'public.eq_product_photos_get(uuid[])', 'public.eq_product_photo_set(uuid,text)', 'public.eq_product_photo_remove(uuid)']) f
  where not has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute')
     or not (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = f::regprocedure)), 'Т2: четыре функции только для authenticated, definer, пустой search_path');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
  and p.proname in ('eq_product_photo_club', 'eq_product_active', 'eq_product_jpeg', 'eq_product_photo_lock', 'equipment_product_photo_cleanup')
  and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')),
  5, 'Т2: служебные функции закрыты');

-- Т3: администратор
select pg_temp.as_user(pg_temp.k(11));
select results_eq($$select product_id, kit, photo_version from public.eq_product_list() order by kit collate "C"$$,
  $$select id, catalog_key, null::text from ids where club_id = pg_temp.k(1) and catalog_key <> 'Будущая' order by catalog_key collate "C"$$,
  'список: ID и точное название действующих товаров своего клуба, фото нет');
insert into res select 'v1', public.eq_product_photo_set(pg_temp.pid(1, 'Шапка'), pg_temp.i('clean'));
select is((select v from res where k = 'v1'), md5(decode(pg_temp.i('clean'), 'base64')), '[public.eq_product_photo_set(uuid,text)] direct');
select results_eq($$select product_id, photo_version, photo from public.eq_product_photos_get(array[pg_temp.pid(1, 'Шапка'), pg_temp.pid(1, 'Форма')])$$,
  $$select pg_temp.pid(1, 'Шапка'), (select v from res where k = 'v1'), pg_temp.i('clean')$$, '[public.eq_product_photos_get(uuid[])] direct');
select is((select photo_version from public.eq_product_list() where product_id = pg_temp.pid(1, 'Шапка')), (select v from res where k = 'v1'), '[public.eq_product_list()] direct');
select is((select photo_version from public.eq_product_list() where kit = ' Шапка '), null, 'похожее название с пробелами это другой товар, фото не его');
select is(public.eq_product_photo_set(pg_temp.pid(1, 'Шапка'), pg_temp.i('clean')), (select v from res where k = 'v1'), 'Т9: повтор того же файла возвращает ту же версию');
insert into res select 'v2', public.eq_product_photo_set(pg_temp.pid(1, 'Шапка'), pg_temp.i('prog'));
select isnt((select v from res where k = 'v2'), (select v from res where k = 'v1'), 'замена меняет версию');
select is((select photo from public.eq_product_photos_get(array[pg_temp.pid(1, 'Шапка')])), pg_temp.i('prog'), 'после замены отдается новое фото');

-- Т8: файл
select is(public.eq_product_photo_set(pg_temp.pid(1, 'Форма'), pg_temp.i('dirty')), md5(decode(pg_temp.i('clean'), 'base64')), 'Т8: Exif, XMP, ICC, комментарий и хвост убраны, изображение байт в байт то же');
select ok((select position('SECRET'::bytea in decode(photo, 'base64')) = 0 and position('Exif'::bytea in decode(photo, 'base64')) = 0 from public.eq_product_photos_get(array[pg_temp.pid(1, 'Форма')])), 'Т8: метаданных в сохраненном файле нет');
select lives_ok($$select public.eq_product_photo_set(pg_temp.pid(1, 'Форма'), pg_temp.i('gray'))$$, 'Т8: черно-белый JPEG принят');
select lives_ok($$select public.eq_product_photo_set(pg_temp.pid(1, 'Форма'), pg_temp.i('max'))$$, 'Т8: сторона 1600 px принята');
create function pg_temp.bad(photo text, msg text, label text) returns text language sql as $$
  select throws_ok(format('select public.eq_product_photo_set(%L, %L)', pg_temp.pid(1, 'Форма'), photo), '22023', msg, 'Т8: ' || label) $$;
select pg_temp.bad(pg_temp.i('wide'), 'bad photo dimensions', 'сторона 1601 px');
select pg_temp.bad(null, 'bad photo', 'null');
select pg_temp.bad('', 'bad photo', 'пусто');
select pg_temp.bad('не base64!', 'bad photo', 'не base64');
select pg_temp.bad('data:image/jpeg;base64,' || pg_temp.i('clean'), 'bad photo', 'префикс data:');
select pg_temp.bad(left(pg_temp.i('clean'), 401), 'bad photo', 'неверная длина base64');
select pg_temp.bad(pg_temp.i('png'), 'bad photo', 'PNG');
select pg_temp.bad(pg_temp.i('cmyk'), 'bad photo', 'CMYK');
select pg_temp.bad(pg_temp.b('\xffd8ffe0'), 'bad photo', 'только сигнатура');
select pg_temp.bad(pg_temp.b('\xffd8ffd9'), 'bad photo', 'начало и конец без изображения');
select pg_temp.bad(pg_temp.b(substring(decode(pg_temp.i('clean'), 'base64') from 1 for 690)), 'bad photo', 'оборван в данных изображения');
select pg_temp.bad(pg_temp.b(substring(decode(pg_temp.i('clean'), 'base64') from 1 for 100)), 'bad photo', 'оборван в таблицах');
-- Каждая точка обрыва дает понятный отказ, а не внутреннюю ошибку базы
select pg_temp.as_pg();
create function pg_temp.cuts(src bytea) returns int language plpgsql as $$
declare n int := 0; begin
  for i in 0 .. length(src) - 1 loop
    begin perform public.eq_product_jpeg(substring(src from 1 for i)); n := n + 1;
    exception when sqlstate '22023' then null; end;
  end loop; return n; end $$;
select is(pg_temp.cuts(decode(pg_temp.i('clean'), 'base64')) + pg_temp.cuts(decode(pg_temp.i('prog'), 'base64')), 0, 'Т8: файл, оборванный в любом месте, отклонен с 22023');
select is(public.eq_product_jpeg(decode(pg_temp.i('prog'), 'base64')), decode(pg_temp.i('prog'), 'base64'), 'Т8: прогрессивный JPEG сохраняется без потерь');
select pg_temp.as_user(pg_temp.k(11));
-- 204800 байт проходят разбор, 204801 отклонен по размеру
create temp table big as select substring(decode(pg_temp.i('clean'), 'base64') from 1 for 707) as head;
select lives_ok(format('select public.eq_product_photo_set(%L, %L)', pg_temp.pid(1, 'Форма'), (select pg_temp.b(head || convert_to(repeat('a', 204800 - 709), 'UTF8') || '\xffd9'::bytea) from big)), 'Т8: ровно 204800 байт принято');
select pg_temp.bad((select pg_temp.b(head || convert_to(repeat('a', 204801 - 709), 'UTF8') || '\xffd9'::bytea) from big), 'photo too large', '204801 байт');
select pg_temp.bad(repeat('A', 4000000), 'photo too large', 'огромный файл отклонен до декодирования');

-- get: список ID
select throws_ok($$select * from public.eq_product_photos_get(null)$$, '22023', 'bad product list', 'get: null');
select throws_ok($$select * from public.eq_product_photos_get('{}')$$, '22023', 'bad product list', 'get: пусто');
select throws_ok($$select * from public.eq_product_photos_get(array[pg_temp.k(1), null])$$, '22023', 'bad product list', 'get: null внутри');
select throws_ok($$select * from public.eq_product_photos_get(array[pg_temp.k(1), pg_temp.k(1)])$$, '22023', 'bad product list', 'get: повтор');
select throws_ok($$select * from public.eq_product_photos_get((select array_agg(pg_temp.k(n)) from generate_series(1, 13) n))$$, '22023', 'bad product list', 'get: 13 ID');
select lives_ok($$select * from public.eq_product_photos_get((select array_agg(pg_temp.k(n)) from generate_series(1, 12) n))$$, 'get: 12 ID');

-- Т6: недействующий и несуществующий товар
select throws_ok($$select public.eq_product_photo_set(pg_temp.pid(1, 'Будущая'), pg_temp.i('clean'))$$, 'P0002', 'product not found', 'Т6: цена только в будущем');
select throws_ok($$select public.eq_product_photo_set(pg_temp.k(999), pg_temp.i('clean'))$$, 'P0002', 'product not found', 'Т6: нет такого товара');
select throws_ok($$select public.eq_product_photo_set(null, pg_temp.i('clean'))$$, 'P0002', 'product not found', 'Т6: null вместо товара');
select throws_ok($$select public.eq_product_photo_remove(pg_temp.k(999))$$, 'P0002', 'product not found', 'Т6: удаление у несуществующего товара');

-- Т5: чужой клуб
select throws_ok($$select public.eq_product_photo_set(pg_temp.pid(2, 'Шапка'), pg_temp.i('clean'))$$, 'P0002', 'product not found', '[public.eq_product_photo_set(uuid,text)] cross-club');
select pg_temp.as_user(pg_temp.k(12));
select is((select jsonb_agg(jsonb_build_array(product_id, kit, photo_version)) from public.eq_product_list()), jsonb_build_array(jsonb_build_array(pg_temp.pid(2, 'Шапка'), 'Шапка', null)), '[public.eq_product_list()] cross-club');
select is((select count(*)::int from public.eq_product_photos_get(array[pg_temp.pid(1, 'Шапка'), pg_temp.pid(1, 'Форма')])), 0, '[public.eq_product_photos_get(uuid[])] cross-club');
select throws_ok($$select public.eq_product_photo_remove(pg_temp.pid(1, 'Шапка'))$$, 'P0002', 'product not found', '[public.eq_product_photo_remove(uuid)] cross-club');
select pg_temp.as_pg();
select is((select count(*)::int from equipment_product_photos where club_id = pg_temp.k(1)), 2, 'Т5: после чужих попыток оба фото на месте');

-- Т4: чтение семьей
select pg_temp.as_user(pg_temp.k(13));
select is((select photo from public.eq_product_photos_get(array[pg_temp.pid(1, 'Шапка'), pg_temp.pid(2, 'Шапка')])), pg_temp.i('prog'), 'Т4: родитель видит фото товара своего клуба');
select is((select count(*)::int from public.eq_product_list()), 3, 'Т4: родитель видит список');
select pg_temp.as_user(pg_temp.k(17));
select is((select count(*)::int from public.eq_product_photos_get(array[pg_temp.pid(1, 'Шапка')])), 0, 'Т5: родитель другого клуба фото не получает');
create function pg_temp.denied(n int, w boolean, r boolean, label text) returns setof text language plpgsql as $$
begin
  perform pg_temp.as_user(pg_temp.k(n));
  if r then
    return next throws_ok('select * from public.eq_product_list()', '42501', 'forbidden', label || ': список');
    return next throws_ok('select * from public.eq_product_photos_get(array[pg_temp.pid(1, ''Шапка'')])', '42501', 'forbidden', label || ': фото');
  end if;
  if w then
    return next throws_ok('select public.eq_product_photo_set(pg_temp.pid(1, ''Шапка''), pg_temp.i(''clean''))', '42501', 'forbidden', label || ': загрузка');
    return next throws_ok('select public.eq_product_photo_remove(pg_temp.pid(1, ''Шапка''))', '42501', 'forbidden', label || ': удаление');
  end if;
end $$;
select pg_temp.denied(13, true, false, 'Т3: родитель');
select pg_temp.denied(14, true, true, 'Т4: родитель с отозванным согласием');
select pg_temp.denied(15, true, true, 'Т4: родитель без детей');
select pg_temp.denied(16, true, true, 'Т4: ребенок только в другом клубе');
select pg_temp.denied(18, true, true, 'Т4: тренер');
select pg_temp.denied(19, true, true, 'Т4: ребенок');
select pg_temp.denied(20, true, true, 'Т3: админ без клуба в профиле');
select pg_temp.denied(21, true, true, 'Т4: родитель без клуба в профиле');
select pg_temp.denied(998, true, true, 'Т4: неизвестный пользователь');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok('select * from public.eq_product_list()', '42501', 'forbidden', 'без входа: список');
select throws_ok($$select public.eq_product_photo_set(pg_temp.pid(1, 'Шапка'), pg_temp.i('clean'))$$, '42501', 'forbidden', 'без входа: загрузка');
select pg_temp.as_user(pg_temp.k(11));
select throws_ok('select * from public.equipment_product_photos', '42501', null, '[public.equipment_product_photos] rls');
select throws_ok('delete from public.equipment_product_photos', '42501', null, 'прямое удаление из таблицы закрыто и администратору');
select set_config('role', 'anon', true);
select throws_ok('select * from public.eq_product_list()', '42501', null, 'anon не вызывает функции');
select pg_temp.as_pg();
select throws_ok($$insert into equipment_product_photos (product_id, club_id, image, version) values (pg_temp.pid(1, ' Шапка '), pg_temp.k(2), '\xffd8ffd9', 'x')$$, '23503', null, '[public.equipment_product_photos] constraint');

-- Подмена через временные таблицы не действует
create temp table users (id uuid, club_id uuid, is_admin boolean);
insert into pg_temp.users values (pg_temp.k(15), pg_temp.k(1), true);
create temp table equipment_product_photos (product_id uuid, club_id uuid, image bytea, version text);
grant select on pg_temp.users, pg_temp.equipment_product_photos to authenticated;
select pg_temp.denied(15, true, true, 'подмена users в pg_temp');
select pg_temp.as_pg();
drop table pg_temp.users;
drop table pg_temp.equipment_product_photos;

-- Удаление и Т9
select pg_temp.as_user(pg_temp.k(11));
select is(public.eq_product_photo_remove(pg_temp.pid(1, 'Форма')), true, '[public.eq_product_photo_remove(uuid)] direct');
select is(public.eq_product_photo_remove(pg_temp.pid(1, 'Форма')), false, 'повторное удаление: false');
select is((select photo_version from public.eq_product_list() where kit = 'Форма'), null, 'после удаления версии нет');
select pg_temp.as_pg();
select is((select string_agg(action, ',' order by id) from audit_log where entity = 'equipment_product_photo' and entity_id = pg_temp.pid(1, 'Шапка')), 'eq_product_photo_set,eq_product_photo_set', 'Т9: загрузка и замена в журнале, повтор и отказы нет');
select ok((select before->>'version' = (select v from res where k = 'v1') and after->>'version' = (select v from res where k = 'v2') and (after->>'size_bytes')::int = 610 and actor_id = pg_temp.k(11)
  from audit_log where entity_id = pg_temp.pid(1, 'Шапка') and entity = 'equipment_product_photo' order by id desc limit 1), 'Т9: в записи автор, прежняя и новая версия, размер');
select is((select count(*)::int from audit_log where entity_id = pg_temp.pid(1, 'Форма') and action = 'eq_product_photo_remove'), 1, 'Т9: одно удаление, одна запись');
select ok((select max(length(coalesce(before::text, '') || coalesce(after::text, ''))) < 400 from audit_log where entity = 'equipment_product_photo'), 'Т9: байтов фото в журнале нет');

-- Т11: каталог, размеры и заказы не изменились; сохранение цены работает как раньше и фото не трогает
select is(pg_temp.legacy(), (select v from res where k = 'legacy'), 'Т11: каталог, размеры, заказы и ID товаров не изменились');
select pg_temp.as_user(pg_temp.k(11));
select lives_ok($$select public.eq_catalog_save('Шапка', 27, '2026-03-01')$$, 'Т11: новая цена сохраняется');
select is((select product_id::text || photo_version from public.eq_product_list() where kit = 'Шапка'), pg_temp.pid(1, 'Шапка')::text || (select v from res where k = 'v2'), 'Т11: после смены цены ID и фото те же');

-- Т7: удаленная позиция
select pg_temp.as_pg();
delete from equipment_catalog where club_id = pg_temp.k(1) and kit = 'Шапка' and valid_from < '2026-03-01';
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from equipment_product_photos where product_id = pg_temp.pid(1, 'Шапка')), 1, 'Т7: осталась одна цена, фото на месте');
delete from equipment_catalog where club_id = pg_temp.k(1) and kit = 'Шапка';
insert into equipment_catalog (club_id, kit, price, valid_from) values (pg_temp.k(1), 'Шапка', 28, '2026-03-01');
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from equipment_product_photos where product_id = pg_temp.pid(1, 'Шапка')), 1, 'Т7: удаление и вставка цены в одной транзакции фото не трогает');
delete from equipment_catalog where club_id = pg_temp.k(1) and kit = 'Шапка';
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from equipment_product_photos where product_id = pg_temp.pid(1, 'Шапка')), 0, 'Т7: цен не осталось, фото удалено');
select is((select action from audit_log where entity = 'equipment_product_photo' and entity_id = pg_temp.pid(1, 'Шапка') order by id desc limit 1), 'eq_product_photo_remove', 'Т7: удаление записано в журнал');
select pg_temp.as_user(pg_temp.k(11));
select throws_ok($$select public.eq_product_photo_set(pg_temp.pid(1, 'Шапка'), pg_temp.i('clean'))$$, 'P0002', 'product not found', 'Т7: удаленной позиции фото не загрузить');
select lives_ok($$select public.eq_catalog_save('Шапка', 29, '2026-03-01')$$, 'Т7: позиция создана заново');
select is((select photo_version from public.eq_product_list() where kit = 'Шапка'), null, 'Т7: старого фото у нее нет');
select lives_ok($$select public.eq_product_photo_set(pg_temp.pid(1, 'Форма'), pg_temp.i('clean'))$$, 'фото перед прямой правкой названия');
select pg_temp.as_pg();
update equipment_catalog set kit = 'Форма новая' where club_id = pg_temp.k(1) and kit = 'Форма';
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from equipment_product_photos where club_id = pg_temp.k(1)), 0, 'Т7: прямая правка названия в базе не оставляет фото у исчезнувшей позиции');

select * from finish();
rollback;
