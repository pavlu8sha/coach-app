-- 0250: #269, шаг 1. Журнал фактических расходов клуба для Owner. Условия: docs/acceptance/owner-finance-269-expenses-2026-12-04.md (Р1–Р18).
-- Что создаётся:
--  * owner_private.expense_categories и owner_private.expenses: закрытые таблицы (прав у public, anon, authenticated, service_role нет);
--  * внутренние функции owner_private.expense_club(), expense_period(), expense_to_json(): проверка Owner, период, сериализация;
--  * публичные RPC (только authenticated, только активный Owner): owner_expense_categories, owner_expense_category_save,
--    owner_expense_category_archive, owner_expense_add, owner_expense_update, owner_expense_void, owner_expense_list, owner_expense_summary.
-- Чего нет: удаления записей (отмена только помечает), динамического SQL, обработчиков исключений, вложений, зарплат, остатка, шаблонов.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, субъект только из public.current_user_id().
-- Клуб берётся из реестра Owner (owner_private.grants), клиент его не передаёт; если у владельца несколько клубов, отказ 'ambiguous club'.
-- Журнал изменений: существующий public.audit_log (entity = 'owner_expense').

create table if not exists owner_private.expense_categories (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  created_at timestamptz not null default clock_timestamp(),
  archived_at timestamptz
);
create unique index if not exists expense_categories_active_name_uq on owner_private.expense_categories (club_id, lower(name)) where archived_at is null;
alter table owner_private.expense_categories enable row level security;
revoke all on owner_private.expense_categories from public, anon, authenticated, service_role;

create table if not exists owner_private.expenses (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  category_id uuid not null references owner_private.expense_categories(id) on delete restrict,
  spent_on date not null,
  amount numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  location text check (location is null or char_length(location) between 1 and 100),
  method text check (method is null or method in ('Наличные', 'Перевод')),
  comment text check (comment is null or char_length(comment) between 1 and 500),
  created_by uuid references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid references public.users(id),
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 300),
  constraint expenses_void_check check ((voided_at is null and voided_by is null and void_reason is null) or (voided_at is not null and void_reason is not null))
);
create index if not exists expenses_club_date_idx on owner_private.expenses (club_id, spent_on desc);
create index if not exists expenses_category_idx on owner_private.expenses (category_id);
alter table owner_private.expenses enable row level security;
revoke all on owner_private.expenses from public, anon, authenticated, service_role;

-- Клуб вошедшего Owner. Отказ: не вошёл, не Owner, владелец нескольких клубов.
create or replace function owner_private.expense_club() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; c uuid[];
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select coalesce(array_agg(g.club_id order by g.club_id), '{}') into c
    from owner_private.grants g where g.user_id = uid and g.role = 'owner' and g.revoked_at is null;
  if coalesce(array_length(c, 1), 0) = 0 then raise exception 'forbidden' using errcode = '42501'; end if;
  if array_length(c, 1) > 1 then raise exception 'ambiguous club' using errcode = '22023'; end if;
  return c[1];
end $$;

create or replace function owner_private.expense_period(p_from date, p_to date) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 400 then
    raise exception 'bad period' using errcode = '22023';
  end if;
end $$;

create or replace function owner_private.expense_to_json(e owner_private.expenses) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'category_id', e.category_id,
    'category_name', (select c.name from owner_private.expense_categories c where c.id = e.category_id),
    'spent_on', e.spent_on, 'amount', e.amount, 'location', e.location, 'method', e.method, 'comment', e.comment,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'voided', e.voided_at is not null, 'voided_at', e.voided_at, 'void_reason', e.void_reason)
$$;

