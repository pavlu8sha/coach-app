-- Checked 0351 apply; pinned source db/migrations/0351_service_waive.sql SHA256 dc182e0153bc4c45e6366de3521888f7565e1125ea58cfab9cc8de1548f8b00f. Do not run in fragments.
begin;
set local lock_timeout = '4s';
set local statement_timeout = '45s';
set local search_path = public, pg_temp;

-- Session-local snapshots only; no user rows are read by this gate.
create temporary table waive0351_before on commit drop as
select w.*, p.oid, p.proowner, p.prosecdef, p.provolatile, p.proparallel, p.proisstrict, p.proconfig,
       pg_get_function_result(p.oid) as output_type,
       encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex') as src_sha,
       (select jsonb_agg(jsonb_build_array(a.grantee, a.privilege_type, a.is_grantable)
                        order by a.grantee, a.privilege_type, a.is_grantable)
        from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a) as grants
from (values
  ('public.booking_board()', true, false, '0103282ef328d3ebb18aeb32e26074e80f9b08fa210d2b90e1db4c8d9bdf5ac1', '3c5e2baaefb96eb0367d2f27a49d1ae9e83f77738b8c4910fc752b113e65c891'),
  ('public.booking_cancel(text,uuid,uuid)', true, false, 'f245433e5a0957212e0bb176f8fe5851126b558c777cae4d9487ed8f27c2ab5b', '8d47465558d5ab1f1656288b79e321fbd16c6ed3f95a135dd85ccea1a59bfdca'),
  ('public.extra_cancel_session(uuid,text)', true, false, 'bf191cbbf8b85195c1d0c91129a382f7b3171949c27dc069f947d9b9ebfc11fd', '4572c28311806400cf9331fe24c7cb72ce911ccf06231d44214d85419452a762'),
  ('public.extra_set_paid(uuid,uuid,boolean,text,numeric,date)', true, false, 'a436f00be2eb9b4316a85d0a6bd203c83cc1dfd95fd59a5b1e81ed768aa0c7d1', 'ebf41ddfee1be9701698064699124b85b3e86376a2b2c3cf095a39e65640cf49'),
  ('public.own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)', true, false, 'ad6624447347c1b1387a51651b317c875f2b3e99adc64c6474022eeee244b3c3', '90c5b287b593e57e31975d71659db00f8dcb231a96d392baa8ee56a8ee2b4fd7'),
  ('public.parent_dues()', true, false, 'a70ebbd958d14d0d8253128d396a48a274f5dd4fdc6cd1452fe1d3f8cb93363d', '6d01945ee043582d652fd6167c8fdbb343c39192ffce16ce9272688524b7af40'),
  ('public.parent_dues_with_payment_status()', true, false, '39f3da009eea993707a3bb34757b11ee328419aeae816c1b0c365e3feec02059', 'd64f191d6b9308a00f48a177bb1dd1cd9cdcda40e64239112380c18b61d00039'),
  ('public.player_visit_month(uuid,date)', true, false, 'd0d85b0b2f8d846b7de3c1642c724c353fdf847e661d36c7bdd54187a457cdc5', '9e01f625295c5e407084b66555d54c70830063f71f52fda06c6a377b2fb7785e'),
  ('public.create_subscription_month(date)', false, true, null, null),
  ('public.subscription_month_auto(date)', false, true, null, null),
  ('public.subscription_month_missing(date)', false, true, null, null),
  ('public.debtors(date)', false, true, null, null),
  ('public.parent_debts()', false, true, null, null),
  ('public.club_dues()', false, true, null, null),
  ('public.own_visits_backfill(uuid)', false, true, null, null),
  ('public.attendance_own_visit_sync()', false, true, null, null),
  ('public.debt_reminder_plan(uuid,date)', false, true, null, null),
  ('public.attention_debt_summary()', false, false, null, null),
  ('public.has_location_admin()', false, false, null, null),
  ('public.my_locations()', false, false, null, null),
  ('public.my_children()', false, false, null, null),
  ('public.my_tournaments()', false, false, null, null)
) as w(sig, writes_function, sub_flag, old_sha, new_sha)
left join pg_proc p on p.oid = to_regprocedure(w.sig);
do $guard0351$
declare bad text;
begin
  select string_agg(sig, ', ' order by sig) into bad
  from pg_temp.waive0351_before b
  where b.oid is null
     or (b.writes_function and (
         b.src_sha is distinct from b.old_sha or not b.prosecdef
         or b.proconfig is distinct from array[case when false or b.sig in
            ('public.parent_dues_with_payment_status()', 'public.player_visit_month(uuid,date)')
            then 'search_path=public, pg_temp' else 'search_path=public' end]
         or not has_function_privilege('authenticated', b.oid, 'EXECUTE')
         or has_function_privilege('anon', b.oid, 'EXECUTE')
         or exists (select 1 from jsonb_array_elements(b.grants) g where g->>0 = '0')
         or (b.sig = 'public.parent_dues_with_payment_status()' and pg_get_userbyid(b.proowner) <> current_user)))
     or (b.sub_flag and not exists (select from pg_proc p where p.oid = b.oid and position('has_subscription' in p.prosrc) > 0))
     or (b.sig = 'public.attention_debt_summary()' and (b.prosecdef or not exists (
           select from pg_proc p where p.oid = b.oid and position('public.club_dues()' in p.prosrc) > 0)));
  if bad is not null then
    raise exception '0351: required RPC contract differs: %', bad using errcode = '55000';
  end if;
  if not exists (select from information_schema.columns
                 where table_schema = 'public' and table_name = 'groups' and column_name = 'has_subscription'
                   and data_type = 'boolean' and is_nullable = 'YES' and column_default is null) then
    raise exception '0351: required 0349 group flag is not installed' using errcode = '55000';
  end if;
end $guard0351$;

lock table public.extra_bookings, public.own_visits in access exclusive mode;

do $status0351$
declare n_cols integer;
begin
  select count(*) into n_cols
  from information_schema.columns
  where table_schema = 'public' and table_name in ('extra_bookings', 'own_visits')
    and column_name in ('waived_reason', 'waived_comment', 'waived_by', 'waived_at');
  if n_cols <> 0 then
    raise exception '0351: waiver columns do not match the expected rollout stage' using errcode = '55000';
  end if;
  if exists (select from (values
      ('public.service_waive_args_ok(text,text)', '517c99e109534c1a720662def6f3fab370f7f9ee6445f706d0a6df8985a6cd98'),
      ('public.extra_waive(uuid,uuid,text,text)', 'dc0769b304456f2384fc87f1d7f9fb5ea6b474edff15c05b9f089c59e3c4ffe7'),
      ('public.own_visit_waive(uuid,uuid,text,text)', '1a3bfa94a201745c0aff4d6b2e2eecc648d866784b5f6f07055cec19be3f367d'),
      ('public.service_waive_state(text,uuid[],boolean,boolean)', 'd542fcdc07b790eb099fe6e95e6442df6cf425509fe8d129aa8c4d781aef520a')
    ) w(sig, src_sha) where to_regprocedure(w.sig) is not null) then
    raise exception '0351: unexpected existing waiver functions' using errcode = '55000';
  end if;
  if exists (select from pg_constraint where conname in ('extra_bookings_waived_check', 'own_visits_waived_check',
         'extra_bookings_waived_by_fkey', 'own_visits_waived_by_fkey')
       and conrelid in ('public.extra_bookings'::regclass, 'public.own_visits'::regclass))
     or to_regclass('owner_private.extra_waivers') is not null
     or to_regclass('owner_private.own_visit_waivers') is not null
     or to_regclass('owner_private.service_waiver_audit') is not null then
    raise exception '0351: unexpected pre-existing waiver objects' using errcode = '55000';
  end if;
