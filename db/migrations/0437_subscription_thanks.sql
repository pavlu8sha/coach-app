-- 0437 (#1120): «Спасибо за оплату абонемента»: одно сообщение родителю, когда месяц оплачен полностью.
-- Условия: docs/acceptance/subscription-thanks-1120.md (С1-С10). Тест: db/tests/rls_subscription_thanks_test.sql.
-- Откат: db/ops/rollback-0437-subscription-thanks.sql. Требует 0402.
--  * Выключатель club_settings 'payments.thanks', по умолчанию выключен. Включается в приложении: ключ добавлен в список club_setting_write
--    правкой действующего тела, поэтому ключи других миграций (в том числе 0425) сохраняются. Если позже повторить 0385, 0395 или 0402, повторите и 0437.
--  * Оплаты не меняются: сообщение ставит отложенный триггер, ошибка в нем оплату не отменяет.
--  * Таблица и функции в public и закрыты от всех ролей: резервная копия не переносит из owner_private ничего, кроме своих таблиц,
--    и триггер public на функцию owner_private останавливал бы восстановление. Прежний вариант 0437 (объекты в owner_private) при повторе переносится сам.
-- Данные не меняются. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
begin;

do $m$
declare
  f regprocedure := to_regprocedure('public.club_setting_history_key(text)');
  def text;
  anchor constant text := '''equipment.notify_parent''';
begin
  if f is null or position(anchor in pg_get_functiondef(f)) = 0 then raise exception '0437: сначала примените 0402'; end if;
  def := pg_get_functiondef(f);
  if position('''payments.thanks''' in def) = 0 then execute replace(def, anchor, anchor || ',''payments.thanks'''); end if;
end $m$;

-- Кому и за какой месяц уже сказали «Спасибо»: один раз на игрока и месяц. По тексту и created_at находим свои сообщения:
-- одной операцией можно закрыть несколько месяцев, время у них общее.
alter table if exists owner_private.subscription_thanks set schema public;
create table if not exists public.subscription_thanks (
  player_id uuid not null references public.players(id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  body text not null,
  created_at timestamptz not null default now(),
  primary key (player_id, month)
);
alter table public.subscription_thanks enable row level security;
revoke all on public.subscription_thanks from public, anon, authenticated, service_role;

create or replace function public.subscription_thanks_enabled(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select lower(btrim(s.value)) in ('on', 'true', '1', 'да')
                     from public.club_settings s where s.club_id = c and s.key = 'payments.thanks' and s.scope = ''), false)
$$;

create or replace function public.subscription_thanks_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pl public.players; gr public.groups; mm date := new.pay_month; price numeric; paid numeric; was public.subscription_thanks; t text; r record;
begin
  begin
    -- импорт и строки без автора: история, а не новая оплата
    if new.legacy_ref is not null or new.recorded_by is null then return null; end if;
    -- два одновременных платежа за один месяц: второй ждет первый и видит полную сумму
    perform pg_advisory_xact_lock(hashtextextended('subthanks|' || new.player_id || '|' || mm, 0));
    if new.cancels is not null or new.amount < 0 then
      -- оплату отменили до отправки: сообщение снимаем, следующая полная оплата поблагодарит заново
      select s.* into was from public.subscription_thanks s where s.player_id = new.player_id and s.month = mm;
      if was.player_id is not null and not exists (select 1 from public.notifications n where n.kind = 'subscription_thanks' and n.player_ids = array[new.player_id]
                                          and n.created_at = was.created_at and n.text = was.body and (n.state = 'sent' or n.claimed_at is not null)) then
        update public.notifications n set state = 'skipped', last_error = 'payment_cancelled'
         where n.kind = 'subscription_thanks' and n.player_ids = array[new.player_id] and n.created_at = was.created_at and n.text = was.body and n.state = 'pending';
        delete from public.subscription_thanks s where s.player_id = new.player_id and s.month = mm;
      end if;
      return null;
    end if;
    select * into pl from public.players p where p.id = new.player_id;
    if not public.subscription_thanks_enabled(pl.club_id) then return null; end if;
    -- цена и сумма как в debtors (0379)
    select g.* into gr from public.groups g
     where g.id = coalesce((select s.group_id from public.subscriptions s where s.player_id = pl.id and s.month = mm), pl.group_id);
    if gr.id is null or not coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские') or public.player_per_visit_month(pl.id, mm) then return null; end if;
    price := public.tariff_for(pl.club_id, gr.id, mm);
    select sum(p.amount) into paid from public.payments p where p.player_id = pl.id and p.pay_month = mm;
    if coalesce(price, 0) <= 0 or paid < price or paid - new.amount >= price then return null; end if;
    t := 'Спасибо! Абонемент за ' || (array['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'])[extract(month from mm)::int]
      || ' ' || extract(year from mm)::int || ' оплачен полностью: ' || pl.full_name || '.';
    insert into public.subscription_thanks (player_id, month, body) values (pl.id, mm, t) on conflict do nothing;
    if not found then return null; end if;
    for r in select distinct g.user_id from public.player_guardians g where g.player_id = pl.id and public.parent_access_ok(g.user_id, pl.id) loop
      perform public.enqueue_notification(r.user_id, 'subscription_thanks', t, array[pl.id]);
    end loop;
  exception when others then
    null; -- уведомление не отменяет оплату
  end;
  return null;
end $$;

drop trigger if exists subscription_thanks_ins on public.payments;
create constraint trigger subscription_thanks_ins after insert on public.payments
  deferrable initially deferred for each row execute function public.subscription_thanks_event();

-- Выключили: неотправленные сообщения этого типа не уходят (уже выданные отправителю не отзываем) и не возвращаются при включении.
create or replace function public.subscription_thanks_off() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c uuid := case when tg_op = 'DELETE' then old.club_id else new.club_id end;
begin
  if not public.subscription_thanks_enabled(c) then
    update public.notifications n set state = 'skipped', last_error = 'thanks_off'
     where n.kind = 'subscription_thanks' and n.state = 'pending' and (n.claimed_at is null or n.claimed_at < now() - interval '2 minutes')
       and exists (select 1 from public.players p where p.id = any (n.player_ids) and p.club_id = c);
  end if;
  return null;
end $$;
drop trigger if exists subscription_thanks_off_set on public.club_settings;
create trigger subscription_thanks_off_set after insert or update on public.club_settings
  for each row when (new.key = 'payments.thanks') execute function public.subscription_thanks_off();
drop trigger if exists subscription_thanks_off_del on public.club_settings;
create trigger subscription_thanks_off_del after delete on public.club_settings
  for each row when (old.key = 'payments.thanks') execute function public.subscription_thanks_off();

-- прежний вариант: триггеры уже на функциях public, старые функции не нужны
drop function if exists owner_private.subscription_thanks_event();
drop function if exists owner_private.subscription_thanks_off();
drop function if exists owner_private.subscription_thanks_enabled(uuid);

revoke all on function public.subscription_thanks_enabled(uuid), public.subscription_thanks_event(), public.subscription_thanks_off()
  from public, anon, authenticated, service_role;

commit;