-- Общая проверка полей расхода (добавление и правка). Возвращает приведённые значения.
-- p_current: прежняя категория правимого расхода; её можно оставить, даже если она в архиве (при добавлении null: только активная).
create or replace function owner_private.expense_check(p_club uuid, p_current uuid, p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare loc text; met text; com text;
begin
  if p_category is null or not exists (select 1 from owner_private.expense_categories c where c.id = p_category and c.club_id = p_club and (c.archived_at is null or c.id = p_current)) then
    raise exception 'bad category' using errcode = '22023';
  end if;
  if p_amount is null or round(p_amount, 2) <= 0 or round(p_amount, 2) > 10000000 then
    raise exception 'bad amount' using errcode = '22023';
  end if;
  if p_spent_on is null or p_spent_on > (now() at time zone 'Asia/Tbilisi')::date + 1 or p_spent_on < (now() at time zone 'Asia/Tbilisi')::date - 1830 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  loc := nullif(btrim(coalesce(p_location, '')), '');
  met := nullif(btrim(coalesce(p_method, '')), '');
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if loc is not null and char_length(loc) > 100 then raise exception 'bad location' using errcode = '22023'; end if;
  if met is not null and met not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  return jsonb_build_object('amount', round(p_amount, 2), 'location', loc, 'method', met, 'comment', com);
end $$;

create or replace function public.owner_expense_categories() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'archived_at', c.archived_at,
      'expense_count', (select count(*) from owner_private.expenses x where x.category_id = c.id)) order by (c.archived_at is not null), lower(c.name), c.id)
    from owner_private.expense_categories c where c.club_id = club), '[]'::jsonb);
end $$;

create or replace function public.owner_expense_category_save(p_id uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; r owner_private.expense_categories;
begin
  club := owner_private.expense_club();
  nm := btrim(coalesce(p_name, ''));
  if char_length(nm) < 1 or char_length(nm) > 60 then raise exception 'bad name' using errcode = '22023'; end if;
  if exists (select 1 from owner_private.expense_categories c where c.club_id = club and c.archived_at is null and lower(c.name) = lower(nm) and c.id is distinct from p_id) then
    raise exception 'duplicate' using errcode = '23505';
  end if;
  if p_id is null then
    insert into owner_private.expense_categories (club_id, name) values (club, nm) returning * into r;
    insert into public.audit_log (actor_id, action, entity, entity_id, after) values (public.current_user_id(), 'owner_expense_category.add', 'owner_expense_category', r.id, to_jsonb(r));
  else
    select * into r from owner_private.expense_categories c where c.id = p_id and c.club_id = club for update;
    if not found then raise exception 'not found' using errcode = '22023'; end if;
    update owner_private.expense_categories c set name = nm where c.id = p_id returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'name', r.name, 'archived_at', r.archived_at);
end $$;

