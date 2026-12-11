-- 0282: #877. Оплата взносов матча и события без двойной записи при повторе запроса. Условия: docs/acceptance/fee-pay-request-id-877-2026-12-11.md (П1–П12).
-- Тесты: db/tests/rls_fee_pay_request_id_test.sql, db/tests/concurrency_fee_pay_request_id.sh.
-- Проблема: event_pay и match_pay (0232) без ключа запроса; повтор явной оплаты после потери ответа записывал второй платеж.
-- Что делает:
--  * fee_pay_requests: ключ операции (автор + request_id), что оплачивали (вид, матч/событие, игроки, сумма, дата, способ, комментарий) и результат. RLS включена, политик и прав нет: пишут только функции.
--  * match_pay_req / event_pay_req: проверка доступа как у старых функций, затем блокировка по автору и ключу (pg_advisory_xact_lock); ключ уже есть: те же данные дают прежний результат с duplicate = true,
--    другие данные: 'request id reused' (22023). Ключ новый: вызывается прежняя match_pay / event_pay (вся логика оплаты, блокировки строк взноса 0232 и материализация импорта остаются в одном месте),
--    результат записывается в fee_pay_requests в той же транзакции. Откат транзакции освобождает ключ.
--  * Старые match_pay и event_pay не меняются (открытые старые вкладки продолжают работать); экраны «Взносы» и «Касса» переходят на новые функции.
-- Не меняется: суммы, расчет остатка, права на таблицы платежей, история. Откат: db/ops/rollback-0282-fee-pay-request-id.sql.

create table if not exists public.fee_pay_requests (
  recorded_by uuid not null,
  request_id uuid not null,
  kind text not null check (kind in ('match', 'event')),
  target_id uuid not null,
  player_ids uuid[] not null,
  amount numeric,
  paid_on date,
  method text,
  comment text,
  paid_count int not null,
  created_at timestamptz not null default now(),
  primary key (recorded_by, request_id)
);
alter table public.fee_pay_requests enable row level security;
revoke all on public.fee_pay_requests from public, anon, authenticated;

-- Общая часть: поиск ключа и запись результата. Не вызывается клиентом.
create or replace function public.fee_pay_request_run(req uuid, k text, target uuid, ids uuid[], amt numeric, d date, mth text, cmt text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid; uids uuid[]; m text; c text; ex public.fee_pay_requests; n int;
begin
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select array_agg(distinct x order by x) into uids from unnest(ids) x;
  m := nullif(trim(mth), '');
  c := nullif(trim(cmt), '');
  perform pg_advisory_xact_lock(hashtextextended('fee_pay:' || uid::text || ':' || req::text, 0));
  select * into ex from public.fee_pay_requests r where r.recorded_by = uid and r.request_id = req;
  if found then
    if ex.kind is distinct from k or ex.target_id is distinct from target or ex.player_ids is distinct from uids
       or ex.amount is distinct from amt or ex.paid_on is distinct from d or ex.method is distinct from m or ex.comment is distinct from c then
      raise exception 'request id reused' using errcode = '22023';
    end if;
    return jsonb_build_object('paid', ex.paid_count, 'duplicate', true);
  end if;
  if k = 'match' then n := public.match_pay(target, ids, amt, d, mth, cmt);
  else n := public.event_pay(target, ids, amt, d, mth, cmt);
  end if;
  insert into public.fee_pay_requests (recorded_by, request_id, kind, target_id, player_ids, amount, paid_on, method, comment, paid_count)
    values (uid, req, k, target, uids, amt, d, m, c, n);
  return jsonb_build_object('paid', n, 'duplicate', false);
end $$;
revoke execute on function public.fee_pay_request_run(uuid, text, uuid, uuid[], numeric, date, text, text) from public, anon, authenticated;

create or replace function public.match_pay_req(req uuid, m uuid, ids uuid[], amt numeric, d date, mth text, cmt text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.match_assert_fees(m);  -- доступ до поиска ключа: без доступа о ключе не узнать
  return public.fee_pay_request_run(req, 'match', m, ids, amt, d, mth, cmt);
end $$;

create or replace function public.event_pay_req(req uuid, t uuid, ids uuid[], amt numeric, d date, mth text, cmt text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.event_assert_admin();
  return public.fee_pay_request_run(req, 'event', t, ids, amt, d, mth, cmt);
end $$;

revoke execute on function public.match_pay_req(uuid, uuid, uuid[], numeric, date, text, text) from public, anon;
revoke execute on function public.event_pay_req(uuid, uuid, uuid[], numeric, date, text, text) from public, anon;
grant execute on function public.match_pay_req(uuid, uuid, uuid[], numeric, date, text, text) to authenticated;
grant execute on function public.event_pay_req(uuid, uuid, uuid[], numeric, date, text, text) to authenticated;
