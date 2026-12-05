-- 0253: #269, шаг 1б. Шаблоны постоянных расходов Owner. Условия: docs/acceptance/owner-finance-269-expense-templates-2026-12-05.md (Ш1–Ш14).
-- Что создаётся:
--  * owner_private.expense_templates: закрытая таблица заготовок (прав у public, anon, authenticated, service_role нет);
--  * owner_private.expenses.template_id: какой шаблон применён (значения расхода хранятся в самом расходе, от шаблона не зависят);
--  * owner_private.expense_template_check(): проверка полей шаблона; owner_private.expense_to_json() дополнена template_id;
--  * публичные RPC (только authenticated, только активный Owner): owner_expense_templates, owner_expense_template_save,
--    owner_expense_template_archive, owner_expense_template_delete, owner_expense_add_from_template.
-- Чего нет: автоматического создания расходов, изменения owner_expense_add из 0250 (сигнатура та же), динамического SQL, обработчиков исключений.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, клуб только из реестра Owner (owner_private.expense_club()).
-- Журнал изменений: public.audit_log (entity = 'owner_expense_template').

create table if not exists owner_private.expense_templates (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  category_id uuid not null references owner_private.expense_categories(id) on delete restrict,
  amount numeric(12,2) check (amount is null or (amount > 0 and amount <= 10000000)),
  location text check (location is null or char_length(location) between 1 and 100),
  method text check (method is null or method in ('Наличные', 'Перевод')),
  comment text check (comment is null or char_length(comment) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  archived_at timestamptz
);
create unique index if not exists expense_templates_active_name_uq on owner_private.expense_templates (club_id, lower(name)) where archived_at is null;
create index if not exists expense_templates_category_idx on owner_private.expense_templates (category_id);
alter table owner_private.expense_templates enable row level security;
revoke all on owner_private.expense_templates from public, anon, authenticated, service_role;

alter table owner_private.expenses add column if not exists template_id uuid references owner_private.expense_templates(id) on delete restrict;
create index if not exists expenses_template_idx on owner_private.expenses (template_id) where template_id is not null;

-- Сериализация расхода: к полям 0250 добавлен template_id.
create or replace function owner_private.expense_to_json(e owner_private.expenses) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'category_id', e.category_id,
    'category_name', (select c.name from owner_private.expense_categories c where c.id = e.category_id),
    'spent_on', e.spent_on, 'amount', e.amount, 'location', e.location, 'method', e.method, 'comment', e.comment,
    'template_id', e.template_id,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'voided', e.voided_at is not null, 'voided_at', e.voided_at, 'void_reason', e.void_reason)
$$;

-- p_current: прежняя категория правимого шаблона; её можно оставить, даже если она в архиве (при создании null: только активная).
create or replace function owner_private.expense_template_check(p_club uuid, p_current uuid, p_category uuid, p_amount numeric, p_location text, p_method text, p_comment text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare loc text; met text; com text; amt numeric;
begin
  if p_category is null or not exists (select 1 from owner_private.expense_categories c where c.id = p_category and c.club_id = p_club and (c.archived_at is null or c.id = p_current)) then
    raise exception 'bad category' using errcode = '22023';
  end if;
  amt := case when p_amount is null then null else round(p_amount, 2) end;
  if amt is not null and (amt <= 0 or amt > 10000000) then raise exception 'bad amount' using errcode = '22023'; end if;
  loc := nullif(btrim(coalesce(p_location, '')), '');
  met := nullif(btrim(coalesce(p_method, '')), '');
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if loc is not null and char_length(loc) > 100 then raise exception 'bad location' using errcode = '22023'; end if;
  if met is not null and met not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  return jsonb_build_object('amount', amt, 'location', loc, 'method', met, 'comment', com);
end $$;

create or replace function owner_private.expense_template_to_json(t owner_private.expense_templates) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'name', t.name, 'category_id', t.category_id,
    'category_name', (select c.name from owner_private.expense_categories c where c.id = t.category_id),
    'category_archived', (select c.archived_at is not null from owner_private.expense_categories c where c.id = t.category_id),
    'amount', t.amount, 'location', t.location, 'method', t.method, 'comment', t.comment,
    'archived_at', t.archived_at,
    'used_count', (select count(*) from owner_private.expenses e where e.template_id = t.id))
$$;