create or replace function public.owner_expense_category_archive(p_id uuid, p_archived boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; r owner_private.expense_categories;
begin
  club := owner_private.expense_club();
  select * into r from owner_private.expense_categories c where c.id = p_id and c.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if coalesce(p_archived, false) then
    update owner_private.expense_categories c set archived_at = coalesce(c.archived_at, now()) where c.id = p_id returning * into r;
  else
    if exists (select 1 from owner_private.expense_categories c where c.club_id = club and c.archived_at is null and lower(c.name) = lower(r.name) and c.id <> r.id) then
      raise exception 'duplicate' using errcode = '23505';
    end if;
    update owner_private.expense_categories c set archived_at = null where c.id = p_id returning * into r;
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_expense_category.archive', 'owner_expense_category', r.id, to_jsonb(r));
  return jsonb_build_object('id', r.id, 'name', r.name, 'archived_at', r.archived_at);
end $$;

create or replace function public.owner_expense_add(p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; v jsonb; r owner_private.expenses;
begin
  club := owner_private.expense_club();
  v := owner_private.expense_check(club, null, p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  insert into owner_private.expenses (club_id, category_id, spent_on, amount, location, method, comment, created_by)
    values (club, p_category, p_spent_on, (v ->> 'amount')::numeric, v ->> 'location', v ->> 'method', v ->> 'comment', public.current_user_id())
    returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (public.current_user_id(), 'owner_expense.add', 'owner_expense', r.id, to_jsonb(r));
  return owner_private.expense_to_json(r);
end $$;

create or replace function public.owner_expense_update(p_id uuid, p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; v jsonb; old owner_private.expenses; r owner_private.expenses;
begin
  club := owner_private.expense_club();
  select * into old from owner_private.expenses e where e.id = p_id and e.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if old.voided_at is not null then raise exception 'voided' using errcode = '22023'; end if;
  v := owner_private.expense_check(club, old.category_id, p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  update owner_private.expenses e set category_id = p_category, spent_on = p_spent_on, amount = (v ->> 'amount')::numeric,
      location = v ->> 'location', method = v ->> 'method', comment = v ->> 'comment', updated_at = clock_timestamp()
    where e.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_expense.update', 'owner_expense', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.expense_to_json(r);
end $$;

create or replace function public.owner_expense_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; why text; old owner_private.expenses; r owner_private.expenses;
begin
  club := owner_private.expense_club();
  why := btrim(coalesce(p_reason, ''));
  select * into old from owner_private.expenses e where e.id = p_id and e.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if old.voided_at is not null then raise exception 'voided' using errcode = '22023'; end if;
  if char_length(why) < 1 or char_length(why) > 300 then raise exception 'reason required' using errcode = '22023'; end if;
  update owner_private.expenses e set voided_at = now(), voided_by = public.current_user_id(), void_reason = why, updated_at = clock_timestamp()
    where e.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_expense.void', 'owner_expense', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.expense_to_json(r);
end $$;

create or replace function public.owner_expense_list(p_from date, p_to date, p_category uuid, p_location text, p_include_voided boolean, p_limit integer, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; lim integer; off integer; total integer; items jsonb;
begin
  club := owner_private.expense_club();
  perform owner_private.expense_period(p_from, p_to);
  lim := least(greatest(coalesce(p_limit, 50), 1), 200);
  off := greatest(coalesce(p_offset, 0), 0);
  select count(*) into total from owner_private.expenses e
    where e.club_id = club and e.spent_on between p_from and p_to and (p_category is null or e.category_id = p_category)
      and (p_location is null or e.location = p_location) and (coalesce(p_include_voided, false) or e.voided_at is null);
  select coalesce(jsonb_agg(owner_private.expense_to_json(q) order by q.spent_on desc, q.created_at desc, q.id), '[]'::jsonb) into items from (
    select e.* from owner_private.expenses e
      where e.club_id = club and e.spent_on between p_from and p_to and (p_category is null or e.category_id = p_category)
        and (p_location is null or e.location = p_location) and (coalesce(p_include_voided, false) or e.voided_at is null)
      order by e.spent_on desc, e.created_at desc, e.id limit lim offset off) q;
  return jsonb_build_object('total', total, 'items', items);
end $$;

create or replace function public.owner_expense_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  perform owner_private.expense_period(p_from, p_to);
  return (
    with x as (
      select e.*, c.name as cat_name from owner_private.expenses e join owner_private.expense_categories c on c.id = e.category_id
      where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null)
    select jsonb_build_object(
      'total_sum', coalesce((select sum(amount) from x), 0),
      'count', (select count(*) from x),
      'by_category', coalesce((select jsonb_agg(jsonb_build_object('category_id', t.category_id, 'name', t.name, 'total_sum', t.s, 'count', t.n) order by t.s desc, t.name, t.category_id)
          from (select category_id, cat_name as name, sum(amount) s, count(*) n from x group by category_id, cat_name) t), '[]'::jsonb),
      'by_location', coalesce((select jsonb_agg(jsonb_build_object('location', t.location, 'total_sum', t.s, 'count', t.n) order by t.s desc, t.location nulls last)
          from (select location, sum(amount) s, count(*) n from x group by location) t), '[]'::jsonb),
      'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', t.method, 'total_sum', t.s, 'count', t.n) order by t.s desc, t.method)
          from (select coalesce(method, 'не указан') as method, sum(amount) s, count(*) n from x group by coalesce(method, 'не указан')) t), '[]'::jsonb),
      'currency_not_stored', true)
  );
end $$;

revoke all on function owner_private.expense_club(), owner_private.expense_period(date, date), owner_private.expense_to_json(owner_private.expenses),
  owner_private.expense_check(uuid, uuid, uuid, date, numeric, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.owner_expense_categories(), public.owner_expense_category_save(uuid, text), public.owner_expense_category_archive(uuid, boolean),
  public.owner_expense_add(uuid, date, numeric, text, text, text), public.owner_expense_update(uuid, uuid, date, numeric, text, text, text),
  public.owner_expense_void(uuid, text), public.owner_expense_list(date, date, uuid, text, boolean, integer, integer),
  public.owner_expense_summary(date, date) from public, anon, authenticated, service_role;
grant execute on function public.owner_expense_categories(), public.owner_expense_category_save(uuid, text), public.owner_expense_category_archive(uuid, boolean),
  public.owner_expense_add(uuid, date, numeric, text, text, text), public.owner_expense_update(uuid, uuid, date, numeric, text, text, text),
  public.owner_expense_void(uuid, text), public.owner_expense_list(date, date, uuid, text, boolean, integer, integer),
  public.owner_expense_summary(date, date) to authenticated;
