-- 0445 (#1106): срок отмены записи родителем в «Настройках клуба» и проверка значений в базе.
-- Условия: docs/BOOKING_SETTINGS_ACCEPTANCE.md (Н1-Н7). Тесты: db/tests/rls_booking_settings_test.sql.
--  * club_setting_history_key (0321): ключ 'booking.cancelHours' разрешен для записи и истории. Тело не переписывается, добавляется одно значение,
--    поэтому порядок с 0437 любой. Сама отмена (booking_cancel) уже читает эту настройку и не меняется.
--  * club_settings: база не принимает неверный срок отмены (целые часы от 0 до 168) и неверные цены visit.fee и own_visit.fee
--    (число от 0 до 10000000), даже при прямой записи. Пустое значение — «по умолчанию».
-- Записи, посещения и суммы не меняются. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
-- Откат: db/ops/rollback-0445-booking-settings.sql.
begin;

do $m$
declare
  f regprocedure := to_regprocedure('public.club_setting_history_key(text)');
  def text;
  anchor constant text := '''own_visit.fee''';
begin
  if f is null then raise exception '0445: сначала примените 0321'; end if;
  def := pg_get_functiondef(f);
  if position('''booking.cancelHours''' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception '0445: неизвестное тело club_setting_history_key, ничего не изменено (нужна 0423)';
    end if;
    execute replace(def, anchor, anchor || ',''booking.cancelHours''');
  end if;
end $m$;

alter table public.club_settings drop constraint if exists club_settings_booking_values;
alter table public.club_settings add constraint club_settings_booking_values check (
  case
    when btrim(coalesce(value, '')) = '' then true
    when key = 'booking.cancelHours' then case when btrim(value) ~ '^[0-9]{1,3}$' then btrim(value)::int <= 168 else false end
    when key in ('visit.fee', 'own_visit.fee') then case when btrim(value) ~ '^[0-9]{1,8}([.,][0-9]{1,6})?$' then replace(btrim(value), ',', '.')::numeric <= 10000000 else false end
    else true
  end);

commit;
