-- pgTAP: revoke_consent (#889) не читает и не пишет объекты из pg_temp.
-- Подмена public.player_guardians/link_requests/audit_log и helper-функций не должна влиять на отзыв.
-- pg_temp.player_guardians намеренно пуста: обращение к ней по неквалифицированному имени
-- сломает отзыв, а не совпадёт с данными public.player_guardians.
begin;
create extension if not exists pgtap;
select plan(10);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

insert into clubs (id, name) values (tx(1), 'Клуб shadow #889');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'Группа shadow #889');
insert into users (id, telegram_id, display_name, is_admin, club_id)
  values (tx(21), 88936, 'Родитель shadow', false, tx(1));
insert into players (id, club_id, group_id, full_name) values (tx(31), tx(1), tx(2), 'Ребёнок shadow');
insert into club_settings (club_id, key, scope, value) values (tx(1), 'consent.mode', '', 'all');
insert into consent_doc_versions (id, consent_type, version, effective_from, coach_contacts)
  values (tx(51), 'data_processing', 'shadow-889-dp', now(), true);
insert into consent_versions (version, active) values ('shadow-ok-v1', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
  values (tx(31), tx(21), 'shadow-ok-v1', now());
select as_user(tx(21));
select accept_consent(tx(31), 'data_processing', tx(51));
reset role;
insert into link_requests (user_id, player_id, status, consent_version)
  values (tx(21), tx(31), 'approved', 'shadow-ok-v1');

-- ACL: PUBLIC и anon не должны выполнять функцию, authenticated — должна.
select ok(
  not exists (
    select 1 from pg_proc p,
      aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'public.revoke_consent(uuid)'::regprocedure
      and a.grantee = 0 and a.privilege_type = 'EXECUTE'
  ),
  'revoke_consent: PUBLIC не имеет EXECUTE'
);
select ok(
  has_function_privilege('authenticated', 'public.revoke_consent(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.revoke_consent(uuid)', 'execute'),
  'revoke_consent: EXECUTE только у authenticated, не у anon'
);
select ok(
  (select p.proconfig @> array['search_path=""'] from pg_proc p
    where p.oid = 'public.revoke_consent(uuid)'::regprocedure),
  'revoke_consent: search_path пустой'
);

-- Временные объекты с теми же именами, что и доверенные public-объекты.
-- player_guardians оставляем пустой: функция должна читать public.player_guardians,
-- иначе проверка связи не найдёт и отзыв завершится ошибкой.
create temp table player_guardians (
  player_id uuid,
  user_id uuid,
  consent_revoked_at timestamptz
);
create temp table link_requests (
  user_id uuid,
  player_id uuid
);
insert into pg_temp.link_requests (user_id, player_id) values (tx(21), tx(31));
create temp table audit_log (
  actor_id uuid,
  action text,
  entity text,
  entity_id uuid,
  after jsonb
);
create function pg_temp.current_user_id() returns uuid language sql stable
  as $$ select '00000000-0000-0000-0000-000000000063'::uuid $$;
-- Противоположно настоящей функции: если бы функция разрешалась через pg_temp,
-- revoke_consent ушёл бы в legacy-ветку и проверки ниже покраснели бы.
create function pg_temp.consent_new_model_for(parent uuid, player uuid) returns boolean language sql stable
  as $$ select false $$;
create function pg_temp.revoke_parent_consent(p uuid, t text) returns jsonb language sql
  as $$ select '{"changed": false}'::jsonb $$;

select as_user(tx(21));
select lives_ok($$select public.revoke_consent(tx(31))$$, 'отзыв проходит при подменённых pg_temp-объектах');
reset role;

select is(
  (select count(*)::int from public.parental_consent_events
    where parent_user_id = tx(21) and player_id = tx(31)
      and consent_type = 'data_processing' and event = 'revoked'),
  1,
  'отзыв записан в public.parental_consent_events'
);
select is(
  (select count(*)::int from public.audit_log
    where actor_id = tx(21) and action = 'revoke_consent' and entity_id = tx(31)),
  1,
  'аудит записан в public.audit_log'
);
select is(
  (select count(*)::int from public.link_requests where user_id = tx(21) and player_id = tx(31)),
  0,
  'удалён запрос в public.link_requests'
);
select is((select count(*)::int from pg_temp.audit_log), 0, 'pg_temp.audit_log не использован');
select is((select count(*)::int from pg_temp.link_requests), 1, 'pg_temp.link_requests не использован');
select is(
  (select consent_revoked_at from public.player_guardians
    where player_id = tx(31) and user_id = tx(21)),
  null,
  'новая модель не трогает legacy-поле public.player_guardians.consent_revoked_at'
);

select * from finish();
rollback;