end $status0351$;

-- 0351 (#723): закрытие без оплаты доп. тренировки и визита за плату. Условия приёмки: docs/SERVICE_WAIVE_723_ACCEPTANCE.md.
-- Решение владельца 19.11.2026 (вариант B): обязательство закрывается без денег по основанию «Бесплатное посещение по решению клуба»
-- (club_free) или «Индивидуальное освобождение от оплаты» (individual, причина обязательна). Это не платёж: service_payments, касса и доходы не меняются.
--  * extra_bookings, own_visits: поля waived_reason, waived_comment, waived_by, waived_at и ограничение согласованности
--    (закрытая запись: paid = true, paid_amount = 0, method = null). Прежние записи не меняются (их список: db/ops/readonly-723-zero-paid.sql).
--  * Новые extra_waive (админ или админ локации тренировки) и own_visit_waive (только админ), запись в audit_log; повтор ничего не меняет.
--  * extra_set_paid, own_visit_set_paid: оплата нулём при ненулевой цене отклоняется (bad amount); отмена оплаты у закрытой записи снимает закрытие без сторно.
--  * parent_dues, parent_dues_with_payment_status (+ колонка waived): долг закрытой записи 0. player_visit_month: ключ waived.
--  * booking_cancel, extra_cancel_session: закрытая без оплаты запись уходит в отмены со статусом cancelled и суммой 0. booking_board: ключ waived у своих записей.
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0323: extra_set_paid 0085, own_visit_set_paid 0200,
-- parent_dues 0292, parent_dues_with_payment_status 0305, player_visit_month 0229, booking_cancel 0174, extra_cancel_session 0196, booking_board 0173)
-- и изменены только перечисленным выше; search_path всех пересоздаваемых функций: public, pg_temp. Урок 2026-11-11: перед слиянием обновить ветку с master
-- и пересобрать тела, если эти функции менялись после.
-- Откат: db/ops/rollback-0351-service-waive.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.

-- 1. Поля закрытия без оплаты
alter table extra_bookings add column if not exists waived_reason text;
alter table extra_bookings add column if not exists waived_comment text;
alter table extra_bookings add column if not exists waived_by uuid references users(id);
alter table extra_bookings add column if not exists waived_at timestamptz;
alter table extra_bookings drop constraint if exists extra_bookings_waived_check;
alter table extra_bookings add constraint extra_bookings_waived_check check (
  (waived_reason is null and waived_comment is null and waived_by is null and waived_at is null)
  or (waived_reason in ('club_free', 'individual') and waived_at is not null and paid and paid_amount = 0 and method is null
      and (waived_reason <> 'individual' or length(trim(coalesce(waived_comment, ''))) > 0)
      and length(coalesce(waived_comment, '')) <= 500));

alter table own_visits add column if not exists waived_reason text;
alter table own_visits add column if not exists waived_comment text;
alter table own_visits add column if not exists waived_by uuid references users(id);
alter table own_visits add column if not exists waived_at timestamptz;
alter table own_visits drop constraint if exists own_visits_waived_check;
alter table own_visits add constraint own_visits_waived_check check (
  (waived_reason is null and waived_comment is null and waived_by is null and waived_at is null)
  or (waived_reason in ('club_free', 'individual') and waived_at is not null and paid and paid_amount = 0 and method is null
      and (waived_reason <> 'individual' or length(trim(coalesce(waived_comment, ''))) > 0)
      and length(coalesce(waived_comment, '')) <= 500));

-- Atomic operations bundle only: install with 0351 payload in the same transaction.
-- Old PostgREST projections still resolve, but raw exemption details live only in owner_private.
alter table public.extra_bookings drop constraint extra_bookings_waived_check;
alter table public.extra_bookings add constraint extra_bookings_waived_check check (
  waived_reason is null and waived_comment is null and waived_by is null and waived_at is null);
alter table public.own_visits drop constraint own_visits_waived_check;
alter table public.own_visits add constraint own_visits_waived_check check (
  waived_reason is null and waived_comment is null and waived_by is null and waived_at is null);

create table owner_private.extra_waivers (
  session_id uuid not null,
  player_id uuid not null,
  reason text not null check (reason in ('club_free', 'individual')),
  note text,
  actor_id uuid not null references public.users(id),
  waived_at timestamptz not null default statement_timestamp(),
  primary key (session_id, player_id),
  foreign key (session_id, player_id) references public.extra_bookings(session_id, player_id) on delete restrict,
  check (length(coalesce(note, '')) <= 500 and (reason <> 'individual' or length(trim(coalesce(note, ''))) > 0))
);
create table owner_private.own_visit_waivers (
  session_id uuid not null,
  player_id uuid not null,
  reason text not null check (reason in ('club_free', 'individual')),
  note text,
  actor_id uuid not null references public.users(id),
  waived_at timestamptz not null default statement_timestamp(),
  primary key (session_id, player_id),
  foreign key (session_id, player_id) references public.own_visits(session_id, player_id) on delete restrict,
  check (length(coalesce(note, '')) <= 500 and (reason <> 'individual' or length(trim(coalesce(note, ''))) > 0))
);
create table owner_private.service_waiver_audit (
  event_id bigint primary key references public.audit_log(id) on delete restrict,
  detail jsonb not null
);
alter table owner_private.extra_waivers enable row level security;
alter table owner_private.own_visit_waivers enable row level security;
alter table owner_private.service_waiver_audit enable row level security;
revoke all on owner_private.extra_waivers, owner_private.own_visit_waivers, owner_private.service_waiver_audit
  from public, anon, authenticated, service_role;

-- Keep existing audit access; scope only the two new audit actions to the originating club.
create policy audit_service_waiver_club on public.audit_log
  as restrictive for select to authenticated using (
    action not in ('service_waive', 'service_waive_undo')
    or coalesce(after->>'club_id', before->>'club_id') = public.club_event_current_club()::text
  );

create function owner_private.log_service_waiver(
    p_club uuid, p_table text, p_session uuid, p_player uuid, p_apply boolean, p_amount numeric,
    p_reason text, p_note text, p_actor uuid, p_when timestamptz)
