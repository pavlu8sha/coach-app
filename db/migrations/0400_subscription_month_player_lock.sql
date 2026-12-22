-- 0400 (#1368): формирование абонементов месяца одновременно с переводом игрока в другую группу.
-- Было: «Сформировать месяц» (create_subscription_month) и автосоздание (subscription_month_auto) читали группу игрока
-- снимком на начало INSERT. Если в это время шел перевод, INSERT ждал его на внешнем ключе players, а затем записывал
-- прочитанную раньше прежнюю группу и ее цену.
-- Стало: функция сначала берет FOR SHARE на строки активных игроков по порядку id и ждет начатый перевод, и только затем
-- отдельным оператором (новый снимок) читает группу, признак абонемента и тариф. Перевод, начатый позже, ждет окончания
-- формирования на FOR UPDATE и видит уже созданную строку: дальше действуют правила 0364.
-- Игрок, ставший активным после взятия блокировок, в этот запуск не попадает: порядок «сначала формирование, потом игрок».
-- Меняются только эти две функции. Уже созданные строки, платежи, тарифы и история групп не меняются.
-- Действующие тела дополняются, а не заменяются целиком: проверки клуба из 0379 (#1236) сохраняются, если она применена раньше.
-- Если 0379 применят ПОЗЖЕ, она вернет тело без блокировки: preflight покажет 0400 NOT_APPLIED, тогда повторить этот файл.
-- Повторное применение безопасно. Откат: db/ops/rollback-0400-subscription-month-player-lock.sql.
begin;

do $fix0400$
declare
  sig text; fn regprocedure; def text; r record;
begin
  foreach sig in array array['public.create_subscription_month(date)', 'public.subscription_month_auto(date)'] loop
    fn := pg_catalog.to_regprocedure(sig);
    if fn is null then raise exception '0400: function % is not installed', sig using errcode = '55000'; end if;
    def := pg_catalog.pg_get_functiondef(fn);
    continue when pg_catalog.strpos(def, 'v_locked') > 0;
    for r in select * from (values
        ('n int;', 'n int; v_locked uuid[];'),
        ('insert into subscriptions (',
         '-- 0400 (#1368): дождаться начатых переводов и не дать начать новые до конца формирования' || chr(10)
         || '  select array_agg(x.id) into v_locked from (select p.id from public.players p where p.status = ''active'' order by p.id for share) x;' || chr(10)
         || '  insert into subscriptions ('),
        ('pl.status = ''active''', 'pl.id = any(v_locked) and pl.status = ''active''')
      ) as a(old_part, new_part)
    loop
      -- каждая опорная строка должна встретиться ровно один раз, иначе тело неизвестно: остановиться и ничего не менять
      if (pg_catalog.length(def) - pg_catalog.length(pg_catalog.replace(def, r.old_part, ''))) <> pg_catalog.length(r.old_part) then
        raise exception '0400: unexpected body of % near "%"', sig, r.old_part using errcode = '55000';
      end if;
      def := pg_catalog.replace(def, r.old_part, r.new_part);
    end loop;
    execute def;
  end loop;
end $fix0400$;

commit;