create or replace function public.owner_expense_templates(p_for_entry boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  return coalesce((
    select jsonb_agg(owner_private.expense_template_to_json(t) order by lower(t.name), t.id)
    from owner_private.expense_templates t
    where t.club_id = club
      and (not coalesce(p_for_entry, false) or (t.archived_at is null and exists (select 1 from owner_private.expense_categories c where c.id = t.category_id and c.archived_at is null)))
  ), '[]'::jsonb);
end $$;

create or replace function public.owner_expense_template_save(p_id uuid, p_name text, p_category uuid, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; v jsonb; old owner_private.expense_templates; r owner_private.expense_templates;
begin
  club := owner_private.expense_club();
  nm := btrim(coalesce(p_name, ''));
  if char_length(nm) < 1 or char_length(nm) > 60 then raise exception 'bad name' using errcode = '22023'; end if;
  if p_id is not null then
    select * into old from owner_private.expense_templates t where t.id = p_id and t.club_id = club for update;
    if not found then raise exception 'not found' using errcode = '22023'; end if;
  end if;
  v := owner_private.expense_template_check(club, old.category_id, p_category, p_amount, p_location, p_method, p_comment);
  if old.archived_at is null and exists (select 1 from owner_private.expense_templates t where t.club_id = club and t.archived_at is null and lower(t.name) = lower(nm) and t.id is distinct from p_id)
     or (p_id is null and exists (select 1 from owner_private.expense_templates t where t.club_id = club and t.archived_at is null and lower(t.name) = lower(nm))) then
    raise exception 'duplicate' using errcode = '23505';
  end if;
  if p_id is null then
    insert into owner_private.expense_templates (club_id, name, category_id, amount, location, method, comment)
      values (club, nm, p_category, (v ->> 'amount')::numeric, v ->> 'location', v ->> 'method', v ->> 'comment') returning * into r;
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (public.current_user_id(), 'owner_expense_template.add', 'owner_expense_template', r.id, to_jsonb(r));
  else
    update owner_private.expense_templates t set name = nm, category_id = p_category, amount = (v ->> 'amount')::numeric,
        location = v ->> 'location', method = v ->> 'method', comment = v ->> 'comment', updated_at = clock_timestamp()
      where t.id = p_id returning * into r;
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
      values (public.current_user_id(), 'owner_expense_template.update', 'owner_expense_template', r.id, to_jsonb(old), to_jsonb(r));
  end if;
  return owner_private.expense_template_to_json(r);
end $$;

create or replace function public.owner_expense_template_archive(p_id uuid, p_archived boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; old owner_private.expense_templates; r owner_private.expense_templates;
begin
  club := owner_private.expense_club();
  select * into old from owner_private.expense_templates t where t.id = p_id and t.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if coalesce(p_archived, false) then
    update owner_private.expense_templates t set archived_at = coalesce(t.archived_at, now()), updated_at = clock_timestamp() where t.id = p_id returning * into r;
  else
    if old.archived_at is not null and exists (select 1 from owner_private.expense_templates t where t.club_id = club and t.archived_at is null and lower(t.name) = lower(old.name) and t.id <> old.id) then
      raise exception 'duplicate' using errcode = '23505';
    end if;
    update owner_private.expense_templates t set archived_at = null, updated_at = clock_timestamp() where t.id = p_id returning * into r;
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_expense_template.archive', 'owner_expense_template', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.expense_template_to_json(r);
end $$;

create or replace function public.owner_expense_template_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; old owner_private.expense_templates;
begin
  club := owner_private.expense_club();
  select * into old from owner_private.expense_templates t where t.id = p_id and t.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if exists (select 1 from owner_private.expenses e where e.template_id = p_id) then
    raise exception 'template used' using errcode = '22023';
  end if;
  delete from owner_private.expense_templates t where t.id = p_id;
  insert into public.audit_log (actor_id, action, entity, entity_id, before)
    values (public.current_user_id(), 'owner_expense_template.delete', 'owner_expense_template', old.id, to_jsonb(old));
  return jsonb_build_object('id', old.id, 'deleted', true);
end $$;

-- Расход по шаблону: те же проверки значений, что у owner_expense_add (0250); шаблон только запоминается в template_id.
create or replace function public.owner_expense_add_from_template(p_template uuid, p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; v jsonb; r owner_private.expenses;
begin
  club := owner_private.expense_club();
  if p_template is null or not exists (select 1 from owner_private.expense_templates t where t.id = p_template and t.club_id = club and t.archived_at is null) then
    raise exception 'bad template' using errcode = '22023';
  end if;
  v := owner_private.expense_check(club, null, p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  insert into owner_private.expenses (club_id, category_id, spent_on, amount, location, method, comment, created_by, template_id)
    values (club, p_category, p_spent_on, (v ->> 'amount')::numeric, v ->> 'location', v ->> 'method', v ->> 'comment', public.current_user_id(), p_template)
    returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (public.current_user_id(), 'owner_expense.add', 'owner_expense', r.id, to_jsonb(r));
  return owner_private.expense_to_json(r);
end $$;

revoke all on function owner_private.expense_template_check(uuid, uuid, uuid, numeric, text, text, text), owner_private.expense_template_to_json(owner_private.expense_templates),
  owner_private.expense_to_json(owner_private.expenses) from public, anon, authenticated, service_role;
revoke all on function public.owner_expense_templates(boolean), public.owner_expense_template_save(uuid, text, uuid, numeric, text, text, text),
  public.owner_expense_template_archive(uuid, boolean), public.owner_expense_template_delete(uuid),
  public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.owner_expense_templates(boolean), public.owner_expense_template_save(uuid, text, uuid, numeric, text, text, text),
  public.owner_expense_template_archive(uuid, boolean), public.owner_expense_template_delete(uuid),
  public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text) to authenticated;