returns void language plpgsql set search_path = '' as $$
declare evt bigint;
begin
  insert into public.audit_log(actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), case when p_apply then 'service_waive' else 'service_waive_undo' end, p_table, p_session,
    case when not p_apply then jsonb_build_object('player_id', p_player, 'club_id', p_club, 'amount', p_amount) end,
    case when p_apply then jsonb_build_object('player_id', p_player, 'club_id', p_club, 'amount', p_amount) end)
  returning id into evt;
  insert into owner_private.service_waiver_audit(event_id, detail)
  values (evt, jsonb_build_object('reason', p_reason, 'comment', p_note, 'by', p_actor, 'at', p_when));
end $$;
revoke execute on function owner_private.log_service_waiver(uuid,text,uuid,uuid,boolean,numeric,text,text,uuid,timestamptz)
  from public, anon, authenticated, service_role;

-- Existing direct table grants can't reopen an active waiver. Controlled undo first
-- removes the private row under the parent booking lock, then updates the payment flags and audits.
create function owner_private.keep_active_waiver_paid()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.paid is true and new.paid_amount is not distinct from 0::numeric and new.method is null then return new; end if;
  if (tg_table_name = 'extra_bookings' and
        exists (select from owner_private.extra_waivers w where w.session_id = old.session_id and w.player_id = old.player_id))
     or (tg_table_name = 'own_visits' and
        exists (select from owner_private.own_visit_waivers w where w.session_id = old.session_id and w.player_id = old.player_id))
  then
     raise exception 'active waiver must be reopened by the service workflow' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function owner_private.keep_active_waiver_paid() from public, anon, authenticated, service_role;
create trigger extra_keep_active_waiver before update of paid, paid_amount, method on public.extra_bookings
  for each row execute function owner_private.keep_active_waiver_paid();
create trigger own_visit_keep_active_waiver before update of paid, paid_amount, method on public.own_visits
  for each row execute function owner_private.keep_active_waiver_paid();

create function public.service_waive_state(p_kind text, p_session_ids uuid[], p_include_details boolean default false, p_include_payments boolean default true)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; club uuid := public.club_event_current_club(); admin boolean := public.is_admin();
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(cardinality(p_session_ids), 0) > (case when coalesce(p_include_payments, true) then 60 else 1000 end) then
    raise exception 'too many sessions' using errcode = '22023';
  end if;
  if p_kind = 'extra' then
    if not (admin or public.has_location_admin()) or club is null then raise exception 'forbidden' using errcode = '42501'; end if;
    with allowed as (
      select e.id, (e.cancelled_at is null) manageable
        from public.extra_sessions e
       where e.id = any(p_session_ids) and e.club_id = club
         and (admin or public.is_location_admin(e.place))
    ), rows as (
      select jsonb_build_object('session_id', w.session_id, 'player_id', w.player_id)
             || case when p_include_details then
                  jsonb_build_object('waived_reason', w.reason, 'waived_comment', w.note, 'waived_at', w.waived_at,
                                     'waiver', jsonb_build_object('display_name', u.display_name))
                else '{}'::jsonb end as item
        from owner_private.extra_waivers w join allowed a on a.id = w.session_id
        join public.players pl on pl.id = w.player_id and pl.club_id = club
        left join public.users u on u.id = w.actor_id
    ), payments as (
      select b.session_id, b.player_id, b.paid, b.paid_amount, b.method
        from public.extra_bookings b join allowed a on a.id = b.session_id
        join public.players pl on pl.id = b.player_id and pl.club_id = club
       where coalesce(p_include_payments, true)
    )
    select jsonb_build_object(
      'readable', coalesce((select jsonb_agg(id order by id) from allowed), '[]'::jsonb),
      'manageable', coalesce((select jsonb_agg(id order by id) from allowed where manageable), '[]'::jsonb),
      'rows', coalesce((select jsonb_agg(item order by item->>'session_id', item->>'player_id') from rows), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(to_jsonb(payments) order by session_id, player_id) from payments), '[]'::jsonb))
    into r;
  elsif p_kind = 'own_visit' then
    if not (admin or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
    with allowed as (
      select s.id, g.club_id, coalesce(admin and g.club_id = club, false) manageable
        from public.sessions s join public.groups g on g.id = s.group_id
       where s.id = any(p_session_ids)
         and ((admin and g.club_id = club) or public.is_coach_of_club(g.club_id))
    ), rows as (
      select jsonb_build_object('session_id', w.session_id, 'player_id', w.player_id)
             || case when p_include_details and a.manageable then
                  jsonb_build_object('waived_reason', w.reason, 'waived_comment', w.note, 'waived_at', w.waived_at,
                                     'waiver', jsonb_build_object('display_name', u.display_name))
                else '{}'::jsonb end as item
        from owner_private.own_visit_waivers w join allowed a on a.id = w.session_id
        join public.players pl on pl.id = w.player_id and pl.club_id = a.club_id
        left join public.users u on u.id = w.actor_id
    ), payments as (
      select b.session_id, b.player_id, b.paid, b.paid_amount, b.method
        from public.own_visits b join allowed a on a.id = b.session_id
        join public.players pl on pl.id = b.player_id and pl.club_id = a.club_id
       where coalesce(p_include_payments, true)
    )
    select jsonb_build_object(
      'readable', coalesce((select jsonb_agg(id order by id) from allowed), '[]'::jsonb),
      'manageable', coalesce((select jsonb_agg(id order by id) from allowed where manageable), '[]'::jsonb),
      'rows', coalesce((select jsonb_agg(item order by item->>'session_id', item->>'player_id') from rows), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(to_jsonb(payments) order by session_id, player_id) from payments), '[]'::jsonb))
    into r;
  else
    raise exception 'bad kind' using errcode = '22023';
  end if;
  return r;
end $$;
revoke execute on function public.service_waive_state(text,uuid[],boolean,boolean) from public, anon, service_role;
grant execute on function public.service_waive_state(text,uuid[],boolean,boolean) to authenticated;

