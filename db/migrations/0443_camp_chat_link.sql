-- 0443 (#989): ссылка на чат конкретного сбора. Условия: docs/CAMP_CHAT_LINK_ACCEPTANCE.md. Тесты: db/tests/rls_camp_chat_link_test.sql.
-- Ссылка лежит в отдельной таблице, а не в camps: строку сбора читают все родители клуба, а ссылку видят только записанные.
--  * camp_chat_get(сбор): ссылка или null. Доступ тот же, что у документов сбора (camp_documents_can_read, 0169): администратор своего клуба,
--    администратор локации сбора, родитель с действующей записью ребенка или своей подтвержденной гостевой заявкой. Остальным 42501.
--  * camp_chat_set(сбор, ссылка): только администратор своего клуба; пусто убирает ссылку. Записи, суммы и статусы не меняются.
-- Данные не меняются. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
-- Откат: db/ops/rollback-0443-camp-chat-link.sql.
begin;

create table if not exists public.camp_chats (
  camp_id uuid primary key references public.camps(id) on delete cascade,
  url text not null constraint camp_chats_url_check check (url ~ '^https://[^\s]+$' and length(url) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete set null
);
alter table public.camp_chats enable row level security;
revoke all on public.camp_chats from public, anon, authenticated;

create or replace function public.camp_chat_get(cid uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.camp_assert_club(cid);
  if public.current_user_id() is null or public.camp_documents_can_read(cid) is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (select c.url from public.camp_chats c where c.camp_id = cid);
end $$;

create or replace function public.camp_chat_set(cid uuid, u text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(u), '');
begin
  perform public.camp_assert_admin();
  perform public.camp_assert_club(cid);
  if v is not null and (v !~ '^https://[^\s]+$' or length(v) > 300) then raise exception 'bad chat url' using errcode = '22023'; end if;
  perform 1 from public.camps where id = cid for update;
  if not found then raise exception 'camp not found' using errcode = 'P0002'; end if;
  if v is null then
    delete from public.camp_chats where camp_id = cid;
  else
    insert into public.camp_chats as t (camp_id, url, updated_by) values (cid, v, public.current_user_id())
      on conflict (camp_id) do update set url = excluded.url, updated_at = now(), updated_by = excluded.updated_by
      where t.url is distinct from excluded.url;
  end if;
  return v;
end $$;

revoke execute on function public.camp_chat_get(uuid), public.camp_chat_set(uuid, text) from public, anon;
grant execute on function public.camp_chat_get(uuid), public.camp_chat_set(uuid, text) to authenticated;

commit;
