-- 0331 (#719 этап 2, docs/acceptance/camp-refund-method-2026-12-13.md): способ оплаты в свободном возврате за сбор.
-- Раньше camp_refund (0231) писал возврат с method = null, и из журнала не видно, что возврат наличный; нужно, чтобы наличный возврат можно было отнести к кассе.
--  * camp_refund(pid, amt, d, cmt, req default null, mth default null) возвращает jsonb {id, duplicate}, как и в 0231.
--    Пятиаргументная функция 0231 удаляется (иначе вызов с пятью аргументами неоднозначен); прежний интерфейс, передающий пять аргументов по имени, работает (mth = null).
--  * способ: «Наличные» или «Перевод» (после обрезки пробелов); пусто или null = не указан; иное значение: bad method (22023).
--  * способ входит в отпечаток идемпотентности: тот же ключ с другим способом = request id reused.
-- Новых столбцов нет: camp_payments.method существует с 0010. Старые возвраты остаются с null. Учёт возвратов в кассе в эту миграцию не входит.
-- Остальные правила 0231 не меняются: администратор, блокировки сбор → участник, сумма > 0, дата не в будущем, не больше оплаченного, search_path = public, pg_temp, права.
-- Тело берётся из 0231 (единственное определение: grep -lEi "function +(public\.)?camp_refund *\(" db/migrations/*.sql).
-- Откат: db/ops/rollback-0331-camp-refund-method.sql.

drop function if exists camp_refund(uuid, numeric, date, text, uuid);

create or replace function camp_refund(pid uuid, amt numeric, d date, cmt text, req uuid default null, mth text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare cp camp_participants; paid numeric; r uuid; ex camp_payments; c text := nullif(btrim(cmt), ''); m text := nullif(btrim(mth), '');
begin
  perform camp_assert_admin();
  -- способ проверяется после прав: чужой вызов не узнаёт список допустимых значений; пусто = не указан (старый интерфейс)
  if m is not null and m not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  -- порядок блокировок как у остальных функций сборов: сначала сбор, потом участник (иначе взаимная блокировка)
  perform 1 from camps where id = (select camp_id from camp_participants where id = pid) for update;
  select * into cp from camp_participants where id = pid for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  -- повтор: запись с этим ключом уже есть. Проверяется до остальных правил: повтор возврата всего остатка не должен падать на «refund above paid».
  if req is not null then
    select * into ex from camp_payments where recorded_by = current_user_id() and request_id = req;
    if found then
      if ex.kind = 'refund' and ex.participant_id = pid and ex.amount = -round(amt, 2) and ex.comment is not distinct from c and ex.method is not distinct from m
         and (d is null or ex.paid_on = d) then
        return jsonb_build_object('id', ex.id, 'duplicate', true);
      end if;
      raise exception 'request id reused' using errcode = '22023';
    end if;
  end if;
  if amt is null or amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if d is not null and d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'bad date' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into paid from camp_payments where participant_id = pid;
  if amt > paid then raise exception 'refund above paid' using errcode = '22023'; end if;
  -- recorded_by ставит триггер stamp_payment_author из сессии; ключ принадлежит автору
  insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method, comment, request_id)
  values (cp.camp_id, pid, cp.player_id, -amt, coalesce(d, current_date), 'refund', m, c, req)
  on conflict (recorded_by, request_id) where request_id is not null do nothing
  returning id into r;
  if r is not null then
    return jsonb_build_object('id', r, 'duplicate', false);
  end if;
  -- конфликт на индексе (страховка: обычно блокировки выше уже сериализуют запросы по участнику и сбору)
  select * into ex from camp_payments where recorded_by = current_user_id() and request_id = req;
  if not found then raise exception 'request id conflict' using errcode = '40001'; end if;
  if ex.kind = 'refund' and ex.participant_id = pid and ex.amount = -round(amt, 2) and ex.comment is not distinct from c and ex.method is not distinct from m and (d is null or ex.paid_on = d) then
    return jsonb_build_object('id', ex.id, 'duplicate', true);
  end if;
  raise exception 'request id reused' using errcode = '22023';
end $$;

revoke execute on function camp_refund(uuid, numeric, date, text, uuid, text) from public, anon;
grant execute on function camp_refund(uuid, numeric, date, text, uuid, text) to authenticated;