-- 2. Проверка основания и причины (служебная, authenticated недоступна)
create or replace function public.service_waive_args_ok(reason text, cmt text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if reason is null or reason not in ('club_free', 'individual') then raise exception 'bad reason' using errcode = '22023'; end if;
  if reason = 'individual' and length(trim(coalesce(cmt, ''))) = 0 then raise exception 'comment required' using errcode = '22023'; end if;
  if length(trim(coalesce(cmt, ''))) > 500 then raise exception 'comment too long' using errcode = '22023'; end if;
  return nullif(trim(coalesce(cmt, '')), '');
end $$;
revoke execute on function public.service_waive_args_ok(text, text) from public, anon, authenticated;

-- 3. Доп. тренировка: закрыть без оплаты (админ или админ локации этой тренировки, только свой клуб)
create or replace function public.extra_waive(s uuid, p uuid, reason text, cmt text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare ses public.extra_sessions; b public.extra_bookings; c text;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.service_waive_args_ok(reason, cmt);
  select * into ses from public.extra_sessions where id = s;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if ses.club_id is distinct from public.club_event_current_club() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not public.is_admin() and not public.is_location_admin(ses.place) then raise exception 'forbidden' using errcode = '42501'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '22023'; end if;
  select * into b from public.extra_bookings where session_id = s and player_id = p for update;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
    if ses.club_id is null or ses.club_id is distinct from public.club_event_current_club()
       or not exists (select from public.players pl where pl.id = p and pl.club_id = ses.club_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  if exists (select from owner_private.extra_waivers w where w.session_id = s and w.player_id = p) then return; end if;
  if b.paid then raise exception 'already paid' using errcode = '22023'; end if;
  if ses.amount <= 0 then raise exception 'nothing to waive' using errcode = '22023'; end if;
  update public.extra_bookings set paid = true, paid_amount = 0, method = null
   where session_id = s and player_id = p;
  insert into owner_private.extra_waivers (session_id, player_id, reason, note, actor_id)
  values (s, p, reason, c, public.current_user_id());
  perform owner_private.log_service_waiver(ses.club_id, 'extra_bookings', s, p, true, ses.amount,
                                           reason, c, public.current_user_id(), statement_timestamp());
end $$;
revoke execute on function public.extra_waive(uuid, uuid, text, text) from public, anon;
grant execute on function public.extra_waive(uuid, uuid, text, text) to authenticated;

-- 4. Визит за плату: закрыть без оплаты (только администратор своего клуба)
create or replace function public.own_visit_waive(s uuid, p uuid, reason text, cmt text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare g public.own_visits; c text;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.service_waive_args_ok(reason, cmt);
  if not exists (select 1 from public.players pl where pl.id = p and pl.club_id = public.club_event_current_club()) then
    if exists (select 1 from public.players pl where pl.id = p) then raise exception 'forbidden' using errcode = '42501'; end if;
    raise exception 'visit not found' using errcode = 'P0002';
  end if;
  select * into g from public.own_visits where session_id = s and player_id = p for update;
  if not found then raise exception 'visit not found' using errcode = 'P0002'; end if;
    if not exists (select from public.sessions ss join public.groups gr on gr.id = ss.group_id
                   join public.players pl on pl.id = p and pl.club_id = gr.club_id
                   where ss.id = s and gr.club_id = public.club_event_current_club()) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  if exists (select from owner_private.own_visit_waivers w where w.session_id = s and w.player_id = p) then return; end if;
  if g.paid then raise exception 'already paid' using errcode = '22023'; end if;
  if g.amount <= 0 then raise exception 'nothing to waive' using errcode = '22023'; end if;
  update public.own_visits set paid = true, paid_amount = 0, method = null
   where session_id = s and player_id = p;
  insert into owner_private.own_visit_waivers (session_id, player_id, reason, note, actor_id)
  values (s, p, reason, c, public.current_user_id());
  perform owner_private.log_service_waiver(public.club_event_current_club(), 'own_visits', s, p, true, g.amount,
                                           reason, c, public.current_user_id(), statement_timestamp());
end $$;
revoke execute on function public.own_visit_waive(uuid, uuid, text, text) from public, anon;
grant execute on function public.own_visit_waive(uuid, uuid, text, text) to authenticated;

-- 5. Оплата и снятие закрытия
CREATE OR REPLACE FUNCTION public.extra_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, amt numeric DEFAULT NULL::numeric, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ses extra_sessions; b extra_bookings; orig service_payments; got numeric; w owner_private.extra_waivers;
begin
  if not (is_admin() or has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s;
  select * into b from extra_bookings where session_id = s and player_id = p for update;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if not is_admin() and not is_location_admin(ses.place) then raise exception 'forbidden' using errcode = '42501'; end if;
  if is_paid then
    if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    if b.paid then return; end if;
    perform service_method_ok(mth);
    got := coalesce(amt, ses.amount);
    -- 0351 (#723): ноль при ненулевой цене не оплата; закрыть без денег можно только extra_waive с основанием
    if got = 0 and ses.amount > 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    update extra_bookings set paid = true, paid_amount = got, method = trim(mth) where session_id = s and player_id = p;
    if got <> 0 then perform service_payment_add('extra', s, p, got, d, mth); end if;
  else
    if not b.paid then return; end if;
    -- 0351 (#723): снятие закрытия без оплаты: денег не было, сторно в журнал не пишется
    -- service_waive_undo: preserve the prior payment contract for non-waived records.
    select * into w from owner_private.extra_waivers v where v.session_id = s and v.player_id = p;
    if found then
    if ses.club_id is null or ses.club_id is distinct from public.club_event_current_club()
       or not exists (select from public.players pl where pl.id = p and pl.club_id = ses.club_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
      delete from owner_private.extra_waivers v where v.session_id = s and v.player_id = p;
      update extra_bookings set paid = false, paid_amount = null, method = null
       where session_id = s and player_id = p;
      perform owner_private.log_service_waiver(ses.club_id, 'extra_bookings', s, p, false, ses.amount,
                                               w.reason, w.note, w.actor_id, w.waived_at);
      return;
    end if;
    orig := service_payment_original('extra', s, p);
    update extra_bookings set paid = false, paid_amount = null, method = null where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('extra', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.own_visit_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, amt numeric DEFAULT NULL::numeric, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare g own_visits; orig service_payments; got numeric; w owner_private.own_visit_waivers;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(is_paid, false) then
    if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  select * into g from own_visits where session_id = s and player_id = p for update;
  if not found then raise exception 'visit not found' using errcode = 'P0002'; end if;
  if coalesce(is_paid, false) then
    if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    if g.paid then return; end if;
    perform service_method_ok(mth);
    got := coalesce(amt, g.amount);
    -- 0351 (#723): ноль при ненулевой сумме визита не оплата; закрыть без денег можно только own_visit_waive с основанием
    if got = 0 and g.amount > 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    update own_visits set paid = true, paid_amount = got, method = trim(mth) where session_id = s and player_id = p;
    if got <> 0 then perform service_payment_add('own_visit', s, p, got, d, mth); end if;
  else
    if not g.paid then return; end if;
    -- 0351 (#723): снятие закрытия без оплаты: денег не было, сторно в журнал не пишется
    -- service_waive_undo: preserve the prior payment contract for non-waived records.
    select * into w from owner_private.own_visit_waivers v where v.session_id = s and v.player_id = p;
    if found then
    if not exists (select from public.sessions ss join public.groups gr on gr.id = ss.group_id
                   join public.players pl on pl.id = p and pl.club_id = gr.club_id
                   where ss.id = s and gr.club_id = public.club_event_current_club()) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
      delete from owner_private.own_visit_waivers v where v.session_id = s and v.player_id = p;
      update own_visits set paid = false, paid_amount = null, method = null
       where session_id = s and player_id = p;
      perform owner_private.log_service_waiver(public.club_event_current_club(), 'own_visits', s, p, false, g.amount,
                                               w.reason, w.note, w.actor_id, w.waived_at);
      return;
    end if;
    orig := service_payment_original('own_visit', s, p);
    update own_visits set paid = false, paid_amount = null, method = null where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('own_visit', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

revoke execute on function public.extra_set_paid(uuid, uuid, boolean, text, numeric, date) from public, anon;
grant execute on function public.extra_set_paid(uuid, uuid, boolean, text, numeric, date) to authenticated;
revoke execute on function public.own_visit_set_paid(uuid, uuid, boolean, text, numeric, date) from public, anon;
grant execute on function public.own_visit_set_paid(uuid, uuid, boolean, text, numeric, date) to authenticated;

-- 6. Долги родителя и итог месяца «за визит»
CREATE OR REPLACE FUNCTION public.parent_dues()
 RETURNS TABLE(player_id uuid, kind text, title text, on_date date, due numeric, paid numeric, debt numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare local_now timestamp := now() at time zone 'Asia/Tbilisi'; today date := (now() at time zone 'Asia/Tbilisi')::date;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  return query
  with kids as (
    select pl.id pid
    from players pl
    join player_guardians pg on pg.player_id = pl.id and pg.user_id = current_user_id() and parent_access_ok(pg.user_id, pg.player_id)
    where pl.status = 'active'
      and exists (select 1 from club_settings cs where cs.club_id = pl.club_id and cs.key = 'parent_debt_enabled' and cs.value = 'true')
  )
  select o.player_id, 'eq'::text,
         case when o.status = 'cancelled' then 'Отменён: ' else '' end
           || coalesce((select string_agg(l.kit, ' + ' order by l.kit) from equipment_order_lines l where l.order_id = o.id), 'Экипировка'),
         o.ordered_on,
         case when o.status = 'cancelled' then 0 else o.total end,
         o.paid,
         case when o.status = 'cancelled' then 0 else greatest(o.total - o.paid, 0) end
  from equipment_orders o join kids k on k.pid = o.player_id
  where o.status <> 'cancelled' or o.paid > 0
  union all
  select b.player_id, 'ind'::text, case when s.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end,
         s.starts_at::date, b.amount, case when b.paid then b.amount else 0 end, case when b.paid then 0 else b.amount end
  from individual_bookings b join individual_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  where s.starts_at < local_now
  union all
  select b.player_id, 'extra'::text, 'Дополнительная тренировка' || coalesce(', ' || s.place, ''),
         s.starts_on, s.amount, case when b.paid then coalesce(b.paid_amount, s.amount) else 0 end,
         case when waived.player_id is not null then 0 when b.paid then greatest(s.amount - coalesce(b.paid_amount, s.amount), 0) else s.amount end
  from extra_bookings b join extra_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id
  where s.starts_on <= today and s.cancelled_at is null
  union all
  select g.player_id, 'visit'::text, 'Доп. посещение: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end
  from session_guests g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  where tbilisi_day(s.starts_at) <= today
  union all
  select g.player_id, 'own_visit'::text, 'Оплата за визит: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when waived.player_id is not null then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end
  from own_visits g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  left join owner_private.own_visit_waivers waived on waived.session_id = g.session_id and waived.player_id = g.player_id
  where tbilisi_day(s.starts_at) <= today
  union all
  select cp.player_id, 'camp'::text, c.name, c.starts_on, cp.amount, coalesce(pm.amt, 0), greatest(cp.amount - coalesce(pm.amt, 0), 0)
  from camp_participants cp join camps c on c.id = cp.camp_id join kids k on k.pid = cp.player_id
  left join lateral (select sum(x.amount) amt from camp_payments x where x.participant_id = cp.id) pm on true
  where cp.status = 'registered'
  union all
  -- 0292: взносы матчей, как в club_dues (0286): взнос, отмеченный оплаченным без платежей (импорт), оплачен полностью
  select f.player_id, 'match'::text, m.team || coalesce(' — ' || m.opponent, ''), m.played_on, f.amount, pm.got, greatest(f.amount - pm.got, 0)
  from match_fees f join matches m on m.id = f.match_id join kids k on k.pid = f.player_id
  cross join lateral (select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got
                      from match_payments x where x.match_id = f.match_id and x.player_id = f.player_id) pm
  where f.amount > 0
  union all
  -- 0292: взносы событий (турниры, чемпионаты): отмененный турнир не показывается (0270)
  select f.player_id, 'event'::text, coalesce(nullif(trim(t.name), ''), t.team), t.starts_on, f.amount, pm.got, greatest(f.amount - pm.got, 0)
  from tournament_fees f join tournaments t on t.id = f.tournament_id join kids k on k.pid = f.player_id
  cross join lateral (select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got
                      from tournament_payments x where x.tournament_id = f.tournament_id and x.player_id = f.player_id) pm
  where f.amount > 0 and t.status <> 'cancelled'
  union all
  -- 0292: мероприятия клуба (0210): активный участник активного или прошедшего мероприятия; освобожденный (цена 0) без платежей не показывается
  select pt.player_id, 'club_event'::text, e.name, e.starts_on, coalesce(pt.individual_price, e.base_price), coalesce(pm.amt, 0),
         greatest(coalesce(pt.individual_price, e.base_price) - coalesce(pm.amt, 0), 0)
  from club_event_participants pt join club_events e on e.id = pt.event_id join kids k on k.pid = pt.player_id
  left join lateral (select sum(x.amount) amt from service_payments x
                     where x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment') pm on true
  where pt.status = 'active' and e.status in ('active', 'finished')
    and (coalesce(pt.individual_price, e.base_price) > 0 or coalesce(pm.amt, 0) > 0)
  order by 4 desc;
end $function$;

drop function if exists public.parent_dues_with_payment_status();
CREATE FUNCTION public.parent_dues_with_payment_status()
 RETURNS TABLE(player_id uuid, kind text, title text, on_date date, due numeric, paid numeric, debt numeric, confirmed_paid numeric, historical_paid numeric, waived numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare local_now timestamp := now() at time zone 'Asia/Tbilisi'; today date := (now() at time zone 'Asia/Tbilisi')::date;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  return query
  with kids as (
    select pl.id pid
    from players pl
    join player_guardians pg on pg.player_id = pl.id and pg.user_id = current_user_id() and parent_access_ok(pg.user_id, pg.player_id)
    where pl.status = 'active'
      and exists (select 1 from club_settings cs where cs.club_id = pl.club_id and cs.key = 'parent_debt_enabled' and cs.value = 'true')
  )
  select o.player_id, 'eq'::text,
         case when o.status = 'cancelled' then 'Отменён: ' else '' end
           || coalesce((select string_agg(l.kit, ' + ' order by l.kit) from equipment_order_lines l where l.order_id = o.id), 'Экипировка'),
         o.ordered_on,
         case when o.status = 'cancelled' then 0 else o.total end,
         o.paid,
         case when o.status = 'cancelled' then 0 else greatest(o.total - o.paid, 0) end, null::numeric, null::numeric, 0::numeric
  from equipment_orders o join kids k on k.pid = o.player_id
  where o.status <> 'cancelled' or o.paid > 0
  union all
  select b.player_id, 'ind'::text, case when s.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end,
         s.starts_at::date, b.amount, case when b.paid then b.amount else 0 end, case when b.paid then 0 else b.amount end,
         pm.confirmed, case when pm.n = 0 and b.paid then greatest(b.amount, 0) else 0 end, 0::numeric
  from individual_bookings b join individual_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'individual' and x.ref_id = b.session_id and x.player_id = b.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where s.starts_at < local_now
  union all
  select b.player_id, 'extra'::text, 'Дополнительная тренировка' || coalesce(', ' || s.place, ''),
         s.starts_on, s.amount, case when b.paid then coalesce(b.paid_amount, s.amount) else 0 end,
         case when waived.player_id is not null then 0 when b.paid then greatest(s.amount - coalesce(b.paid_amount, s.amount), 0) else s.amount end,
         pm.confirmed, case when pm.n = 0 and b.paid then greatest(coalesce(b.paid_amount, s.amount), 0) else 0 end,
         case when waived.player_id is not null then s.amount else 0 end
  from extra_bookings b join extra_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'extra' and x.ref_id = b.session_id and x.player_id = b.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where s.starts_on <= today and s.cancelled_at is null
  union all
  select g.player_id, 'visit'::text, 'Доп. посещение: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end,
         pm.confirmed, case when pm.n = 0 and g.paid then greatest(coalesce(g.paid_amount, g.amount), 0) else 0 end, 0::numeric
  from session_guests g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'visit' and x.ref_id = g.session_id and x.player_id = g.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where tbilisi_day(s.starts_at) <= today
  union all
  select g.player_id, 'own_visit'::text, 'Оплата за визит: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when waived.player_id is not null then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end,
         pm.confirmed, case when pm.n = 0 and g.paid then greatest(coalesce(g.paid_amount, g.amount), 0) else 0 end,
         case when waived.player_id is not null then g.amount else 0 end
  from own_visits g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  left join owner_private.own_visit_waivers waived on waived.session_id = g.session_id and waived.player_id = g.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'own_visit' and x.ref_id = g.session_id and x.player_id = g.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where tbilisi_day(s.starts_at) <= today
  union all
  select cp.player_id, 'camp'::text, c.name, c.starts_on, cp.amount, coalesce(pm.amt, 0), greatest(cp.amount - coalesce(pm.amt, 0), 0), null::numeric, null::numeric, 0::numeric
  from camp_participants cp join camps c on c.id = cp.camp_id join kids k on k.pid = cp.player_id
  left join lateral (select sum(x.amount) amt from camp_payments x where x.participant_id = cp.id) pm on true
  where cp.status = 'registered'
  union all
  -- 0292: взносы матчей, как в club_dues (0286): взнос, отмеченный оплаченным без платежей (импорт), оплачен полностью
  select f.player_id, 'match'::text, m.team || coalesce(' — ' || m.opponent, ''), m.played_on, f.amount, pm.got, greatest(f.amount - pm.got, 0), pm.confirmed, pm.historical, 0::numeric
  from match_fees f join matches m on m.id = f.match_id join kids k on k.pid = f.player_id
  cross join lateral (
    select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got,
           greatest(coalesce(sum(x.amount) filter (where x.method is distinct from 'import' and src.method is distinct from 'import'), 0), 0) confirmed,
           case when count(*) = 0 and f.paid then f.amount else
             greatest(coalesce(sum(x.amount) filter (where x.method = 'import' or src.method = 'import'), 0), 0) end historical
    from match_payments x left join match_payments src on src.id = x.cancels and src.match_id = x.match_id and src.player_id = x.player_id
    where x.match_id = f.match_id and x.player_id = f.player_id
  ) pm
  where f.amount > 0
  union all
  -- 0292: взносы событий (турниры, чемпионаты): отмененный турнир не показывается (0270)
  select f.player_id, 'event'::text, coalesce(nullif(trim(t.name), ''), t.team), t.starts_on, f.amount, pm.got, greatest(f.amount - pm.got, 0), pm.confirmed, pm.historical, 0::numeric
  from tournament_fees f join tournaments t on t.id = f.tournament_id join kids k on k.pid = f.player_id
  cross join lateral (
    select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got,
           greatest(coalesce(sum(x.amount) filter (where x.method is distinct from 'import' and src.method is distinct from 'import'), 0), 0) confirmed,
           case when count(*) = 0 and f.paid then f.amount else
             greatest(coalesce(sum(x.amount) filter (where x.method = 'import' or src.method = 'import'), 0), 0) end historical
    from tournament_payments x left join tournament_payments src on src.id = x.cancels and src.tournament_id = x.tournament_id and src.player_id = x.player_id
    where x.tournament_id = f.tournament_id and x.player_id = f.player_id
  ) pm
  where f.amount > 0 and t.status <> 'cancelled'
  union all
  -- 0292: мероприятия клуба (0210): активный участник активного или прошедшего мероприятия; освобожденный (цена 0) без платежей не показывается
  select pt.player_id, 'club_event'::text, e.name, e.starts_on, coalesce(pt.individual_price, e.base_price), coalesce(pm.amt, 0),
         greatest(coalesce(pt.individual_price, e.base_price) - coalesce(pm.amt, 0), 0), null::numeric, null::numeric, 0::numeric
  from club_event_participants pt join club_events e on e.id = pt.event_id join kids k on k.pid = pt.player_id
  left join lateral (select sum(x.amount) amt from service_payments x
                     where x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment') pm on true
  where pt.status = 'active' and e.status in ('active', 'finished')
    and (coalesce(pt.individual_price, e.base_price) > 0 or coalesce(pm.amt, 0) > 0)
  order by 4 desc;
end $function$;

CREATE OR REPLACE FUNCTION public.player_visit_month(p uuid, m date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare mm date := date_trunc('month', m)::date; pl players; res jsonb;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach() or is_guardian_of(p) or is_self_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if not found then raise exception 'player not found' using errcode = 'P0002'; end if;
  select jsonb_build_object(
           'month', mm,
           'visits', count(*),
           'guest_visits', count(*) filter (where v.guest),
           'accrued', coalesce(sum(v.amount), 0),
           'paid', coalesce(sum(case when v.paid then coalesce(v.paid_amount, v.amount) else 0 end), 0),
           -- 0351 (#723): закрыто без оплаты (не деньги, в paid не входит)
           'waived', coalesce(sum(v.amount) filter (where v.waived), 0))
    into res
    from (
      select ov.amount, ov.paid, ov.paid_amount, false as guest, waived.player_id is not null as waived
        from own_visits ov join sessions s on s.id = ov.session_id
        left join owner_private.own_visit_waivers waived on waived.session_id = ov.session_id and waived.player_id = ov.player_id
       where ov.player_id = p and date_trunc('month', tbilisi_day(s.starts_at))::date = mm
      union all
      select sg.amount, sg.paid, sg.paid_amount, true, false
        from session_guests sg join sessions s on s.id = sg.session_id
       where sg.player_id = p and player_per_visit_day(p, tbilisi_day(s.starts_at))
         and date_trunc('month', tbilisi_day(s.starts_at))::date = mm
    ) v;
  if not (coalesce(is_admin() and pl.club_id = public.club_event_current_club(), false)
       or public.is_coach_of_club(pl.club_id) or is_guardian_of(p) or is_self_player(p)) then
    res := res - 'waived';
  end if;
  return res || jsonb_build_object('subscription_price', tariff_for(pl.club_id, pl.group_id, mm));
end $function$;

revoke execute on function public.parent_dues() from public, anon;
grant execute on function public.parent_dues() to authenticated;
revoke execute on function public.parent_dues_with_payment_status() from public, anon;
grant execute on function public.parent_dues_with_payment_status() to authenticated;
revoke execute on function public.player_visit_month(uuid, date) from public, anon;
grant execute on function public.player_visit_month(uuid, date) to authenticated;

-- 7. Отмены записи и табло записи
CREATE OR REPLACE FUNCTION public.booking_cancel(k text, s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare st timestamp; was_paid boolean; marked boolean; hrs numeric; now_local timestamp := now() at time zone 'Asia/Tbilisi'; c uuid; amt numeric; lbl text; nm text; lbl2 text;
begin
  if current_user_id() is null or not is_guardian_of(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if k in ('individual', 'goalkeeper') then
    select ses.starts_at, ses.club_id, b.paid, b.attended is not null, case when b.paid then b.amount else 0 end, ses.topic
      into st, c, was_paid, marked, amt, lbl
      from individual_sessions ses join individual_bookings b on b.session_id = ses.id and b.player_id = p
     where ses.id = s and ses.goalkeepers = (k = 'goalkeeper') for update of b;
  elsif k = 'extra' then
    -- 0351 (#723): закрытая без оплаты запись не «оплачена»: в историю отмен со статусом cancelled и суммой 0
    select e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'), e.club_id, b.paid and waived.player_id is null, b.attended is not null, case when b.paid and waived.player_id is null then coalesce(b.paid_amount, e.amount) else 0 end, e.place
      into st, c, was_paid, marked, amt, lbl
      from extra_sessions e join extra_bookings b on b.session_id = e.id and b.player_id = p
      left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id
     where e.id = s for update of b;
  else
    raise exception 'bad kind' using errcode = '22023';
  end if;
  if st is null then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if marked then raise exception 'attendance marked' using errcode = '22023'; end if;
  if st <= now_local then raise exception 'session already started' using errcode = '22023'; end if;
  hrs := coalesce(nullif(regexp_replace(coalesce((select value from club_settings where club_id = c and key = 'booking.cancelHours'), ''), '[^0-9.]', '', 'g'), '')::numeric, 0);
  if hrs > 0 and st - now_local < make_interval(secs => (hrs * 3600)::double precision) then raise exception 'too late' using errcode = '22023'; end if;
  insert into booking_cancellations (club_id, kind, session_id, player_id, starts_at, label, amount, status, cancelled_by)
    values (c, k, s, p, st, lbl, coalesce(amt, 0), case when was_paid then 'awaiting' else 'cancelled' end, current_user_id());
  if k = 'extra' then
    delete from owner_private.extra_waivers w where w.session_id = s and w.player_id = p;
    delete from extra_bookings where session_id = s and player_id = p;
  else delete from individual_bookings where session_id = s and player_id = p; end if;
  -- админу: только после успешной отмены (при ошибке выше до этого места не доходим, а транзакция откатывается целиком)
  if booking_notify_enabled(c) then
    select full_name into nm from players where id = p;
    -- какое занятие отменили: вид, дата и время (для дополнительной без времени так и пишем, время не придумываем)
    lbl2 := booking_session_label(k, s)
            || case when k = 'extra' and exists (select 1 from extra_sessions e where e.id = s and e.starts_time is null) then ', время не задано' else '' end;
    perform enqueue_to_admins('booking', 'Отмена записи на занятие: ' || coalesce(nm, '—') || ', ' || lbl2 || '. Откройте приложение: Ещё → Индивидуальные.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_cancel_session(s uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ses extra_sessions; n int; lbl text; pls uuid[];
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  -- блокируем записи сессии: параллельная extra_set_attended дождётся нас и увидит, что записи удалены
  perform 1 from extra_bookings where session_id = s for update;
  if exists (select 1 from extra_bookings where session_id = s and attended is true) then
    raise exception 'attendance marked' using errcode = '22023';
  end if;
  if exists (select from owner_private.extra_waivers w where w.session_id = s)
     and (ses.club_id is null or ses.club_id is distinct from public.club_event_current_club()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  lbl := booking_session_label('extra', s);
  pls := array(select player_id from extra_bookings where session_id = s);
  update extra_sessions set cancelled_at = clock_timestamp(), cancelled_by = current_user_id(), cancel_reason = nullif(trim(p_reason), '') where id = s;
  insert into booking_cancellations (club_id, kind, session_id, player_id, starts_at, label, amount, status, cancelled_by)
    select ses.club_id, 'extra', s, b.player_id, ses.starts_on::timestamp + coalesce(ses.starts_time, time '00:00'), ses.place,
           -- 0351 (#723): закрытая без оплаты запись уходит со статусом cancelled и суммой 0
           case when b.paid and waived.player_id is null then coalesce(b.paid_amount, ses.amount) else 0 end,
           case when b.paid and waived.player_id is null then 'awaiting' else 'cancelled' end, current_user_id()
      from extra_bookings b left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id where b.session_id = s;
  get diagnostics n = row_count;
  delete from owner_private.extra_waivers w where w.session_id = s;
  delete from extra_bookings where session_id = s;
  perform booking_family_notice(ses.club_id, null, 'booking_cancelled', null, pls, 'Тренировка отменена: ' || lbl || coalesce('. Причина: ' || nullif(trim(p_reason), ''), '') || '. Записан(ы): ', '. Оплата, если была, сохранена: администратор свяжется с вами.');
  perform extra_log(s, 'cancelled', jsonb_build_object('reason', nullif(trim(p_reason), ''), 'bookings', n));
end $function$;

CREATE OR REPLACE FUNCTION public.booking_board()
 RETURNS TABLE(kind text, session_id uuid, starts_at timestamp without time zone, ends_at timestamp without time zone, title text, place text, capacity integer, amount numeric, booked jsonb, mine jsonb, eligible jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare now_local timestamp := now() at time zone 'Asia/Tbilisi';
begin
  if current_user_id() is null or not (is_admin() or booking_is_parent()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select case when s.goalkeepers then 'goalkeeper' else 'individual' end, s.id, s.starts_at, s.ends_at,
    coalesce(s.topic, case when s.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end), null::text,
    ind_session_cap(s.id), ind_price(s.club_id, s.starts_at::date),
    coalesce((select jsonb_agg(pl.full_name order by pl.full_name) from individual_bookings b join players pl on pl.id = b.player_id where b.session_id = s.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('player_id', b.player_id, 'name', pl.full_name, 'paid', b.paid, 'amount', b.amount) order by pl.full_name)
              from individual_bookings b join players pl on pl.id = b.player_id where b.session_id = s.id and is_guardian_of(b.player_id)), '[]'::jsonb),
    null::jsonb
  from individual_sessions s where s.starts_at >= now_local and s.starts_at < now_local + interval '60 days'
  union all
  select 'extra', e.id, e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'),
    case when e.ends_time is not null then e.starts_on::timestamp + e.ends_time end, 'Дополнительная тренировка', e.place, extra_session_cap(e.id), e.amount,
    coalesce((select jsonb_agg(pl.full_name order by pl.full_name) from extra_bookings b join players pl on pl.id = b.player_id where b.session_id = e.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('player_id', b.player_id, 'name', pl.full_name, 'paid', b.paid, 'amount', coalesce(b.paid_amount, e.amount), 'waived', waived.player_id is not null) order by pl.full_name)
              from extra_bookings b join players pl on pl.id = b.player_id left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id where b.session_id = e.id and is_guardian_of(b.player_id)), '[]'::jsonb),
    case when not e.targeted then null::jsonb
         else coalesce((select jsonb_agg(g.player_id) from player_guardians g where g.user_id = current_user_id() and parent_access_ok(g.user_id, g.player_id) and extra_eligible(e.id, g.player_id)), '[]'::jsonb) end
  from extra_sessions e where e.cancelled_at is null and e.starts_on >= now_local::date and e.starts_on < now_local::date + 60
    and (is_admin() or not e.targeted
         or exists (select 1 from extra_bookings b where b.session_id = e.id and is_guardian_of(b.player_id))
         or exists (select 1 from player_guardians g where g.user_id = current_user_id() and parent_access_ok(g.user_id, g.player_id) and extra_eligible(e.id, g.player_id)))
  order by 3, 1;
end $function$;

revoke execute on function public.booking_cancel(text, uuid, uuid) from public, anon;
grant execute on function public.booking_cancel(text, uuid, uuid) to authenticated;
revoke execute on function public.extra_cancel_session(uuid, text) from public, anon;
grant execute on function public.extra_cancel_session(uuid, text) to authenticated;
revoke execute on function public.booking_board() from public, anon;
grant execute on function public.booking_board() to authenticated;

revoke execute on function public.extra_waive(uuid,uuid,text,text), public.own_visit_waive(uuid,uuid,text,text), public.service_waive_args_ok(text,text) from service_role;

do $verify0351$
declare bad text;
begin
  select string_agg(b.sig, ', ' order by b.sig) into bad
  from pg_temp.waive0351_before b
  left join pg_proc p on p.oid = to_regprocedure(b.sig)
  where p.oid is null
     or encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex')
        is distinct from (case when b.writes_function then b.new_sha else b.src_sha end)
     or (p.proowner, p.prosecdef, p.provolatile, p.proparallel, p.proisstrict)
        is distinct from (b.proowner, b.prosecdef, b.provolatile, b.proparallel, b.proisstrict)
     or (not b.writes_function and (p.oid, p.proconfig) is distinct from (b.oid, b.proconfig))
     or (b.writes_function and p.proconfig is distinct from array[case when true or b.sig in
           ('public.parent_dues_with_payment_status()', 'public.player_visit_month(uuid,date)')
           then 'search_path=public, pg_temp' else 'search_path=public' end])
     or (pg_get_function_result(p.oid) is distinct from
         case when b.sig = 'public.parent_dues_with_payment_status()' then regexp_replace(b.output_type, '\)$', ', waived numeric)') else b.output_type end)
     or (select jsonb_agg(jsonb_build_array(a.grantee, a.privilege_type, a.is_grantable)
                        order by a.grantee, a.privilege_type, a.is_grantable)
         from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a)
        is distinct from b.grants;
  if bad is not null then
    raise exception '0351: protected RPC metadata or result differs: %', bad using errcode = '55000';
  end if;
end $verify0351$;


do $status0351$
declare n_cols integer;
begin
  select count(*) into n_cols
  from information_schema.columns
  where table_schema = 'public' and table_name in ('extra_bookings', 'own_visits')
    and column_name in ('waived_reason', 'waived_comment', 'waived_by', 'waived_at');
  if n_cols <> 8 then
    raise exception '0351: waiver columns do not match the expected rollout stage' using errcode = '55000';
  end if;
  if exists (select from (values
      ('public.service_waive_args_ok(text,text)', '517c99e109534c1a720662def6f3fab370f7f9ee6445f706d0a6df8985a6cd98'),
      ('public.extra_waive(uuid,uuid,text,text)', 'dc0769b304456f2384fc87f1d7f9fb5ea6b474edff15c05b9f089c59e3c4ffe7'),
      ('public.own_visit_waive(uuid,uuid,text,text)', '1a3bfa94a201745c0aff4d6b2e2eecc648d866784b5f6f07055cec19be3f367d'),
      ('public.service_waive_state(text,uuid[],boolean,boolean)', 'd542fcdc07b790eb099fe6e95e6442df6cf425509fe8d129aa8c4d781aef520a')
    ) w(sig, src_sha) left join pg_proc p on p.oid = to_regprocedure(w.sig)
    where p.oid is null
       or encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex') <> w.src_sha
       or has_function_privilege('anon', p.oid, 'EXECUTE')
       or exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0)
       or p.proconfig is distinct from array[case when w.sig like 'public.service_waive_state%'
                 then 'search_path=""' else 'search_path=public, pg_temp' end]
       or has_function_privilege('service_role', p.oid, 'EXECUTE')
       or p.prosecdef is distinct from (w.sig not like 'public.service_waive_args_ok%')
       or has_function_privilege('authenticated', p.oid, 'EXECUTE') is distinct from p.prosecdef
    ) then
    raise exception '0351: waiver RPC or ACL differs' using errcode = '55000';
  end if;
  if (select count(*) from pg_constraint
      where conrelid in ('public.extra_bookings'::regclass, 'public.own_visits'::regclass)
        and convalidated
        and ((conname in ('extra_bookings_waived_check', 'own_visits_waived_check') and contype = 'c')
         or (conname in ('extra_bookings_waived_by_fkey', 'own_visits_waived_by_fkey') and contype = 'f'
             and confrelid = 'public.users'::regclass))) <> 4 then
    raise exception '0351: required waiver CHECK/FK constraints not installed' using errcode = '55000';
  end if;
  if (select count(*) from pg_class where oid in ('owner_private.extra_waivers'::regclass,
     'owner_private.own_visit_waivers'::regclass, 'owner_private.service_waiver_audit'::regclass)
     and relrowsecurity and not has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE')
     and not has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE')
     and not has_table_privilege('service_role', oid, 'SELECT,INSERT,UPDATE,DELETE')) <> 3 then
    raise exception '0351: private waiver storage or ACL differs' using errcode = '55000';
  end if;
end $status0351$;

notify pgrst, 'reload schema';
commit;
